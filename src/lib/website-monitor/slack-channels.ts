/**
 * Website Monitor: which Slack channel an alert goes to.
 *
 * The organization saves a Slack bot token (wm_slack, stored encrypted) and optionally a default channel; a monitor may
 * have its own channel (wm_monitor_channels). Both tables are created by hand (scripts/sql/add-website-monitor-links-channels-tables.sql),
 * so every read here answers "no bot token / no channel" while they do not exist and every write says so in Thai.
 *
 * Routing of an alert of monitor M in organization O:
 *   1. O has a bot token and M has a channel          -> that channel      (via "channel")
 *   2. O has a bot token and a default channel        -> the default      (via "default")
 *   3. O has a webhook                                -> the webhook      (via "webhook")
 *   4. otherwise                                      -> nothing is sent  (via "none")
 * When a bot post (1 or 2) fails and O has a webhook, the message goes to the webhook with a warning line on top.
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
import type { SlackChannelDto, SlackStatusDto } from "./types";
import { WmError, isMissingStorage } from "./util";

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

// ---------------------------------------------------------------------------
// Pure parts
// ---------------------------------------------------------------------------

/** The routing rule above. org = null / undefined: the organization has nothing saved. */
export function resolveDestination(org: OrgSlack | null | undefined, monitorChannel: SlackChannelDto | null | undefined): Destination {
  if (org?.botToken) {
    if (monitorChannel) return { via: "channel", token: org.botToken, channel: monitorChannel, webhookUrl: org.webhookUrl };
    if (org.defaultChannel) return { via: "default", token: org.botToken, channel: org.defaultChannel, webhookUrl: org.webhookUrl };
  }
  if (org?.webhookUrl) return { via: "webhook", webhookUrl: org.webhookUrl };
  return { via: "none" };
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

// ---------------------------------------------------------------------------
// Storage (both tables may be missing)
// ---------------------------------------------------------------------------

/** While a table is known to be missing it is asked for at most once in ten minutes (keeps the error log quiet). */
let slackTableMissingUntil = 0;
let channelTableMissingUntil = 0;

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

/** The channel of each monitor that has one. Empty while the table is missing or when it cannot be read. */
export async function loadMonitorChannels(monitorIds: string[]): Promise<Map<string, SlackChannelDto>> {
  const out = new Map<string, SlackChannelDto>();
  if (!monitorIds.length || Date.now() < channelTableMissingUntil) return out;
  try {
    const rows = await prisma.wmMonitorChannel.findMany({
      where: { monitorId: { in: monitorIds } },
      select: { monitorId: true, channelId: true, channelName: true },
    });
    for (const r of rows) out.set(r.monitorId, { id: r.channelId, name: r.channelName });
  } catch (e) {
    if (isMissingStorage(e)) channelTableMissingUntil = Date.now() + 10 * 60_000;
    else console.warn("[website-monitor] could not read the Slack channels of the monitors:", e instanceof Error ? e.message : "error");
  }
  return out;
}

/** Everything the runner needs to route the alerts of one run: one query per table. */
export async function loadRouting(
  orgIds: string[],
  monitorIds: string[],
  webhookEncByOrg?: Map<string, string | null>,
): Promise<{ orgs: Map<string, OrgSlack>; channels: Map<string, SlackChannelDto> }> {
  const [orgs, channels] = await Promise.all([loadOrgSlack(orgIds, webhookEncByOrg), loadMonitorChannels(monitorIds)]);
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

/** Throws the 503 for a missing wm_monitor_channels table (used before work that would set a channel). */
export async function assertChannelStorage(): Promise<void> {
  try {
    await prisma.wmMonitorChannel.findFirst({ select: { id: true } });
    channelTableMissingUntil = 0;
  } catch (e) {
    if (isMissingStorage(e)) throw notReady();
    throw e;
  }
}

/** Sets (object) or removes (null) the channel of these monitors. The caller has checked that they belong to the organization. */
export async function setMonitorChannels(monitorIds: string[], channel: SlackChannelDto | null): Promise<void> {
  if (!monitorIds.length) return;
  try {
    if (channel === null) {
      await prisma.wmMonitorChannel.deleteMany({ where: { monitorId: { in: monitorIds } } });
      return;
    }
    await prisma.$transaction(
      monitorIds.map((monitorId) =>
        prisma.wmMonitorChannel.upsert({
          where: { monitorId },
          create: { monitorId, channelId: channel.id, channelName: channel.name },
          update: { channelId: channel.id, channelName: channel.name },
        }),
      ),
    );
  } catch (e) {
    if (isMissingStorage(e)) {
      if (channel === null) return; // nothing stored, nothing to remove
      throw notReady();
    }
    throw e;
  }
}

/** Removes the channel rows of deleted monitors. Best effort. */
export async function dropChannelRows(monitorIds: string[]): Promise<void> {
  if (!monitorIds.length || Date.now() < channelTableMissingUntil) return;
  try {
    await prisma.wmMonitorChannel.deleteMany({ where: { monitorId: { in: monitorIds } } });
  } catch (e) {
    if (isMissingStorage(e)) channelTableMissingUntil = Date.now() + 10 * 60_000;
    else console.warn("[website-monitor] Slack channel cleanup failed:", e instanceof Error ? e.message : "error");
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
      return { ok: false, error: "ยังไม่ได้ตั้งค่า Slack (ไม่มีทั้ง webhook URL และ Bot token)", via: "none", channelName: null };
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

/** Sends one message for a monitor (or, with monitorId null, to the organization's default destination) through the routing rule. Never throws. */
export async function sendToMonitor(orgId: string, monitorId: string | null, text: string, tiers: SlackBlockTiers = []): Promise<SlackSendResult> {
  try {
    const orgs = await loadOrgSlack([orgId]);
    const channel = monitorId ? (await loadMonitorChannels([monitorId])).get(monitorId) ?? null : null;
    return await sendToDestination(resolveDestination(orgs.get(orgId), channel), text, tiers);
  } catch (e) {
    console.warn("[website-monitor] Slack send failed:", e instanceof Error ? e.message : "error");
    return { ok: false, error: "ส่งไม่สำเร็จ", via: "none", channelName: null };
  }
}
