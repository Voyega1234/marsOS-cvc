import { prisma } from "@/lib/prisma";
import { parseJson, stringifyJson } from "@/lib/line-tracking/json";
import { MAX_RETRY } from "@/lib/line-tracking/enums";
import type { LeadStatus } from "@/lib/line-tracking/enums";
import { getEffectiveConfig, isConnectorReal } from "./connectionStore";
import { claimOnce } from "./claim";
import { getRuleForStatus, seedDefaultRules, syncRulePlatforms } from "./conversionRuleService";
import { getPlatform, PLATFORMS } from "@/lib/line-tracking/platforms";
import { isStatusImportProject } from "./statusImportProjects";
import { isConvertCakeProject } from "./convertCakeSheetPlan";
import { ccPlatformsForStatus } from "./convertCakeConversions";
import type { ConnectionType } from "@/lib/line-tracking/enums";
import type { PlatformsConfig } from "@/lib/line-tracking/platforms";
import type { ClickSignals, SendContext, SendResult } from "./senderTypes";
import { loadClickSignals } from "./clickSignalService";
import { dueEventFilter, pickFairly } from "./conversionRetry";
import { purchaseEventValue, saleNumber } from "@/lib/line-tracking/saleId";
import type { SaleEvent, ValueStatus } from "@/lib/line-tracking/saleId";
import { loadProjectFeatures } from "./projectFeatures";
import { loadValueStatus } from "./saleSettings";
import { saleIdForEvent } from "./sales";
import type { ConversionEvent, ConversionRule, Lead } from "@prisma/client";

/** One event a lead should have on one platform. */
interface PlannedEvent {
  platform: string;
  eventName: string;
  value: number;
  /** Only on the event of a sale (WON or PAID): what is needed to send its money once. */
  sale?: {
    status: ValueStatus;
    valueStatus: ValueStatus;
    /** Name of the other purchase status on this platform, null when it sends nothing there. */
    otherEventName: string | null;
    /** Both statuses end in one conversion on the platform's side, so one event is enough. */
    sameTarget: boolean;
  };
}

/** Event names and conversion actions a status uses, per platform. Only what is switched on. */
function activePlatforms(ccAll: boolean, status: LeadStatus, rule: ConversionRule | null): PlatformsConfig {
  if (!ccAll && !rule?.enabled) return {};
  const stored = parseJson<PlatformsConfig>(rule?.platformsJson ?? "{}", {});
  const all = ccAll ? ccPlatformsForStatus(status, stored) : stored;
  return Object.fromEntries(Object.entries(all).filter(([, cfg]) => cfg.enabled && !!cfg.eventName));
}

/**
 * Pair every platform of a purchase status with the other purchase status. A platform where
 * the other one is switched off gets the money from this one, whatever the project's choice.
 */
async function planSale(
  lead: Lead,
  status: ValueStatus,
  platforms: PlatformsConfig,
  ccAll: boolean,
  value: number
): Promise<PlannedEvent[]> {
  const otherStatus: ValueStatus = status === "WON" ? "PAID" : "WON";
  const [otherRule, { effective: valueStatus }] = await Promise.all([
    getRuleForStatus(lead.projectId, otherStatus),
    loadValueStatus(lead.projectId),
  ]);
  const others = activePlatforms(ccAll, otherStatus, otherRule);
  // Google Ads accepts one conversion per order id and action. When both statuses use the
  // same action the second one is refused as a duplicate, so it must not be queued.
  const sharedAction = platforms.google_ads
    ? (await getEffectiveConfig<{ conversionActionId?: string }>(lead.projectId, "GOOGLE_ADS")).conversionActionId
    : undefined;

  return Object.entries(platforms).map(([platform, cfg]) => {
    const other = others[platform];
    const sameTarget =
      !!other &&
      (other.eventName === cfg.eventName ||
        (platform === "google_ads" &&
          (other.conversionActionId || sharedAction) === (cfg.conversionActionId || sharedAction)));
    return {
      platform,
      eventName: cfg.eventName,
      value,
      sale: { status, valueStatus, otherEventName: other?.eventName ?? null, sameTarget },
    };
  });
}

type StoredEvent = SaleEvent & { id: string; createdAt: Date };

/** The events that belong to the lead's latest sale. Those of earlier sales are finished. */
function currentSaleEvents(lead: Lead, events: StoredEvent[]): StoredEvent[] {
  const since = saleNumber(lead.purchaseId) > 1 ? lead.purchasedAt : null;
  return since ? events.filter((e) => e.createdAt >= since) : events;
}

/** The value an event goes out with, and the stored events that already stand for it. */
function matchStored(lead: Lead, event: PlannedEvent, stored: StoredEvent[]) {
  const { sale } = event;
  const scope = sale ? currentSaleEvents(lead, stored) : stored;
  const same = scope.filter(
    (e) =>
      e.platform === event.platform &&
      (e.eventName === event.eventName || (!!sale?.sameTarget && e.eventName === sale.otherEventName))
  );
  const value =
    sale && !sale.sameTarget
      ? purchaseEventValue({ ...sale, value: event.value, platform: event.platform, saleEvents: scope })
      : event.value;
  // PAID brings the money: a WON event that did not go out yet must not bring it as well.
  const release =
    sale?.status === "PAID" && !sale.sameTarget && value > 0
      ? scope.filter(
          (e) =>
            e.platform === event.platform &&
            e.eventName === sale.otherEventName &&
            e.eventValue > 0 &&
            (e.status === "PENDING" || e.status === "FAILED")
        )
      : [];
  return { same, value, release };
}

const STORED_EVENT_FIELDS = {
  id: true,
  platform: true,
  eventName: true,
  status: true,
  eventValue: true,
  createdAt: true,
} as const;

/**
 * What a lead's current status should send, from the status rule. Null when the status has
 * no active rule. Registry-driven — adding a platform in platforms.ts makes it flow
 * through automatically.
 */
async function planForLead(lead: Lead): Promise<PlannedEvent[] | null> {
  let rule = await getRuleForStatus(lead.projectId, lead.status as LeadStatus);

  // ตาข่ายชั้นสุดท้าย: จุดนี้คือทางเดียวที่ conversion จะถูกสร้าง ถ้ารูลหาย (โปรเจกต์
  // ที่สร้างตอน seed ยังไม่มี / seed ล้มกลางทาง / สถานะที่เพิ่งเพิ่มเข้าระบบ) ของเดิม
  // จะเงียบแล้วไม่ส่งอะไรเลยตลอดไปโดยไม่มีใครรู้ ตรงนี้ seed แล้วลองใหม่ทันที
  // ลูกค้าใหม่จึงส่ง conversion ได้ตั้งแต่ lead คนแรกเสมอ ไม่ต้องมีใครไปเปิดหน้าไหนก่อน
  if (!rule) {
    const project = await prisma.ltProject.findUnique({
      where: { id: lead.projectId },
      select: { defaultConversionValue: true },
    });
    await seedDefaultRules(lead.projectId, project?.defaultConversionValue ?? 0);
    await syncRulePlatforms(lead.projectId);
    rule = await getRuleForStatus(lead.projectId, lead.status as LeadStatus);
  }

  const project = await prisma.ltProject.findUnique({
    where: { id: lead.projectId },
    select: { id: true, name: true },
  });
  const features = project
    ? await loadProjectFeatures(project.id, project.name)
    : undefined;
  const flags = { name: project?.name ?? "", features };
  // Convert Cake only: every status (LOST included) goes to every connected platform.
  const ccAll = isConvertCakeProject(flags);

  if (!ccAll && (!rule || !rule.enabled)) {
    return null;
  }

  // เงินจริงติดไปเฉพาะ event ที่ปิดการขายแล้วเท่านั้น
  // lead.value มาจากการอ่านสลิป/ทีมกรอกเอง ของเดิมใช้ `lead.value || defaultValue`
  // ทุกสถานะ พอสลิปเข้า ยอดเต็มจะติดไปกับ event ทุกตัวของ lead คนนั้นย้อนหลัง
  // (ทัก/qualified ก็ถือยอดซื้อ) ทำให้ ROAS ในแดชบอร์ดแพลตฟอร์มพองเกินจริง
  // สถานะอื่นยังใช้ rule.defaultValue ตามที่ทีมตั้งไว้ต่อสถานะได้เหมือนเดิม
  // BOOKED (KOWA) ถือยอดมัดจำจากสลิปจริง จึงส่งยอดไปด้วยเหมือนขั้นปิดการขาย
  const isPurchase = lead.status === "WON" || lead.status === "PAID" || lead.status === "BOOKED";
  // MFactors: QUALIFIED carries the quoted price imported from the customer list file.
  const quoteValue =
    lead.status === "QUALIFIED" && lead.value > 0 &&
    isStatusImportProject(flags);
  const value = (isPurchase || quoteValue ? lead.value : 0) || rule?.defaultValue || 0;
  const platforms = activePlatforms(ccAll, lead.status as LeadStatus, rule);
  if (lead.status === "WON" || lead.status === "PAID") {
    return planSale(lead, lead.status, platforms, ccAll, value);
  }
  return Object.entries(platforms).map(([platform, cfg]) => ({ platform, eventName: cfg.eventName, value }));
}

/**
 * Keep only the platforms that can take the event: connected with real credentials, and,
 * for a platform that matches on its own click id, a lead that carries one. Without that id
 * the platform refuses the event every time, so queueing it would only produce failures.
 */
async function sendableEvents(lead: Lead, planned: PlannedEvent[]): Promise<PlannedEvent[]> {
  const real = new Map<ConnectionType, boolean>();
  let click: ClickSignals | undefined;
  let clickLoaded = false;
  const sendable: PlannedEvent[] = [];
  for (const event of planned) {
    const def = getPlatform(event.platform);
    if (!def) continue; // unknown platform id — skip
    if (!real.has(def.connectionType)) {
      real.set(def.connectionType, await isConnectorReal(lead.projectId, def.connectionType));
    }
    if (!real.get(def.connectionType)) continue; // skip mock / not connected
    if (def.canMatch) {
      if (!clickLoaded) {
        click = lead.clickId ? (await loadClickSignals([lead.clickId])).get(lead.clickId) : undefined;
        clickLoaded = true;
      }
      if (!def.canMatch(lead, click)) continue;
    }
    sendable.push(event);
  }
  return sendable;
}

/**
 * Put the events in the queue. One event per lead, platform and event name, for good (the
 * two purchase statuses start again with every further sale to the same lead):
 *   - SENT or SKIPPED: nothing to do, the platform has it or staff decided against it.
 *   - PENDING: still waiting, so it takes the current value.
 *   - FAILED: the same row goes back in the queue. A second row would be a second
 *     conversion once both are sent.
 * The lock covers the read and the write, so two requests for one lead at the same moment
 * (a slip and a staff click) cannot both find nothing and both create the event.
 */
async function queueEvents(lead: Lead, events: PlannedEvent[]): Promise<number> {
  if (events.length === 0) return 0;
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`lt-conversion:${lead.id}`}))`;
      const existing = await tx.conversionEvent.findMany({
        where: { leadId: lead.id },
        select: STORED_EVENT_FIELDS,
      });
      let queued = 0;
      for (const event of events) {
        const { same, value, release } = matchStored(lead, event, existing);
        if (release.length > 0) {
          await tx.conversionEvent.updateMany({
            where: { id: { in: release.map((e) => e.id) }, status: { in: ["PENDING", "FAILED"] } },
            data: { eventValue: 0 },
          });
        }
        if (same.some((e) => e.status === "SENT" || e.status === "SKIPPED")) continue;
        const waiting = same.find((e) => e.status === "PENDING");
        if (waiting) {
          if (waiting.eventValue !== value) {
            await tx.conversionEvent.update({
              where: { id: waiting.id },
              data: { eventValue: value, currency: lead.currency },
            });
          }
          continue;
        }
        const failed = same.find((e) => e.status === "FAILED");
        if (failed) {
          await tx.conversionEvent.update({
            where: { id: failed.id },
            data: { status: "PENDING", retryCount: 0, eventValue: value, currency: lead.currency },
          });
        } else {
          await tx.conversionEvent.create({
            data: {
              projectId: lead.projectId,
              leadId: lead.id,
              platform: event.platform,
              eventName: event.eventName,
              eventValue: value,
              currency: lead.currency,
              status: "PENDING",
            },
          });
        }
        queued++;
      }
      if (queued > 0) {
        await tx.lead.update({ where: { id: lead.id }, data: { conversionState: "QUEUED" } });
      }
      return queued;
    },
    { maxWait: 10_000, timeout: 15_000 }
  );
}

/** Queue the events of a lead's current status on every platform that can take them. */
export async function enqueueForLead(lead: Lead): Promise<number> {
  const planned = await planForLead(lead);
  if (!planned) {
    if (lead.status === "LOST") {
      await prisma.lead.update({ where: { id: lead.id }, data: { conversionState: "SKIPPED" } });
    }
    return 0;
  }
  return queueEvents(lead, await sendableEvents(lead, planned));
}

/**
 * Give the events of the lead's current status that are not sent yet the lead's new value.
 * Called when staff correct the value or a slip arrives after the status was already set.
 * Never creates an event and never touches one the platform already has.
 */
export async function refreshUnsentValue(lead: Lead): Promise<void> {
  const planned = await planForLead(lead);
  if (!planned?.length) return;
  const stored = await prisma.conversionEvent.findMany({
    where: { leadId: lead.id },
    select: STORED_EVENT_FIELDS,
  });
  for (const event of planned) {
    const { same, value } = matchStored(lead, event, stored);
    const ids = same.filter((e) => e.eventValue !== value).map((e) => e.id);
    if (ids.length === 0) continue;
    await prisma.conversionEvent.updateMany({
      where: { id: { in: ids }, status: { in: ["PENDING", "FAILED"] } },
      data: { eventValue: value, currency: lead.currency },
    });
  }
}

// Enqueue a "LINE OA block" (unfollow) conversion to every CONNECTED platform that
// defines a blockEvent. Lets media buyers measure which campaign/channel drives OA
// blocks (a negative-quality signal). Fired from the LINE webhook on unfollow.
export async function enqueueBlockConversion(lead: Lead): Promise<number> {
  const planned = PLATFORMS.flatMap((def) =>
    def.blockEvent ? [{ platform: def.id as string, eventName: def.blockEvent, value: 0 }] : []
  );
  return queueEvents(lead, await sendableEvents(lead, planned));
}

/** Connection configs read during one queue run, keyed by project + connection type. */
type ConfigCache = Map<string, Promise<unknown>>;

/** Google Ads conversion action of each event name, per project, read once per queue run. */
type ActionCache = Map<string, Promise<Map<string, string>>>;

async function googleActionsByEvent(projectId: string): Promise<Map<string, string>> {
  const rules = await prisma.conversionRule.findMany({
    where: { projectId },
    select: { platformsJson: true },
  });
  const actions = new Map<string, string>();
  for (const rule of rules) {
    const cfg = parseJson<PlatformsConfig>(rule.platformsJson, {}).google_ads;
    if (cfg?.eventName && cfg.conversionActionId) actions.set(cfg.eventName, cfg.conversionActionId);
  }
  return actions;
}

/**
 * How long one send attempt keeps its claim. Longer than any send takes; short enough that
 * an attempt cut off half way is picked up again by the next scheduled run.
 */
const SEND_CLAIM_SECONDS = 300;

async function dispatch(
  event: ConversionEvent & { lead: Lead },
  projectName: string,
  configs: ConfigCache,
  actions: ActionCache,
  clicks: Map<string, ClickSignals>
): Promise<SendResult> {
  let conversionActionId: string | undefined;
  if (event.platform === "google_ads") {
    let byEvent = actions.get(event.projectId);
    if (!byEvent) actions.set(event.projectId, (byEvent = googleActionsByEvent(event.projectId)));
    conversionActionId = (await byEvent).get(event.eventName);
  }
  const ctx: SendContext = {
    lead: { ...event.lead, purchaseId: await saleIdForEvent(event.lead, event.createdAt) },
    eventName: event.eventName,
    value: event.eventValue,
    currency: event.currency,
    projectId: event.projectId,
    projectName,
    conversionActionId,
    occurredAt: event.createdAt,
    click: event.lead.clickId ? clicks.get(event.lead.clickId) : undefined,
  };

  const def = getPlatform(event.platform);
  if (!def) {
    return { ok: false, mock: true, request: null, response: null, error: `Unknown platform: ${event.platform}` };
  }
  // Many events of one run share a project and a platform: read that config once.
  const cacheKey = `${event.projectId}:${def.connectionType}`;
  let pending = configs.get(cacheKey);
  if (!pending) {
    pending = getEffectiveConfig(event.projectId, def.connectionType);
    configs.set(cacheKey, pending);
  }
  const config = await pending;
  const result = await def.send(config as Record<string, unknown>, ctx);
  // A sender without credentials answers "ok" in mock mode. The credentials were there when
  // the event was queued, so they were removed since: nothing reached the platform, and
  // recording the event as sent would hide that.
  if (result.ok && result.mock) {
    return { ...result, ok: false, error: `ยังไม่ได้ส่ง: ${def.label} ไม่ได้เชื่อมต่ออยู่ เชื่อมต่อใหม่แล้วกดส่งอีกครั้ง` };
  }
  return result;
}

export interface ProcessSummary {
  processed: number;
  sent: number;
  failed: number;
  skipped: number;
}

/** How many waiting events one run looks at before it picks which to send. */
const CANDIDATE_LIMIT = 2000;

/** No new send starts after this long, so a run ends before its request is cut off. */
const RUN_BUDGET_MS = 200_000;

/** Write the outcome of one send. Tried twice: losing it would send the event again later. */
async function recordOutcome(event: ConversionEvent, result: SendResult): Promise<void> {
  const data = {
    status: result.ok ? "SENT" : "FAILED",
    // The amount that really went out, whatever changed on the row in the meantime.
    ...(result.ok ? { eventValue: event.eventValue } : {}),
    requestPayload: stringifyJson(result.request),
    responsePayload: stringifyJson(result.response),
    retryCount: result.ok ? event.retryCount : event.retryCount + 1,
    lastError: result.error ?? null,
    sentAt: result.ok ? new Date() : event.sentAt,
  };
  try {
    await prisma.conversionEvent.update({ where: { id: event.id }, data });
  } catch {
    await prisma.conversionEvent.update({ where: { id: event.id }, data });
  }
}

/**
 * Send the events that are due: every waiting one, and failed ones whose wait is over (see
 * conversionRetry). With `eventId`, a staff member asked for that one event: it is sent
 * whatever its number of attempts, but never when it was already sent or skipped.
 */
export async function processQueue(opts: {
  projectId?: string;
  eventId?: string;
  limit?: number;
  /** Stop starting new sends after this many milliseconds. */
  budgetMs?: number;
} = {}): Promise<ProcessSummary> {
  const startedAt = Date.now();
  const candidates = await prisma.conversionEvent.findMany({
    where: {
      ...(opts.projectId ? { projectId: opts.projectId } : {}),
      // A paused project sends nothing. Its events stay in the queue until it is live again.
      project: { status: { not: "PAUSED" } },
      ...(opts.eventId
        ? { id: opts.eventId, status: { in: ["PENDING", "FAILED"] } }
        : { OR: dueEventFilter() }),
    },
    select: { id: true, projectId: true },
    orderBy: { createdAt: "asc" },
    take: CANDIDATE_LIMIT,
  });
  const picked = pickFairly(candidates, opts.limit ?? 100).map((c) => c.id);

  const summary: ProcessSummary = { processed: 0, sent: 0, failed: 0, skipped: 0 };
  if (picked.length === 0) return summary;

  const rows = await prisma.conversionEvent.findMany({
    where: { id: { in: picked } },
    include: { lead: true, project: { select: { name: true } } },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const configs: ConfigCache = new Map();
  const actions: ActionCache = new Map();
  // What the platforms match on beyond the click id (GA session, browser ids, user agent)
  // lives with the click, not the lead. One read for the whole run; never throws.
  const clicks = await loadClickSignals(rows.map((e) => e.lead.clickId));
  const touchedLeads = new Set<string>();

  for (const id of picked) {
    const event = byId.get(id);
    if (!event) continue;
    if (Date.now() - startedAt > (opts.budgetMs ?? RUN_BUDGET_MS)) break; // the next run takes the rest

    // The queue runs from the LINE webhook, the LINE Login callback, the staff buttons and
    // the scheduled job. Two runs that overlap both read the same row; without a claim both
    // would send it and the ad platform would count the conversion twice. The retry count is
    // part of the key, so a retry after a failed attempt is a new claim. The staff button
    // takes the claim as well: pressed twice, or during a scheduled run, it sends once.
    if (!(await claimOnce(`${event.projectId}:send:${event.id}:${event.retryCount}`, SEND_CLAIM_SECONDS))) {
      summary.skipped++;
      continue;
    }
    // The list was read at the start of the run. Another run may have sent this event since,
    // and its claim may have run out.
    const current = await prisma.conversionEvent.findUnique({
      where: { id },
      select: { status: true, retryCount: true, eventValue: true },
    });
    if (!current || current.status !== event.status || current.retryCount !== event.retryCount) {
      summary.skipped++;
      continue;
    }
    event.eventValue = current.eventValue;

    summary.processed++;
    touchedLeads.add(event.leadId);
    let result: SendResult;
    try {
      result = await dispatch(event, event.project.name, configs, actions, clicks);
    } catch (err) {
      result = {
        ok: false,
        mock: false,
        request: null,
        response: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
    if (result.ok) summary.sent++;
    else summary.failed++;

    try {
      await recordOutcome(event, result);
    } catch (err) {
      // The row may be gone (project deleted during the run). The other events still go out.
      console.error("[conversion-queue] outcome not saved", event.id, err instanceof Error ? err.message : err);
    }
  }

  // Roll up per-lead conversion state for the leads we touched.
  for (const leadId of Array.from(touchedLeads)) {
    try {
      await rollupLeadConversionState(leadId);
    } catch (err) {
      console.error("[conversion-queue] lead state not saved", leadId, err instanceof Error ? err.message : err);
    }
  }

  return summary;
}

/** Recompute a lead's conversionState from its events. */
export async function rollupLeadConversionState(leadId: string) {
  const events = await prisma.conversionEvent.findMany({ where: { leadId }, select: { status: true } });
  if (events.length === 0) return;
  const anyPending = events.some((e) => e.status === "PENDING");
  const anyFailed = events.some((e) => e.status === "FAILED");
  const anySent = events.some((e) => e.status === "SENT");

  let state: string = "NOT_READY";
  if (anyPending) state = "QUEUED";
  else if (anyFailed) state = "FAILED";
  else if (anySent) state = "SENT";
  else state = "SKIPPED";

  await prisma.lead.update({ where: { id: leadId }, data: { conversionState: state } });
}

export function retryEvent(eventId: string) {
  return processQueue({ eventId });
}

export async function markEventSkipped(eventId: string) {
  const ev = await prisma.conversionEvent.update({
    where: { id: eventId },
    data: { status: "SKIPPED" },
  });
  await rollupLeadConversionState(ev.leadId);
  return ev;
}
