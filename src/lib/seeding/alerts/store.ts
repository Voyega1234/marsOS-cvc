/**
 * Seeding > Google Alerts: reads and writes the terms, the found pages and the settings of a project.
 * Every query filters by organizationId; a project or term of another organization is 404.
 */
import { prisma } from "@/lib/prisma";
import { hasDfsCreds } from "@/lib/dfsClient";
import { hasBotToken } from "@/lib/website-monitor/slack-channels";
import { isChannelId } from "@/lib/website-monitor/slack";
import { hasApify } from "../apify";
import { failStalePostJobs } from "../comments";
import { linksOf } from "../links";
import { loadPostsByKeys, toProjectDTO } from "../projects";
import type { SdCtx } from "../server";
import { SdError } from "../util";
import { fetchAlertFeed, isAlertFeedUrl } from "./feed";
import { classifyAlertUrl } from "./link";
import { buildQuery, cleanTerm, hostOfTerm, suggestTerms, termKeyOf } from "./query";
import {
  ALERT_DEFAULT_SEND_HOUR,
  ALERT_ITEMS_ON_PAGE,
  ALERT_KINDS,
  ALERT_SEND_HOURS,
  MAX_ALERTS_PER_PROJECT,
  alertCheckMaxUsd,
  type AlertAddResult,
  type AlertDTO,
  type AlertItemDTO,
  type AlertKind,
  type AlertSettingsDTO,
  type AlertSource,
  type AlertsPage,
} from "./types";

/** A check that started longer ago than this has died. */
export const ALERT_CHECK_STALE_MS = 5 * 60_000;
const MAX_TERMS_PER_REQUEST = 40;
const MAX_CHANNEL_NAME = 80;
const MAX_KEYWORD_ROWS = 200;

export interface AlertRow {
  id: string;
  term: string;
  kind: string;
  feedUrl: string | null;
  active: boolean;
  lastCheckedAt: Date | null;
  checkingAt: Date | null;
  lastError: string | null;
  lastNewCount: number;
  costUsd: number;
  createdAt: Date;
}

export interface AlertItemRow {
  id: string;
  alertId: string;
  source: string;
  url: string;
  title: string;
  snippet: string | null;
  domain: string;
  platform: string;
  publishedAt: Date | null;
  firstSeenAt: Date;
  brandHit: boolean;
  names: unknown;
  sentAt: Date | null;
}

export interface SettingsRow {
  dailyEnabled: boolean;
  sendHour: number;
  useNews: boolean;
  useWeb: boolean;
  slackChannelId: string | null;
  slackChannelName: string | null;
  lastDigestAt: Date | null;
  lastDigestError: string | null;
}

function kindOf(v: string): AlertKind {
  return (ALERT_KINDS as readonly string[]).includes(v) ? (v as AlertKind) : "keyword";
}

function sourceOf(v: string): AlertSource {
  return v === "news" || v === "rss" ? v : "web";
}

// ─── mappers ─────────────────────────────────────────────────────────────────

export function toAlertDTO(r: AlertRow, itemCount: number, now: Date = new Date()): AlertDTO {
  const kind = kindOf(r.kind);
  return {
    id: r.id,
    term: r.term,
    kind,
    feedUrl: r.feedUrl,
    active: r.active,
    query: buildQuery(kind, r.term),
    lastCheckedAt: r.lastCheckedAt?.toISOString() ?? null,
    lastError: r.lastError,
    lastNewCount: r.lastNewCount,
    costUsd: r.costUsd,
    checking: !!r.checkingAt && now.getTime() - r.checkingAt.getTime() < ALERT_CHECK_STALE_MS,
    itemCount,
    createdAt: r.createdAt.toISOString(),
  };
}

export function toAlertItemDTO(r: AlertItemRow, alert: { term: string; kind: string } | undefined): AlertItemDTO {
  return {
    id: r.id,
    alertId: r.alertId,
    term: alert?.term ?? "",
    kind: kindOf(alert?.kind ?? ""),
    source: sourceOf(r.source),
    url: r.url,
    title: r.title,
    snippet: r.snippet,
    domain: r.domain,
    platform: r.platform,
    publishedAt: r.publishedAt?.toISOString() ?? null,
    firstSeenAt: r.firstSeenAt.toISOString(),
    brandHit: r.brandHit,
    names: Array.isArray(r.names) ? r.names.filter((n): n is string => typeof n === "string") : [],
    sent: r.sentAt !== null,
    // The page fills these in; a Slack summary does not need them.
    postId: null,
    answerable: false,
    canPromote: false,
  };
}

export function toSettingsDTO(r: SettingsRow | null): AlertSettingsDTO {
  return {
    dailyEnabled: r?.dailyEnabled ?? false,
    sendHour: r?.sendHour ?? ALERT_DEFAULT_SEND_HOUR,
    useNews: r?.useNews ?? true,
    useWeb: r?.useWeb ?? true,
    slackChannelId: r?.slackChannelId ?? null,
    slackChannelName: r?.slackChannelName ?? null,
    lastDigestAt: r?.lastDigestAt?.toISOString() ?? null,
    lastDigestError: r?.lastDigestError ?? null,
  };
}

// ─── reading ─────────────────────────────────────────────────────────────────

async function loadProject(orgId: string, projectId: string) {
  const p = await prisma.sdProject.findFirst({ where: { id: projectId, organizationId: orgId } });
  if (!p) throw new SdError("ไม่พบโปรเจกต์นี้", 404);
  return p;
}

export async function loadAlertsPage(orgId: string, projectId: string): Promise<AlertsPage> {
  const project = await loadProject(orgId, projectId);
  const base = { organizationId: orgId, projectId };
  const [alerts, counts, settings, items, itemTotal, searches] = await Promise.all([
    prisma.sdAlert.findMany({ where: base, orderBy: { createdAt: "asc" } }),
    prisma.sdAlertItem.groupBy({ by: ["alertId"], where: base, _count: { _all: true } }),
    prisma.sdAlertSetting.findUnique({ where: { projectId } }),
    prisma.sdAlertItem.findMany({ where: base, orderBy: { firstSeenAt: "desc" }, take: ALERT_ITEMS_ON_PAGE }),
    prisma.sdAlertItem.count({ where: base }),
    prisma.sdSearch.findMany({ where: base, orderBy: { createdAt: "desc" }, select: { keyword: true }, take: MAX_KEYWORD_ROWS }),
  ]);
  const now = new Date();
  const countOf = new Map(counts.map((c) => [c.alertId, c._count._all]));
  const byId = new Map(alerts.map((a) => [a.id, a]));
  const settingsDto = toSettingsDTO(settings);

  const keywords: string[] = [];
  const seenKeywords = new Set<string>();
  for (const s of searches) {
    const k = cleanTerm(s.keyword);
    const key = k.toLowerCase();
    if (!k || seenKeywords.has(key)) continue;
    seenKeywords.add(key);
    keywords.push(k);
  }

  let slackReady = false;
  try {
    slackReady = await hasBotToken(orgId);
  } catch {
    slackReady = false;
  }

  // Which found page is which Seeding post: both sides use the post key of Seeding.
  const classOf = new Map(items.map((i) => [i.id, classifyAlertUrl(i.url)]));
  const postKeys = Array.from(classOf.values()).flatMap((c) => (c ? [c.postKey] : []));
  // A comment read or a reply that died must not keep the page polling.
  if (postKeys.length) await failStalePostJobs(orgId, projectId);
  const { posts, idByKey } = await loadPostsByKeys(orgId, project, postKeys);

  const canSearch = hasDfsCreds();
  const activeTerms = alerts.filter((a) => a.active).length;
  return {
    project: { id: project.id, name: project.name, brandName: project.brandName, archived: project.archived },
    seeding: toProjectDTO(project),
    alerts: alerts.map((a) => toAlertDTO(a, countOf.get(a.id) ?? 0, now)),
    settings: settingsDto,
    items: items.map((i) => {
      const c = classOf.get(i.id) ?? null;
      return {
        ...toAlertItemDTO(i, byId.get(i.alertId)),
        postId: c ? (idByKey.get(c.postKey) ?? null) : null,
        answerable: c?.answerable ?? false,
        canPromote: c !== null,
      };
    }),
    posts,
    apifyReady: hasApify(),
    aiReady: !!process.env.OPENROUTER_API_KEY,
    itemTotal,
    suggestions: suggestTerms(
      {
        brandName: project.brandName,
        brandAliases: Array.isArray(project.brandAliases) ? project.brandAliases.filter((a): a is string => typeof a === "string") : [],
        keywords,
        linkUrls: linksOf(project.scoreWeights).map((l) => l.url),
      },
      alerts.map((a) => ({ kind: kindOf(a.kind), termKey: a.termKey })),
    ),
    canSearch,
    slackReady,
    scanMaxUsd: canSearch ? activeTerms * alertCheckMaxUsd(settingsDto) : 0,
  };
}

// ─── terms ───────────────────────────────────────────────────────────────────

const DUPLICATE_REASON = "มี term นี้ในรายการแล้ว";

/** The feed link of a request: undefined = not given, null = removed, a string = a valid feed link (not fetched yet). */
function readFeedUrl(v: unknown): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string") throw new SdError("ลิงก์ Google Alerts RSS ไม่ถูกต้อง", 400);
  const t = v.trim();
  if (!t) return null;
  if (!isAlertFeedUrl(t)) {
    throw new SdError("ลิงก์ Google Alerts RSS ไม่ถูกต้อง (ต้องขึ้นต้นด้วย https://www.google.com/alerts/feeds/)", 400);
  }
  return t;
}

export async function addAlerts(ctx: SdCtx, projectId: string, body: Record<string, unknown>): Promise<AlertAddResult> {
  const project = await loadProject(ctx.orgId, projectId);
  if (project.archived) throw new SdError("โปรเจกต์นี้ถูกเก็บถาวรแล้ว เพิ่ม term ไม่ได้", 400);
  const terms = Array.isArray(body.terms) ? body.terms.slice(0, MAX_TERMS_PER_REQUEST) : [];
  if (!terms.length) throw new SdError("กรุณาเลือกหรือกรอก term อย่างน้อย 1 รายการ", 400);

  const existing = await prisma.sdAlert.findMany({ where: { organizationId: ctx.orgId, projectId }, select: { kind: true, termKey: true } });
  const keys = new Set(existing.map((e) => `${e.kind}:${e.termKey}`));
  let count = existing.length;
  const addedIds: string[] = [];
  const skipped: { term: string; reason: string }[] = [];

  for (const raw of terms) {
    const o = (raw ?? {}) as { term?: unknown; kind?: unknown; feedUrl?: unknown };
    let term = cleanTerm(o.term);
    const skip = (reason: string) => skipped.push({ term, reason });

    if (typeof o.kind !== "string" || !(ALERT_KINDS as readonly string[]).includes(o.kind)) {
      skip("ประเภทของ term ไม่ถูกต้อง");
      continue;
    }
    const kind = o.kind as AlertKind;
    if (count >= MAX_ALERTS_PER_PROJECT) {
      skip(`ครบ ${MAX_ALERTS_PER_PROJECT} term ต่อโปรเจกต์แล้ว`);
      continue;
    }

    let feedUrl: string | null = null;
    try {
      feedUrl = readFeedUrl(o.feedUrl) ?? null;
    } catch (e) {
      skip(e instanceof SdError ? e.message : "ลิงก์ Google Alerts RSS ไม่ถูกต้อง");
      continue;
    }
    if (feedUrl) {
      const feed = await fetchAlertFeed(feedUrl);
      if (!feed.ok) {
        skip(feed.error);
        continue;
      }
      if (!term) term = cleanTerm(feed.title);
    }

    if (!term) {
      skip("กรุณากรอก term");
      continue;
    }
    if (kind === "url") {
      const host = hostOfTerm(term);
      if (!host) {
        skip("ไม่ใช่ชื่อโดเมน (ตัวอย่าง example.com)");
        continue;
      }
      term = host;
    }
    const termKey = termKeyOf(kind, term);
    if (keys.has(`${kind}:${termKey}`)) {
      skip(DUPLICATE_REASON);
      continue;
    }

    try {
      const row = await prisma.sdAlert.create({
        data: { organizationId: ctx.orgId, projectId, term, kind, termKey, feedUrl, createdById: ctx.userId },
        select: { id: true },
      });
      addedIds.push(row.id);
    } catch (e) {
      if ((e as { code?: unknown } | null)?.code === "P2002") {
        skip(DUPLICATE_REASON);
        continue;
      }
      throw e;
    }
    keys.add(`${kind}:${termKey}`);
    count++;
  }
  return { added: addedIds.length, addedIds, skipped };
}

export async function updateAlert(ctx: SdCtx, alertId: string, body: Record<string, unknown>): Promise<void> {
  const alert = await prisma.sdAlert.findFirst({ where: { id: alertId, organizationId: ctx.orgId }, select: { id: true } });
  if (!alert) throw new SdError("ไม่พบ term นี้", 404);

  const data: { active?: boolean; feedUrl?: string | null } = {};
  if (body.active !== undefined) {
    if (typeof body.active !== "boolean") throw new SdError("ค่าเปิด/ปิดไม่ถูกต้อง", 400);
    data.active = body.active;
  }
  const feedUrl = readFeedUrl(body.feedUrl);
  if (feedUrl !== undefined) {
    if (feedUrl) {
      const feed = await fetchAlertFeed(feedUrl);
      if (!feed.ok) throw new SdError(feed.error, 400);
    }
    data.feedUrl = feedUrl;
  }
  if (!Object.keys(data).length) throw new SdError("ไม่มีข้อมูลที่ต้องแก้ไข", 400);
  await prisma.sdAlert.updateMany({ where: { id: alertId, organizationId: ctx.orgId }, data });
}

export async function deleteAlert(orgId: string, alertId: string): Promise<void> {
  const alert = await prisma.sdAlert.findFirst({ where: { id: alertId, organizationId: orgId }, select: { id: true } });
  if (!alert) throw new SdError("ไม่พบ term นี้", 404);
  await prisma.$transaction([
    prisma.sdAlertItem.deleteMany({ where: { organizationId: orgId, alertId } }),
    prisma.sdAlert.deleteMany({ where: { id: alertId, organizationId: orgId } }),
  ]);
}

// ─── settings ────────────────────────────────────────────────────────────────

function readBool(v: unknown, label: string): boolean | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "boolean") throw new SdError(`${label}ไม่ถูกต้อง`, 400);
  return v;
}

export async function saveAlertSettings(ctx: SdCtx, projectId: string, body: Record<string, unknown>): Promise<AlertSettingsDTO> {
  const project = await loadProject(ctx.orgId, projectId);
  const current = await prisma.sdAlertSetting.findUnique({ where: { projectId } });

  const dailyEnabled = readBool(body.dailyEnabled, "ค่าตรวจรายวัน");
  const useNewsIn = readBool(body.useNews, "ค่า Google News");
  const useWebIn = readBool(body.useWeb, "ค่า Google Search");

  let sendHour: number | undefined;
  if (body.sendHour !== undefined) {
    const h = Number(body.sendHour);
    if (!(ALERT_SEND_HOURS as readonly number[]).includes(h)) {
      throw new SdError(`เวลาส่งต้องเป็นหนึ่งใน ${ALERT_SEND_HOURS.join(", ")} น.`, 400);
    }
    sendHour = h;
  }

  if (!(useNewsIn ?? current?.useNews ?? true) && !(useWebIn ?? current?.useWeb ?? true)) {
    throw new SdError("ต้องเปิดอย่างน้อย 1 แหล่งค้นหา (Google News หรือ Google Search)", 400);
  }
  if (dailyEnabled === true && project.archived) throw new SdError("โปรเจกต์นี้ถูกเก็บถาวรแล้ว เปิดรอบวันทำงานไม่ได้", 400);

  let slack: { slackChannelId: string | null; slackChannelName: string | null } | undefined;
  if (body.slackChannelId !== undefined) {
    const id = typeof body.slackChannelId === "string" ? body.slackChannelId.trim() : "";
    if (!id) {
      slack = { slackChannelId: null, slackChannelName: null };
    } else {
      if (!isChannelId(id)) throw new SdError("รหัส Slack channel ไม่ถูกต้อง", 400);
      const name = typeof body.slackChannelName === "string" ? body.slackChannelName.replace(/\s+/g, " ").trim().slice(0, MAX_CHANNEL_NAME) : "";
      slack = { slackChannelId: id, slackChannelName: name || null };
    }
  }

  const change = {
    ...(dailyEnabled !== undefined ? { dailyEnabled } : {}),
    ...(sendHour !== undefined ? { sendHour } : {}),
    ...(useNewsIn !== undefined ? { useNews: useNewsIn } : {}),
    ...(useWebIn !== undefined ? { useWeb: useWebIn } : {}),
    ...(slack ?? {}),
    updatedById: ctx.userId,
  };
  const row = await prisma.sdAlertSetting.upsert({
    where: { projectId },
    create: { organizationId: ctx.orgId, projectId, ...change },
    update: change,
  });
  return toSettingsDTO(row);
}
