/** Website Monitor: Slack incoming-webhook messages and the Slack Web API calls of the bot token. Nothing here throws and nothing logs the webhook URL or the token. */
import type { WmEvent } from "./engine";
import { formatDuration } from "./format";
import type { CauseCode } from "./types";

export function isSlackWebhook(url: string): boolean {
  return typeof url === "string" && url.startsWith("https://hooks.slack.com/") && url.length > "https://hooks.slack.com/".length;
}

/** One Slack Block Kit block. */
export type SlackBlock = Record<string, unknown>;
/**
 * The layouts of one message, richest first. Each is tried in turn and the plain text is the last resort, so a
 * workspace or an app that does not accept a block type still gets the message.
 */
export type SlackBlockTiers = SlackBlock[][];

async function postWebhookBody(url: string, body: unknown): Promise<{ ok: boolean; status: number | null; error: string | null }> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
      redirect: "error",
    });
    if (res.ok) return { ok: true, status: res.status, error: null };
    return { ok: false, status: res.status, error: `Slack answered HTTP ${res.status}` };
  } catch (e) {
    const name = (e as { name?: string } | null)?.name;
    return { ok: false, status: null, error: name === "TimeoutError" ? "Slack did not answer within 8 seconds" : "Could not reach Slack" };
  }
}

/**
 * Posts to an incoming webhook. With `tiers`, each layout is tried in turn: Slack answers HTTP 400 for blocks it does
 * not accept, and then the next simpler layout is sent; the last try is the plain text.
 */
export async function postSlack(
  url: string,
  text: string,
  tiers: SlackBlockTiers = [],
): Promise<{ ok: boolean; status: number | null; error: string | null }> {
  if (!isSlackWebhook(url)) return { ok: false, status: null, error: "Not a Slack webhook URL" };
  for (let i = 0; i < tiers.length; i++) {
    if (!tiers[i].length) continue;
    const r = await postWebhookBody(url, { text, blocks: tiers[i] });
    if (r.ok || r.status !== 400) return r;
    console.warn(`[website-monitor] Slack webhook refused message layout ${i + 1} of ${tiers.length} (HTTP 400); trying a simpler one`);
  }
  return postWebhookBody(url, { text });
}

// ---------------------------------------------------------------------------
// Slack Web API (bot token). Every function answers instead of throwing; the token is never logged or put in a message.
// ---------------------------------------------------------------------------

const SLACK_API = "https://slack.com/api";
const SLACK_API_TIMEOUT_MS = 8000;

/** A Slack bot user token ("Bot User OAuth Token"). */
export function isBotToken(s: string): boolean {
  return typeof s === "string" && /^xoxb-[A-Za-z0-9-]{20,}$/.test(s);
}

/** A Slack public / private channel id such as "C012ABCDEF". */
export function isChannelId(s: string): boolean {
  return typeof s === "string" && /^[CG][A-Z0-9]{6,20}$/.test(s);
}

interface SlackApiResponse {
  /** HTTP status; null when Slack could not be reached. */
  status: number | null;
  /** Parsed JSON body; null when there was none. */
  data: Record<string, unknown> | null;
  /** Seconds from the Retry-After header, 0 when absent. */
  retryAfter: number;
  /** "timeout" or "network" when the request itself failed, otherwise null. */
  failure: "timeout" | "network" | null;
}

async function slackApi(token: string, url: string, init: { method: "GET" | "POST"; json?: unknown }): Promise<SlackApiResponse> {
  try {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (init.json !== undefined) headers["Content-Type"] = "application/json; charset=utf-8";
    const res = await fetch(url, {
      method: init.method,
      headers,
      body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
      signal: AbortSignal.timeout(SLACK_API_TIMEOUT_MS),
      redirect: "error",
      cache: "no-store",
    });
    const data = (await res.json().catch(() => null)) as unknown;
    const retryAfter = Number(res.headers.get("retry-after")) || 0;
    return {
      status: res.status,
      data: data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : null,
      retryAfter,
      failure: null,
    };
  } catch (e) {
    const name = (e as { name?: string } | null)?.name;
    return { status: null, data: null, retryAfter: 0, failure: name === "TimeoutError" ? "timeout" : "network" };
  }
}

/** The Slack error code of a response that did not succeed: Slack's own "error" field, or a code made from the HTTP status. */
function slackCodeOf(r: SlackApiResponse): string {
  if (r.failure) return r.failure;
  const code = r.data && typeof r.data.error === "string" ? r.data.error : null;
  if (code) return code;
  if (r.status === 429) return "ratelimited";
  return r.status && r.status >= 400 ? `http_${r.status}` : "unknown";
}

/** Plain Thai words for a Slack error code (or "timeout" / "network" from this file). */
export function slackErrorThai(code: string | null | undefined): string {
  switch (code) {
    case "not_in_channel":
      return "บอทยังไม่ได้อยู่ใน channel นี้ พิมพ์ /invite @ชื่อบอท ใน channel นั้นก่อน";
    case "channel_not_found":
      return "ไม่พบ channel นี้ (อาจถูกลบ หรือเป็น private channel ที่บอทยังไม่ได้ถูกเชิญ)";
    case "is_archived":
      return "channel นี้ถูก archive แล้ว";
    case "invalid_auth":
    case "token_revoked":
    case "account_inactive":
    case "not_authed":
      return "Bot token ใช้ไม่ได้แล้ว ให้วาง token ใหม่ในหน้า Settings";
    case "missing_scope":
      return "Bot token ยังไม่มีสิทธิ์ที่ต้องใช้ ให้เพิ่ม scope chat:write, chat:write.public, channels:read และ groups:read แล้วกด Reinstall to Workspace";
    case "ratelimited":
      return "Slack จำกัดจำนวนคำขอชั่วคราว ลองใหม่อีกครั้งในอีกสักครู่";
    case "timeout":
      return "Slack ไม่ตอบภายใน 8 วินาที";
    case "network":
      return "เชื่อมต่อ Slack ไม่ได้";
    default:
      return `Slack ตอบ error: ${code || "unknown"}`;
  }
}

/** Checks a bot token (auth.test). team = the workspace name when Slack gives one. error is Thai. */
export async function slackAuthTest(token: string): Promise<{ ok: boolean; team: string | null; error: string | null }> {
  const r = await slackApi(token, `${SLACK_API}/auth.test`, { method: "POST" });
  if (r.data?.ok === true) {
    const team = typeof r.data.team === "string" && r.data.team.trim() ? r.data.team.trim().slice(0, 120) : null;
    return { ok: true, team, error: null };
  }
  return { ok: false, team: null, error: slackErrorThai(slackCodeOf(r)) };
}

export interface SlackChannelInfo {
  id: string;
  name: string;
  isPrivate: boolean;
  isMember: boolean;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const CHANNEL_TYPES = "public_channel,private_channel";
/** users.conversations: the bot's own channels, 200 per page. */
const MEMBER_MAX_PAGES = 10;
/** conversations.list: every channel of the workspace, 999 per page (Slack: "an integer under 1000"). */
const LIST_PAGE_SIZE = "999";
const LIST_MAX_PAGES = 20;
/** Both listings together stop after this long, so the route answers well inside the function limit. */
const LIST_BUDGET_MS = 20_000;

/**
 * Reads one paged Slack channel listing into `into`. complete = the last page was reached.
 * Slack filters archived channels out after cutting a page, so a page can be short or empty and still have a next cursor.
 */
async function collectChannelPages(
  token: string,
  method: "users.conversations" | "conversations.list",
  pageSize: string,
  maxPages: number,
  deadline: number,
  botIsMember: boolean,
  into: Map<string, SlackChannelInfo>,
): Promise<{ ok: boolean; code: string | null; complete: boolean }> {
  let cursor = "";
  for (let page = 0; page < maxPages; page++) {
    if (Date.now() > deadline) return { ok: true, code: null, complete: false };
    const params = new URLSearchParams({ types: CHANNEL_TYPES, exclude_archived: "true", limit: pageSize });
    if (cursor) params.set("cursor", cursor);
    const url = `${SLACK_API}/${method}?${params.toString()}`;
    let r = await slackApi(token, url, { method: "GET" });
    if (r.status === 429) {
      await sleep(Math.min(Math.max(r.retryAfter, 0), 3) * 1000);
      r = await slackApi(token, url, { method: "GET" });
    }
    if (r.data?.ok !== true) return { ok: false, code: slackCodeOf(r), complete: false };
    const list = Array.isArray(r.data.channels) ? (r.data.channels as unknown[]) : [];
    for (const c of list) {
      const o = c as { id?: unknown; name?: unknown; is_private?: unknown; is_member?: unknown; is_archived?: unknown } | null;
      if (!o || typeof o.id !== "string" || typeof o.name !== "string" || o.is_archived === true) continue;
      const before = into.get(o.id);
      into.set(o.id, {
        id: o.id,
        name: o.name,
        isPrivate: o.is_private === true,
        isMember: botIsMember || o.is_member === true || before?.isMember === true,
      });
    }
    const meta = r.data.response_metadata as { next_cursor?: unknown } | null | undefined;
    cursor = meta && typeof meta.next_cursor === "string" ? meta.next_cursor : "";
    if (!cursor) return { ok: true, code: null, complete: true };
  }
  return { ok: true, code: null, complete: false };
}

/**
 * Public and private channels the bot can see, sorted by name. error is Thai.
 * The bot's own channels are read first (users.conversations), so a channel the bot was invited to is always in the
 * list, even in a workspace with more channels than the full listing (conversations.list) gets through.
 * truncated = the full listing did not reach its end, so a public channel the bot is not in may be missing.
 */
export async function slackListChannels(
  token: string,
): Promise<{ ok: boolean; channels: SlackChannelInfo[]; error: string | null; truncated: boolean }> {
  const found = new Map<string, SlackChannelInfo>();
  const deadline = Date.now() + LIST_BUDGET_MS;
  const mine = await collectChannelPages(token, "users.conversations", "200", MEMBER_MAX_PAGES, deadline, true, found);
  const all = await collectChannelPages(token, "conversations.list", LIST_PAGE_SIZE, LIST_MAX_PAGES, deadline, false, found);
  if (!mine.ok && !all.ok) return { ok: false, channels: [], error: slackErrorThai(all.code ?? mine.code), truncated: false };
  const channels: SlackChannelInfo[] = [];
  found.forEach((c) => channels.push(c));
  channels.sort((a, b) => a.name.localeCompare(b.name));
  return { ok: true, channels, error: null, truncated: !(all.ok && all.complete) };
}

/**
 * Slack error codes that mean the message cannot be delivered whatever its layout is (the token, the channel or the
 * connection). Any other error on a message with blocks is taken as "this layout is not accepted".
 */
const DELIVERY_FAILURE_CODES = new Set([
  "timeout",
  "network",
  "ratelimited",
  "channel_not_found",
  "not_in_channel",
  "is_archived",
  "invalid_auth",
  "not_authed",
  "token_revoked",
  "token_expired",
  "account_inactive",
  "missing_scope",
  "no_permission",
  "restricted_action",
  "access_denied",
  "ekm_access_denied",
  "team_access_not_granted",
  "fatal_error",
  "internal_error",
  "service_unavailable",
  "request_timeout",
]);

/** False when sending the same message with a simpler layout cannot help. */
export function isLayoutRefusal(code: string | null): boolean {
  if (!code) return false;
  if (DELIVERY_FAILURE_CODES.has(code)) return false;
  return !/^http_5\d\d$/.test(code);
}

/**
 * Posts a message to a channel with the bot token (chat.postMessage). code = Slack's error code; error is Thai.
 * With `tiers`, each layout is tried in turn and the plain text last; `text` is also what notifications show.
 */
export async function slackPostMessage(
  token: string,
  channelId: string,
  text: string,
  tiers: SlackBlockTiers = [],
): Promise<{ ok: boolean; error: string | null; code: string | null }> {
  const base = { channel: channelId, text, unfurl_links: false, unfurl_media: false };
  for (let i = 0; i < tiers.length; i++) {
    if (!tiers[i].length) continue;
    const r = await slackApi(token, `${SLACK_API}/chat.postMessage`, { method: "POST", json: { ...base, blocks: tiers[i] } });
    if (r.data?.ok === true) return { ok: true, error: null, code: null };
    const code = slackCodeOf(r);
    if (!isLayoutRefusal(code)) return { ok: false, error: slackErrorThai(code), code };
    console.warn(`[website-monitor] Slack refused message layout ${i + 1} of ${tiers.length} (${code}); trying a simpler one`);
  }
  const r = await slackApi(token, `${SLACK_API}/chat.postMessage`, { method: "POST", json: base });
  if (r.data?.ok === true) return { ok: true, error: null, code: null };
  const code = slackCodeOf(r);
  return { ok: false, error: slackErrorThai(code), code };
}

/** "2026-01-01 14:05:09 (Asia/Bangkok)" */
export function formatBangkok(d: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const p = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
  const hour = p("hour") === "24" ? "00" : p("hour");
  return `${p("year")}-${p("month")}-${p("day")} ${hour}:${p("minute")}:${p("second")} (Asia/Bangkok)`;
}

/** Slack reads &, < and > as markup, so text that comes from a monitor or a checked site is escaped. */
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** A Slack member id such as "U012ABCDEF" from "U012ABCDEF", "@u012abcdef" or "<@U012ABCDEF>"; null when it is not one. */
export function normalizeSlackMemberId(input: string): string | null {
  if (typeof input !== "string") return null;
  let v = input.trim();
  if (v.startsWith("<") && v.endsWith(">")) v = v.slice(1, -1).trim();
  if (v.startsWith("@")) v = v.slice(1).trim();
  v = v.toUpperCase();
  return /^[UW][A-Z0-9]{5,20}$/.test(v) ? v : null;
}

/** A person to tag in an alert: Slack member id plus the name the message addresses them by. */
export interface SlackMention {
  memberId: string;
  name: string;
}

/**
 * The line that tags the owners and addresses them by name, for example "<@U012ABCDEF> พี่กิ๊กครับ"
 * (wording set by the owner on 2026-11-30: "พี่" + name + "ครับ", names stored in Thai; the ending was "ค้าบ" at first and the owner changed it to "ครับ" the same day).
 * A name in Latin letters gets a space on each side ("พี่ Giggs ครับ"), a Thai name does not.
 * A name that already starts with "พี่" or "คุณ" is used as typed.
 * The tag itself must stay unescaped; the name is typed by a user, so it is escaped. Invalid ids and repeats are dropped.
 */
function ownerLine(mentions: SlackMention[]): string | null {
  const latin = /[A-Za-z0-9]/;
  const seen = new Set<string>();
  const parts: string[] = [];
  let lastName = "";
  for (const m of mentions) {
    const id = normalizeSlackMemberId(m.memberId);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = (m.name || "").trim();
    lastName = name;
    const called = !name
      ? ""
      : name.startsWith("พี่") || name.startsWith("คุณ")
        ? name
        : latin.test(name[0])
          ? `พี่ ${name}`
          : `พี่${name}`;
    parts.push(called ? `<@${id}> ${esc(called)}` : `<@${id}>`);
  }
  if (!parts.length) return null;
  return `${parts.join(" ")}${lastName && latin.test(lastName[lastName.length - 1]) ? " " : ""}ครับ`;
}

const MEANING_REFUSED = "เว็บยังทำงานอยู่ แต่ติดสิทธิ์ หรือโดนไฟร์วอลล์บล็อก";
const MEANING_RATE_LIMITED = "เว็บยังทำงานอยู่ แต่จำกัดจำนวนคำขอ (ยิงถี่เกินไป)";

/** What a refused check means (the yellow rows of the owner's status table), for the "blocked" warning. */
export function blockedMeaning(httpStatus: number | null): string {
  if (httpStatus === 429) return MEANING_RATE_LIMITED;
  if (httpStatus === 401 || httpStatus === 403) return MEANING_REFUSED;
  return "เว็บยังทำงานอยู่ แต่ระบบกันบอตของเว็บบล็อกตัวตรวจ";
}

/**
 * What a failed check means, in plain words, following the status table the owner gave on 2026-11-30.
 * level "warn" = the site itself still answers but refuses the monitor (401, 403, 429): shown yellow, not red.
 * Since 2026-11-30 the checker passes those three statuses with a note (blockedNote in check.ts) and they are
 * reported by the "blocked" event instead, so they no longer reach this function from a live check; the branch
 * stays for incidents opened before that change.
 * text null = nothing useful to add beyond the cause line.
 */
export function downMeaning(cause: CauseCode, httpStatus: number | null): { level: "warn" | "down"; text: string | null } {
  const down = (text: string | null) => ({ level: "down" as const, text });
  const warn = (text: string) => ({ level: "warn" as const, text });
  switch (cause) {
    case "keyword":
      return down("หน้าเว็บเปิดได้ แต่ไม่เจอ keyword ที่ตั้งไว้ (เนื้อหาอาจเปลี่ยน หรือขึ้นหน้า error)");
    case "redirect":
      return down("redirect ผิดปกติ (วนซ้ำ มากเกิน 5 ครั้ง หรือปลายทางใช้ไม่ได้)");
    case "timeout":
      return down("ไม่มีรหัสตอบกลับ: server ไม่ตอบภายในเวลาที่ตั้งไว้ (timeout)");
    case "dns":
      return down("ไม่มีรหัสตอบกลับ: DNS พัง หาโดเมนไม่เจอ");
    case "refused":
      return down("ไม่มีรหัสตอบกลับ: server ปฏิเสธการเชื่อมต่อ");
    case "reset":
      return down("ไม่มีรหัสตอบกลับ: server ตัดการเชื่อมต่อกลางทาง");
    case "tls":
      return down("ไม่มีรหัสตอบกลับ: SSL มีปัญหา หรือหมดอายุ");
    case "blocked_target":
      return down("ที่อยู่ปลายทางเป็นเครือข่ายภายใน ระบบไม่ตรวจให้");
    case "http_4xx":
    case "http_5xx":
      break;
    default:
      return down(null);
  }
  const s = httpStatus ?? 0;
  if (s === 401 || s === 403) return warn(MEANING_REFUSED);
  if (s === 429) return warn(MEANING_RATE_LIMITED);
  if (s === 404 || s === 410) return down("ไม่พบหน้า");
  if (s === 500) return down("ระบบหลังบ้าน error เช่น PHP หรือฐานข้อมูล");
  if (s === 502 || s === 503 || s === 504) return down("server ล่ม รับโหลดไม่ไหว หรือ timeout");
  if (s >= 520 && s <= 526) return down("error ของ Cloudflare (Cloudflare ติดต่อ server ต้นทางไม่ได้)");
  if (s >= 500) return down("server ตอบ error (5xx)");
  if (s >= 400) return down("เว็บปฏิเสธคำขอ (4xx)");
  return down(null);
}

/**
 * The message of the "Test notification" buttons. Without a monitor: one line.
 * With a monitor: the site, then its owners tagged exactly as a real alert tags them, or a line saying that nobody
 * is chosen, so a run over every monitor shows which projects are still without an owner (owner's order, 2026-11-30).
 * position = "project 3 of 25" for such a run.
 */
export function testMessageFor(
  monitor: { name: string; url: string } | null,
  mentions: SlackMention[] = [],
  position: { index: number; total: number } | null = null,
): string {
  const lines = [":white_check_mark: *TEST* Test notification from Mars Website Monitor"];
  if (!monitor) return lines[0];
  lines.push(`Website: ${esc(monitor.name)} (${esc(monitor.url)})`);
  if (position) lines.push(`โปรเจกต์ที่ ${position.index} จาก ${position.total}`);
  lines.push(ownerLine(mentions) ?? "ผู้ดูแล: ยังไม่ได้เลือก");
  return lines.join("\n");
}

/** appUrl = host of the app, for example "mars.example.com" (VERCEL_PROJECT_PRODUCTION_URL), or null for no link. */
export function messageFor(
  event: WmEvent,
  monitor: { id: string; name: string; url: string },
  appUrl: string | null,
  mentions: SlackMention[] = [],
): string {
  const head = `${esc(monitor.name)} (${esc(monitor.url)})`;
  let lines: string[];
  switch (event.type) {
    case "down": {
      const meaning = downMeaning(event.cause, event.httpStatus);
      lines = [
        meaning.level === "warn" ? `:large_yellow_circle: *WARNING* ${head}` : `:red_circle: *DOWN* ${head}`,
        `Cause: ${esc(event.detail)}`,
      ];
      if (meaning.text) lines.push(`อาการ: ${meaning.text}`);
      lines.push(`Since: ${formatBangkok(event.since)}`);
      break;
    }
    case "blocked":
      lines = [
        `:large_yellow_circle: *WARNING* ${head}`,
        `Cause: ${esc(event.detail)}`,
        `อาการ: ${blockedMeaning(event.httpStatus)}`,
        "Mars ยังนับว่าเว็บ Up แต่ตรวจหน้าเว็บจริงไม่ได้ จนกว่าผู้ดูแลเว็บจะอนุญาต User-Agent MarsWebsiteMonitor/1.0",
        `Since: ${formatBangkok(event.since)}`,
      ];
      break;
    case "up":
      lines = [`:large_green_circle: *UP* ${head}`, `Down for ${formatDuration(event.durationSec)}`];
      break;
    case "ssl":
      lines = [
        `:warning: *SSL* ${head}`,
        `Certificate expires in ${event.daysLeft} day${event.daysLeft === 1 ? "" : "s"} (${formatBangkok(event.expiresAt)})`,
      ];
      break;
    case "domain":
      lines = [
        `:warning: *DOMAIN* ${head}`,
        event.daysLeft < 0
          ? `Domain ${esc(event.domain)} expired on ${formatBangkok(event.expiresAt)}`
          : `Domain ${esc(event.domain)} expires in ${event.daysLeft} day${event.daysLeft === 1 ? "" : "s"} (${formatBangkok(event.expiresAt)})`,
      ];
      break;
    case "slow":
      lines = [`:warning: *SLOW* ${head}`, `Response time ${event.responseMs} ms (limit ${event.thresholdMs} ms)`];
      break;
  }
  const call = ownerLine(mentions);
  if (call) lines.push(call);
  if (appUrl) {
    const host = appUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "");
    lines.push(`<https://${host}/website-monitor/${monitor.id}|Open in Mars>`);
  }
  return lines.join("\n");
}
