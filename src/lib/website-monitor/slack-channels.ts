/**
 * Website Monitor: which Slack channels an alert goes to.
 *
 * The organization saves a Slack bot token (wm_slack, stored encrypted) and optionally a default channel. A monitor has two
 * separate lists of channels:
 *   - Website Monitor channels (kind "monitor"): every alert that is not the scan report (down, up, SSL, domain, slow, test).
 *     The first one is the row of wm_monitor_channels, the others are kind "monitor" rows of wm_monitor_extra_channels.
 *   - Site Audit channels (kind "audit"): the Site Audit / broken-link report. Rows of wm_monitor_extra_channels.
 * The wm_slack and wm_monitor_channels tables are created by hand (scripts/sql/add-website-monitor-links-channels-tables.sql), the
 * extra table too (scripts/sql/add-website-monitor-extra-channels-table.sql), so every read here answers "no bot token / no
 * channel / no extras" while a table does not exist and every write that needs a missing table says so in Thai.
 *
 * Routing of a Website Monitor message (kind "monitor") of monitor M in organization O (a message goes to EVERY destination
 * of the first rule that applies):
 *   1. O has a bot token and M has Website Monitor channels -> those channels     (via "channel")
 *   2. O has a bot token and a default channel               -> the default       (via "default")
 *   3. O has a webhook                                       -> the webhook       (via "webhook")
 *   4. otherwise                                             -> nothing is sent   (via "none")
 * When a bot post (1 or 2) fails and O has a webhook, the message goes to the webhook with a warning line on top.
 *
 * Routing of the Site Audit report (kind "audit"): only the Site Audit channels picked for M, with the bot token. It never
 * uses the Website Monitor channels of M, the default channel or the webhook (owner's rule, 2026-12-15: the two kinds are
 * connected separately and the report must not land in the uptime channel). No Site Audit channel = nothing is sent (via
 * "none") and the report stays in the app; a failed post is reported as failed, it does not go to the webhook.
 * The token and the webhook URL are never logged and never returned to a client.
 */
import { prisma } from "@/lib/prisma";
import { decrypt, encrypt } from "@/lib/crypto";
import {
  isBotToken,
  isChannelId,
  isSlackWebhook,
  postSlack,
  slackAuthTest,
  slackErrorThai,
  slackListChannels,
  slackPostMessage,
  type SlackChannelInfo,
  type SlackBlockTiers,
} from "./slack";
import { MAX_CHANNELS_PER_KIND, type SlackChannelDto, type SlackStatusDto } from "./types";
import { WmError, isMissingStorage } from "./util";

export { MAX_CHANNELS_PER_KIND };

/** "monitor" = every Website Monitor alert except the scan report; "audit" = the Site Audit / broken-link report. */
export type ChannelKind = "monitor" | "audit";

/** The channels of one monitor, per kind. Each kind holds only the channels picked for it. */
export interface MonitorChannelSet {
  monitor: SlackChannelDto[];
  audit: SlackChannelDto[];
}

export interface SlackSendResult {
  ok: boolean;
  error: string | null;
  via: "channel" | "default" | "webhook" | "none";
  channelName: string | null;
}

/** What an organization has saved for Slack. */
export interface OrgSlack {
  botToken: string | null;
  defaultChannel: SlackChannelDto | null;
  webhookUrl: string | null;
}

export type Destination =
  | { via: "channel" | "default"; token: string; channel: SlackChannelDto; webhookUrl: string | null }
  | { via: "webhook"; webhookUrl: string }
  | { via: "none" };

export const SLACK_STORAGE_MESSAGE =
  "ยังไม่ได้สร้างตารางของ Slack channel ในฐานข้อมูลนี้ (รัน scripts/sql/add-website-monitor-links-channels-tables.sql ก่อน)";

/** What a Website Monitor send answers when the organization has nothing saved for Slack. */
export const NO_SLACK_MESSAGE = "ยังไม่ได้ตั้งค่า Slack (ไม่มีทั้ง webhook URL และ Bot token)";

/** What a send of the Site Audit report answers when the site has no Site Audit channel. */
export const AUDIT_NO_CHANNEL_MESSAGE =
  "เว็บนี้ยังไม่ได้เลือก Slack channel ของ Site Audit จึงไม่ส่งรายงานเข้า Slack (รายงาน Site Audit ไม่ส่งเข้า channel ของ Website Monitor) เลือก channel ได้ที่ปุ่ม Edit ของเว็บ";

/** The same, when the organization has no bot token: a Site Audit channel can only be reached with the bot. */
export const AUDIT_NO_BOT_MESSAGE =
  "ยังไม่ได้เชื่อม Slack Bot token จึงส่งรายงาน Site Audit เข้า Slack ไม่ได้ (รายงาน Site Audit ไม่ส่งผ่าน webhook ของ Website Monitor) เชื่อมได้ที่หน้า Settings ของ Website Monitor";

export const EXTRA_CHANNELS_STORAGE_MESSAGE =
  "ยังไม่ได้สร้างตารางสำหรับเลือกหลาย channel ในฐานข้อมูลนี้ (รัน scripts/sql/add-website-monitor-extra-channels-table.sql ก่อน) ตอนนี้เลือก Slack channel ของ Website Monitor ได้ 1 channel และยังเลือก channel ของ Site Audit ไม่ได้";

// ---------------------------------------------------------------------------
// Pure parts
// ---------------------------------------------------------------------------

/**
 * The routing rule above for a list of channels already chosen for the message (see channelsFor).
 * org = null / undefined: the organization has nothing saved. One destination per channel; the other rules give one.
 * kind "audit": only those channels, with the bot token and without the webhook behind them; anything else is "none".
 */
export function resolveDestinations(org: OrgSlack | null | undefined, channels: SlackChannelDto[], kind: ChannelKind = "monitor"): Destination[] {
  if (kind === "audit") {
    const token = org?.botToken;
    if (token && channels.length) return channels.map((channel) => ({ via: "channel", token, channel, webhookUrl: null }));
    return [{ via: "none" }];
  }
  if (org?.botToken) {
    if (channels.length) return channels.map((channel) => ({ via: "channel", token: org.botToken as string, channel, webhookUrl: org.webhookUrl }));
    if (org.defaultChannel) return [{ via: "default", token: org.botToken, channel: org.defaultChannel, webhookUrl: org.webhookUrl }];
  }
  if (org?.webhookUrl) return [{ via: "webhook", webhookUrl: org.webhookUrl }];
  return [{ via: "none" }];
}

/** The routing rule for one channel (or none). */
export function resolveDestination(org: OrgSlack | null | undefined, monitorChannel: SlackChannelDto | null | undefined): Destination {
  return resolveDestinations(org, monitorChannel ? [monitorChannel] : [])[0];
}

/** The channels a message of this kind goes to: the ones picked for that kind and no others (the Site Audit report never borrows the Website Monitor channels). */
export function channelsFor(set: MonitorChannelSet | null | undefined, kind: ChannelKind): SlackChannelDto[] {
  if (!set) return [];
  return kind === "audit" ? set.audit : set.monitor;
}

/** A stored row of wm_monitor_extra_channels. */
export interface ExtraChannelRow {
  kind: string;
  channelId: string;
  channelName: string;
  position: number;
}

/** Website Monitor channels = the first one (wm_monitor_channels) then the kind "monitor" extras by position; Site Audit = the kind "audit" extras by position. Duplicate ids are dropped. */
export function mergeChannelSet(first: SlackChannelDto | null, extras: ExtraChannelRow[]): MonitorChannelSet {
  const ordered = extras.map((r, i) => ({ r, i })).sort((a, b) => a.r.position - b.r.position || a.i - b.i).map((x) => x.r);
  const pick = (kind: ChannelKind, head: SlackChannelDto | null): SlackChannelDto[] => {
    const out: SlackChannelDto[] = head ? [head] : [];
    for (const r of ordered) {
      if (r.kind === kind && !out.some((c) => c.id === r.channelId)) out.push({ id: r.channelId, name: r.channelName });
    }
    return out;
  };
  return { monitor: pick("monitor", first), audit: pick("audit", null) };
}

/**
 * One result for a message that went to several destinations. A single result is returned as it is.
 * ok = at least one delivery worked; via = the first destination's; channelName = the names of the channels that got it, joined with ", #"
 * (a caller that prints "#" + channelName shows "#a, #b"); error = what went wrong, joined with " · " (each failure as "#name: reason"), null when nothing did.
 */
export function mergeSendResults(results: SlackSendResult[]): SlackSendResult {
  if (results.length === 0) return { ok: false, error: "ส่งไม่สำเร็จ", via: "none", channelName: null };
  if (results.length === 1) return results[0];
  const names = results.filter((r) => r.ok && r.channelName).map((r) => r.channelName as string);
  const notes = results
    .filter((r) => !r.ok || r.error)
    .map((r) => {
      const reason = r.error || "ส่งไม่สำเร็จ";
      return r.channelName ? `#${r.channelName}: ${reason}` : reason;
    });
  return {
    ok: results.some((r) => r.ok),
    error: notes.length ? notes.join(" · ") : null,
    via: results[0].via,
    channelName: names.length ? names.join(", #") : null,
  };
}

/** Events that share this key are combined into one message: same organization, same channel (or the same webhook). */
export function destinationKey(orgId: string, dest: Destination): string {
  if (dest.via === "channel" || dest.via === "default") return `${orgId}|channel|${dest.channel.id}`;
  if (dest.via === "webhook") return `${orgId}|webhook`;
  return `${orgId}|none`;
}

/** The text sent to the webhook when the post to the channel failed: a warning line, then the original text. */
export function fallbackText(channelName: string, reasonThai: string, text: string): string {
  return `:warning: ส่งเข้า #${channelName} ไม่ได้ (${reasonThai}) จึงส่งมาที่ channel นี้แทน\n${text}`;
}

/** A channel name as stored: no leading "#", trimmed, at most 80 characters. */
export function cleanChannelName(v: unknown): string {
  return typeof v === "string" ? v.trim().replace(/^#+/, "").trim().slice(0, 80) : "";
}

/**
 * Reads the slackChannel value of a request body: undefined = leave as is, null = remove, { id, name } = set.
 * Anything else, or an id that is not a Slack channel id, is a 400.
 */
export function parseChannelInput(v: unknown): SlackChannelDto | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "object" || Array.isArray(v)) throw new WmError("Slack channel ไม่ถูกต้อง", 400);
  const o = v as { id?: unknown; name?: unknown };
  const id = typeof o.id === "string" ? o.id.trim() : "";
  if (!isChannelId(id)) throw new WmError("รหัส Slack channel ไม่ถูกต้อง", 400);
  const name = cleanChannelName(o.name);
  if (!name) throw new WmError("ชื่อ Slack channel ไม่ถูกต้อง", 400);
  return { id, name };
}

/**
 * Reads a list of channels of a request body: undefined = leave as is, null or [] = remove all, an array of { id, name } = set.
 * Duplicates (by id) are dropped keeping the first; more than MAX_CHANNELS_PER_KIND, or anything else, is a 400.
 */
export function parseChannelsInput(v: unknown): SlackChannelDto[] | undefined {
  if (v === undefined) return undefined;
  if (v === null) return [];
  if (!Array.isArray(v)) throw new WmError("รายการ Slack channel ไม่ถูกต้อง", 400);
  const out: SlackChannelDto[] = [];
  for (const item of v) {
    const ch = item === null ? null : parseChannelInput(item);
    if (!ch) throw new WmError("Slack channel ไม่ถูกต้อง", 400);
    if (!out.some((c) => c.id === ch.id)) out.push(ch);
  }
  if (out.length > MAX_CHANNELS_PER_KIND) throw new WmError(`เลือก Slack channel ได้ไม่เกิน ${MAX_CHANNELS_PER_KIND} channel ต่อประเภท`, 400);
  return out;
}

// ---------------------------------------------------------------------------
// Storage (the tables may be missing)
// ---------------------------------------------------------------------------

/** While a table is known to be missing it is asked for at most once in ten minutes (keeps the error log quiet). */
let slackTableMissingUntil = 0;
let channelTableMissingUntil = 0;
let extraTableMissingUntil = 0;

function notReady(): WmError {
  return new WmError(SLACK_STORAGE_MESSAGE, 503);
}

function decryptOrNull(enc: string | null | undefined): string | null {
  if (!enc) return null;
  try {
    return decrypt(enc) || null;
  } catch {
    console.warn("[website-monitor] could not decrypt a stored Slack secret");
    return null;
  }
}

/**
 * What each organization has saved. webhookEncByOrg = the encrypted webhooks the caller already read from wm_settings
 * (the runner has them); without it they are read here. A missing wm_slack table, or a failure to read it, means "no bot token".
 */
export async function loadOrgSlack(orgIds: string[], webhookEncByOrg?: Map<string, string | null>): Promise<Map<string, OrgSlack>> {
  const out = new Map<string, OrgSlack>();
  const ids = Array.from(new Set(orgIds));
  if (!ids.length) return out;
  let hooks = webhookEncByOrg;
  if (!hooks) {
    hooks = new Map();
    const rows = await prisma.wmSettings.findMany({ where: { organizationId: { in: ids } }, select: { organizationId: true, slackWebhookEnc: true } });
    for (const r of rows) hooks.set(r.organizationId, r.slackWebhookEnc);
  }
  const slack = new Map<string, { botTokenEnc: string | null; defaultChannelId: string | null; defaultChannelName: string | null }>();
  if (Date.now() >= slackTableMissingUntil) {
    try {
      const rows = await prisma.wmSlack.findMany({
        where: { organizationId: { in: ids } },
        select: { organizationId: true, botTokenEnc: true, defaultChannelId: true, defaultChannelName: true },
      });
      for (const r of rows) slack.set(r.organizationId, r);
    } catch (e) {
      if (isMissingStorage(e)) slackTableMissingUntil = Date.now() + 10 * 60_000;
      else console.warn("[website-monitor] could not read the Slack bot settings:", e instanceof Error ? e.message : "error");
    }
  }
  for (const id of ids) {
    const s = slack.get(id);
    const webhook = decryptOrNull(hooks.get(id));
    const botToken = decryptOrNull(s?.botTokenEnc);
    out.set(id, {
      botToken,
      defaultChannel: s?.defaultChannelId && isChannelId(s.defaultChannelId) ? { id: s.defaultChannelId, name: s.defaultChannelName || s.defaultChannelId } : null,
      webhookUrl: webhook && isSlackWebhook(webhook) ? webhook : null,
    });
  }
  return out;
}

/** The channels of each monitor that has any. Empty while the tables are missing or when they cannot be read. */
export async function loadMonitorChannelSets(monitorIds: string[]): Promise<Map<string, MonitorChannelSet>> {
  const out = new Map<string, MonitorChannelSet>();
  if (!monitorIds.length) return out;
  const firsts = new Map<string, SlackChannelDto>();
  const extras = new Map<string, ExtraChannelRow[]>();
  await Promise.all([
    (async () => {
      if (Date.now() < channelTableMissingUntil) return;
      try {
        const rows = await prisma.wmMonitorChannel.findMany({
          where: { monitorId: { in: monitorIds } },
          select: { monitorId: true, channelId: true, channelName: true },
        });
        for (const r of rows) firsts.set(r.monitorId, { id: r.channelId, name: r.channelName });
      } catch (e) {
        if (isMissingStorage(e)) channelTableMissingUntil = Date.now() + 10 * 60_000;
        else console.warn("[website-monitor] could not read the Slack channels of the monitors:", e instanceof Error ? e.message : "error");
      }
    })(),
    (async () => {
      if (Date.now() < extraTableMissingUntil) return;
      try {
        const rows = await prisma.wmMonitorExtraChannel.findMany({
          where: { monitorId: { in: monitorIds } },
          select: { monitorId: true, kind: true, channelId: true, channelName: true, position: true },
          orderBy: { position: "asc" },
        });
        for (const r of rows) {
          const list = extras.get(r.monitorId) ?? [];
          list.push({ kind: r.kind, channelId: r.channelId, channelName: r.channelName, position: r.position });
          extras.set(r.monitorId, list);
        }
      } catch (e) {
        if (isMissingStorage(e)) extraTableMissingUntil = Date.now() + 10 * 60_000;
        else console.warn("[website-monitor] could not read the extra Slack channels of the monitors:", e instanceof Error ? e.message : "error");
      }
    })(),
  ]);
  for (const id of monitorIds) {
    const set = mergeChannelSet(firsts.get(id) ?? null, extras.get(id) ?? []);
    if (set.monitor.length || set.audit.length) out.set(id, set);
  }
  return out;
}

/** Everything the runner needs to route the alerts of one run: one query per table. */
export async function loadRouting(
  orgIds: string[],
  monitorIds: string[],
  webhookEncByOrg?: Map<string, string | null>,
): Promise<{ orgs: Map<string, OrgSlack>; channels: Map<string, MonitorChannelSet> }> {
  const [orgs, channels] = await Promise.all([loadOrgSlack(orgIds, webhookEncByOrg), loadMonitorChannelSets(monitorIds)]);
  return { orgs, channels };
}

/** True when the organization has a bot token saved (false while the table is missing). */
export async function hasBotToken(orgId: string): Promise<boolean> {
  if (Date.now() < slackTableMissingUntil) return false;
  try {
    const s = await prisma.wmSlack.findUnique({ where: { organizationId: orgId }, select: { botTokenEnc: true } });
    return !!s?.botTokenEnc;
  } catch (e) {
    if (isMissingStorage(e)) slackTableMissingUntil = Date.now() + 10 * 60_000;
    return false;
  }
}

/** The decrypted bot token of the organization, or null. Server use only; never returned to a client. */
export async function getBotToken(orgId: string): Promise<string | null> {
  if (Date.now() < slackTableMissingUntil) return null;
  try {
    const s = await prisma.wmSlack.findUnique({ where: { organizationId: orgId }, select: { botTokenEnc: true } });
    return decryptOrNull(s?.botTokenEnc);
  } catch (e) {
    if (isMissingStorage(e)) {
      slackTableMissingUntil = Date.now() + 10 * 60_000;
      return null;
    }
    throw e;
  }
}

/**
 * Throws the 503 for a missing wm_monitor_channels table, and with needExtra also for a missing wm_monitor_extra_channels table
 * (used before work that would set channels).
 */
export async function assertChannelStorage(needExtra = false): Promise<void> {
  try {
    await prisma.wmMonitorChannel.findFirst({ select: { id: true } });
    channelTableMissingUntil = 0;
  } catch (e) {
    if (isMissingStorage(e)) throw notReady();
    throw e;
  }
  if (!needExtra) return;
  try {
    await prisma.wmMonitorExtraChannel.findFirst({ select: { id: true } });
    extraTableMissingUntil = 0;
  } catch (e) {
    if (isMissingStorage(e)) throw new WmError(EXTRA_CHANNELS_STORAGE_MESSAGE, 503);
    throw e;
  }
}

/** Runs a removal on the extra table; a missing table means there is nothing to remove. */
async function removeExtras(where: { monitorId: { in: string[] }; kind?: ChannelKind }): Promise<void> {
  if (Date.now() < extraTableMissingUntil) return;
  try {
    await prisma.wmMonitorExtraChannel.deleteMany({ where });
  } catch (e) {
    if (isMissingStorage(e)) extraTableMissingUntil = Date.now() + 10 * 60_000;
    else throw e;
  }
}

/**
 * Replaces one list of channels of these monitors. The caller has checked that they belong to the organization.
 * "monitor": the first channel goes to wm_monitor_channels, the rest to wm_monitor_extra_channels (position 1, 2, ...); an empty list removes both.
 * "audit": rows of wm_monitor_extra_channels (position 0, 1, ...). A write that needs the extra table says so (503) while it is missing.
 */
export async function setMonitorChannelList(monitorIds: string[], kind: ChannelKind, channels: SlackChannelDto[]): Promise<void> {
  if (!monitorIds.length) return;
  const notReadyExtra = () => new WmError(EXTRA_CHANNELS_STORAGE_MESSAGE, 503);
  if (kind === "audit") {
    if (channels.length === 0) return removeExtras({ monitorId: { in: monitorIds }, kind: "audit" });
    try {
      await prisma.$transaction([
        prisma.wmMonitorExtraChannel.deleteMany({ where: { monitorId: { in: monitorIds }, kind: "audit" } }),
        prisma.wmMonitorExtraChannel.createMany({
          data: monitorIds.flatMap((monitorId) => channels.map((c, i) => ({ monitorId, kind: "audit", channelId: c.id, channelName: c.name, position: i }))),
        }),
      ]);
    } catch (e) {
      if (isMissingStorage(e)) throw notReadyExtra();
      throw e;
    }
    return;
  }

  if (channels.length === 0) {
    try {
      await prisma.wmMonitorChannel.deleteMany({ where: { monitorId: { in: monitorIds } } });
    } catch (e) {
      if (!isMissingStorage(e)) throw e; // nothing stored, nothing to remove
    }
    return removeExtras({ monitorId: { in: monitorIds }, kind: "monitor" });
  }

  const [first, ...rest] = channels;
  const upserts = monitorIds.map((monitorId) =>
    prisma.wmMonitorChannel.upsert({
      where: { monitorId },
      create: { monitorId, channelId: first.id, channelName: first.name },
      update: { channelId: first.id, channelName: first.name },
    }),
  );
  if (rest.length === 0) {
    try {
      await prisma.$transaction(upserts);
    } catch (e) {
      if (isMissingStorage(e)) throw notReady();
      throw e;
    }
    // Extras of an earlier, longer list are dropped; without the extra table there are none.
    return removeExtras({ monitorId: { in: monitorIds }, kind: "monitor" });
  }
  try {
    await prisma.$transaction([
      ...upserts,
      prisma.wmMonitorExtraChannel.deleteMany({ where: { monitorId: { in: monitorIds }, kind: "monitor" } }),
      prisma.wmMonitorExtraChannel.createMany({
        data: monitorIds.flatMap((monitorId) => rest.map((c, i) => ({ monitorId, kind: "monitor", channelId: c.id, channelName: c.name, position: i + 1 }))),
      }),
    ]);
  } catch (e) {
    if (isMissingStorage(e)) throw notReadyExtra();
    throw e;
  }
}

/** Removes the channel rows (both tables) of deleted monitors. Best effort. */
export async function dropChannelRows(monitorIds: string[]): Promise<void> {
  if (!monitorIds.length) return;
  if (Date.now() >= channelTableMissingUntil) {
    try {
      await prisma.wmMonitorChannel.deleteMany({ where: { monitorId: { in: monitorIds } } });
    } catch (e) {
      if (isMissingStorage(e)) channelTableMissingUntil = Date.now() + 10 * 60_000;
      else console.warn("[website-monitor] Slack channel cleanup failed:", e instanceof Error ? e.message : "error");
    }
  }
  try {
    await removeExtras({ monitorId: { in: monitorIds } });
  } catch (e) {
    console.warn("[website-monitor] Slack extra channel cleanup failed:", e instanceof Error ? e.message : "error");
  }
}

// ---------------------------------------------------------------------------
// Bot settings of the organization (GET / PUT /api/website-monitor/slack)
// ---------------------------------------------------------------------------

export async function getSlackStatus(orgId: string): Promise<SlackStatusDto> {
  const settings = await prisma.wmSettings.findUnique({ where: { organizationId: orgId }, select: { slackWebhookEnc: true } });
  const webhookConfigured = !!settings?.slackWebhookEnc;
  let row: { botTokenEnc: string | null; teamName: string | null; defaultChannelId: string | null; defaultChannelName: string | null } | null = null;
  try {
    row = await prisma.wmSlack.findUnique({
      where: { organizationId: orgId },
      select: { botTokenEnc: true, teamName: true, defaultChannelId: true, defaultChannelName: true },
    });
  } catch (e) {
    if (isMissingStorage(e)) {
      return { storageReady: false, configured: false, tokenHint: null, teamName: null, defaultChannel: null, webhookConfigured };
    }
    throw e;
  }
  const token = decryptOrNull(row?.botTokenEnc);
  return {
    storageReady: true,
    configured: !!row?.botTokenEnc,
    tokenHint: token ? `…${token.slice(-4)}` : null,
    teamName: row?.teamName ?? null,
    defaultChannel:
      row?.botTokenEnc && row.defaultChannelId && isChannelId(row.defaultChannelId)
        ? { id: row.defaultChannelId, name: row.defaultChannelName || row.defaultChannelId }
        : null,
    webhookConfigured,
  };
}

/**
 * Body: { botToken?: string | null, defaultChannel?: { id, name } | null }.
 * A new token is checked with Slack (auth.test) before it is stored. null / "" removes the token and the default channel
 * (the channels of the monitors are kept).
 */
export async function saveSlack(orgId: string, userId: string, body: Record<string, unknown>): Promise<void> {
  try {
    const existing = await prisma.wmSlack.findUnique({ where: { organizationId: orgId } });
    const data: { botTokenEnc?: string | null; teamName?: string | null; defaultChannelId?: string | null; defaultChannelName?: string | null } = {};
    let hasToken = !!existing?.botTokenEnc;
    let changed = false;

    if (body.botToken !== undefined) {
      if (body.botToken === null || body.botToken === "") {
        Object.assign(data, { botTokenEnc: null, teamName: null, defaultChannelId: null, defaultChannelName: null });
        hasToken = false;
        changed = !!existing;
      } else if (typeof body.botToken === "string") {
        const token = body.botToken.trim();
        if (!isBotToken(token)) throw new WmError("Bot token ต้องขึ้นต้นด้วย xoxb- (คัดลอก Bot User OAuth Token จากหน้า OAuth & Permissions)", 400);
        const t = await slackAuthTest(token);
        if (!t.ok) throw new WmError(`Slack ไม่รับ token นี้: ${t.error ?? "ไม่ทราบสาเหตุ"}`, 400);
        data.botTokenEnc = encrypt(token);
        data.teamName = t.team;
        // A token of another workspace makes the old default channel meaningless.
        if (existing?.teamName && t.team && existing.teamName !== t.team) {
          data.defaultChannelId = null;
          data.defaultChannelName = null;
        }
        hasToken = true;
        changed = true;
      } else {
        throw new WmError("Bot token ไม่ถูกต้อง", 400);
      }
    }

    if (body.defaultChannel !== undefined) {
      const ch = parseChannelInput(body.defaultChannel);
      if (ch === null || ch === undefined) {
        data.defaultChannelId = null;
        data.defaultChannelName = null;
        changed = changed || !!existing?.defaultChannelId;
      } else {
        if (!hasToken) throw new WmError("ต้องบันทึก Bot token ก่อนจึงจะเลือก channel เริ่มต้นได้", 400);
        data.defaultChannelId = ch.id;
        data.defaultChannelName = ch.name;
        changed = true;
      }
    }

    if (!changed) return;
    await prisma.wmSlack.upsert({
      where: { organizationId: orgId },
      create: { organizationId: orgId, ...data, updatedById: userId },
      update: { ...data, updatedById: userId },
    });
    clearChannelCache(orgId);
  } catch (e) {
    if (isMissingStorage(e)) throw notReady();
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Channel list of the workspace (cached for 60 s per organization)
// ---------------------------------------------------------------------------

const CHANNEL_CACHE_MS = 60_000;
const channelCache = new Map<string, { at: number; channels: SlackChannelInfo[]; truncated: boolean }>();

export function clearChannelCache(orgId: string): void {
  channelCache.delete(orgId);
}

export type ChannelListResult =
  /** truncated = Slack's full channel listing was cut short; channels the bot is in are still all there. */
  | { ok: true; channels: SlackChannelInfo[]; truncated: boolean }
  | { ok: false; noToken: boolean; error: string };

export async function listWorkspaceChannels(orgId: string, refresh: boolean): Promise<ChannelListResult> {
  const token = await getBotToken(orgId);
  if (!token) return { ok: false, noToken: true, error: "ยังไม่ได้บันทึก Slack Bot token ไปที่หน้า Settings เพื่อเชื่อม Slack ก่อน" };
  const hit = channelCache.get(orgId);
  if (!refresh && hit && Date.now() - hit.at < CHANNEL_CACHE_MS) return { ok: true, channels: hit.channels, truncated: hit.truncated };
  const r = await slackListChannels(token);
  if (!r.ok) return { ok: false, noToken: false, error: r.error ?? "อ่านรายชื่อ channel จาก Slack ไม่ได้" };
  channelCache.set(orgId, { at: Date.now(), channels: r.channels, truncated: r.truncated });
  return { ok: true, channels: r.channels, truncated: r.truncated };
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

/** Posts one message to a resolved destination, falling back to the webhook when a bot post fails. Never throws. */
export async function sendToDestination(dest: Destination, text: string, tiers: SlackBlockTiers = []): Promise<SlackSendResult> {
  try {
    if (dest.via === "none") {
      return { ok: false, error: NO_SLACK_MESSAGE, via: "none", channelName: null };
    }
    if (dest.via === "webhook") {
      const r = await postSlack(dest.webhookUrl, text, tiers);
      return { ok: r.ok, error: r.ok ? null : r.error || "ส่งไม่สำเร็จ", via: "webhook", channelName: null };
    }
    const r = await slackPostMessage(dest.token, dest.channel.id, text, tiers);
    if (r.ok) return { ok: true, error: null, via: dest.via, channelName: dest.channel.name };
    const reason = r.error || slackErrorThai(r.code);
    if (dest.webhookUrl) {
      console.warn(`[website-monitor] Slack post to channel ${dest.channel.id} failed (${r.code ?? "unknown"}); sending through the webhook`);
      const w = await postSlack(dest.webhookUrl, fallbackText(dest.channel.name, reason, text));
      return {
        ok: w.ok,
        error: w.ok ? `ส่งเข้า #${dest.channel.name} ไม่ได้ (${reason}) จึงส่งผ่าน webhook แทน` : w.error || "ส่งไม่สำเร็จ",
        via: "webhook",
        channelName: null,
      };
    }
    return { ok: false, error: reason, via: dest.via, channelName: dest.channel.name };
  } catch (e) {
    console.warn("[website-monitor] Slack send failed:", e instanceof Error ? e.message : "error");
    return { ok: false, error: "ส่งไม่สำเร็จ", via: dest.via, channelName: dest.via === "webhook" || dest.via === "none" ? null : dest.channel.name };
  }
}

/**
 * Sends one message for a monitor (or, with monitorId null, to the organization's default destination) through the routing rule,
 * to every destination of that kind. Never throws.
 */
export async function sendToMonitor(
  orgId: string,
  monitorId: string | null,
  text: string,
  tiers: SlackBlockTiers = [],
  kind: ChannelKind = "monitor",
): Promise<SlackSendResult> {
  try {
    const orgs = await loadOrgSlack([orgId]);
    const set = monitorId ? (await loadMonitorChannelSets([monitorId])).get(monitorId) ?? null : null;
    const dests = resolveDestinations(orgs.get(orgId), channelsFor(set, kind), kind);
    if (kind === "audit" && dests[0].via === "none") {
      return { ok: false, error: orgs.get(orgId)?.botToken ? AUDIT_NO_CHANNEL_MESSAGE : AUDIT_NO_BOT_MESSAGE, via: "none", channelName: null };
    }
    const results: SlackSendResult[] = [];
    for (const d of dests) results.push(await sendToDestination(d, text, tiers));
    return mergeSendResults(results);
  } catch (e) {
    console.warn("[website-monitor] Slack send failed:", e instanceof Error ? e.message : "error");
    return { ok: false, error: "ส่งไม่สำเร็จ", via: "none", channelName: null };
  }
}

/**
 * Where a message of this kind of the monitor would go right now, without sending anything. Never throws.
 * reason = why nothing would be sent (via "none"), in Thai; null otherwise.
 */
export async function previewDestination(
  orgId: string,
  monitorId: string | null,
  kind: ChannelKind,
): Promise<{ via: "channel" | "default" | "webhook" | "none"; channelNames: string[]; reason: string | null }> {
  try {
    const orgs = await loadOrgSlack([orgId]);
    const set = monitorId ? (await loadMonitorChannelSets([monitorId])).get(monitorId) ?? null : null;
    const dests = resolveDestinations(orgs.get(orgId), channelsFor(set, kind), kind);
    const channelNames: string[] = [];
    for (const d of dests) if (d.via === "channel" || d.via === "default") channelNames.push(d.channel.name);
    let reason: string | null = null;
    if (dests[0].via === "none") {
      reason = kind !== "audit" ? NO_SLACK_MESSAGE : orgs.get(orgId)?.botToken ? AUDIT_NO_CHANNEL_MESSAGE : AUDIT_NO_BOT_MESSAGE;
    }
    return { via: dests[0].via, channelNames, reason };
  } catch (e) {
    console.warn("[website-monitor] could not work out the Slack destination:", e instanceof Error ? e.message : "error");
    return { via: "none", channelNames: [], reason: null };
  }
}
