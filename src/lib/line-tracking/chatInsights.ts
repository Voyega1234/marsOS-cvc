// Chat Insights: reads what customers typed in the chat and sets it against how the lead
// ended (sold, lost, went quiet), so staff can see where customers get stuck and what closes.
//
// This file holds only pure functions (no database, no AI call), so they can be tested alone.
// The database reads and the AI call are in services/chatInsightsService.ts.
//
// Where the text comes from: the LINE webhook keeps every batch it receives in lt_webhook_log
// with the full payload. A text message event carries the customer's text, so the customer's
// side of the chat is already stored there. What the shop's admin typed back is NOT in it:
// LINE does not send the account's own replies to a webhook.
//
// STAFF ONLY. Nothing in this file or its result may be shown to a client viewer.
import { UNKNOWN_PAGE, type SourcePage } from "./sourcePage";

/** Periods the page offers. Short ones hold too few chats to compare. */
export const CHAT_INSIGHTS_RANGES: readonly string[] = ["7d", "14d", "30d", "90d", "all"];
export const CHAT_INSIGHTS_DEFAULT_RANGE = "30d";

export const CHAT_RANGE_LABEL: Record<string, string> = {
  "7d": "7 วัน",
  "14d": "14 วัน",
  "30d": "30 วัน",
  "90d": "90 วัน",
  all: "ทั้งหมด",
};

const RANGE_DAYS: Record<string, number> = { "7d": 7, "14d": 14, "30d": 30, "90d": 90 };

// Every day boundary on this page is a Bangkok day (fixed +7 hours, no daylight saving).
const BKK_OFFSET_MS = 7 * 3_600_000;
export const DAY_MS = 86_400_000;

/** The Bangkok calendar day a moment falls on, as a count of days since 1970-01-01. */
export function bkkDay(ms: number): number {
  return Math.floor((ms + BKK_OFFSET_MS) / DAY_MS);
}

/** The moment a Bangkok day starts. */
export function bkkDayStartMs(day: number): number {
  return day * DAY_MS - BKK_OFFSET_MS;
}

const THAI_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

/** Year, month (0 to 11) and day of the month of a Bangkok day. */
export function bkkDayParts(day: number): { year: number; month: number; date: number } {
  const d = new Date(day * DAY_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth(), date: d.getUTCDate() };
}

/** "15 ธ.ค." or, with the year, "15 ธ.ค. 69" (Buddhist era, two digits). */
export function bkkDayLabel(day: number, withYear = false): string {
  const { year, month, date } = bkkDayParts(day);
  return `${date} ${THAI_MONTHS[month]}${withYear ? ` ${String((year + 543) % 100).padStart(2, "0")}` : ""}`;
}

/** "ธ.ค. 69". */
export function bkkMonthLabel(day: number): string {
  const { year, month } = bkkDayParts(day);
  return `${THAI_MONTHS[month]} ${String((year + 543) % 100).padStart(2, "0")}`;
}

/** The period key to use for whatever came in the address or from the browser. */
export function normaliseChatRange(range: string | null | undefined): string {
  return range && CHAT_INSIGHTS_RANGES.includes(range) ? range : CHAT_INSIGHTS_DEFAULT_RANGE;
}

/**
 * First Bangkok day of a period: "30d" is today and the 29 days before it, so a daily chart
 * has exactly 30 whole days. Null for "all".
 */
export function chatRangeFromDay(range: string, now: Date): number | null {
  const days = RANGE_DAYS[normaliseChatRange(range)];
  return days ? bkkDay(now.getTime()) - (days - 1) : null;
}

/** One thing a customer sent. `text` is set only for text messages. */
export interface ChatMessage {
  lineUserId: string;
  /** Milliseconds since epoch. */
  at: number;
  kind: "text" | "image" | "file" | "sticker" | "other";
  text?: string;
  /** Stable key for removing the same event logged twice. */
  key: string;
}

/** How the lead of a conversation ended, as far as the system knows. */
export type ChatOutcome = "SOLD" | "LOST" | "GHOSTED" | "ACTIVE";

export const CHAT_OUTCOMES: readonly ChatOutcome[] = ["SOLD", "GHOSTED", "LOST", "ACTIVE"];

export const CHAT_OUTCOME_LABEL: Record<ChatOutcome, string> = {
  SOLD: "ปิดการขาย / จ่ายเงิน",
  GHOSTED: "ทักแล้วหาย",
  LOST: "หลุด / ไม่สนใจ / บล็อก",
  ACTIVE: "ยังคุยอยู่",
};

/** Lead statuses that count as a sale: the same two the Funnel page counts as a purchase. */
export const SOLD_STATUSES: readonly string[] = ["WON", "PAID"];

/** A customer who is not sold and not lost, and has been silent this long, went quiet. */
export const GHOST_AFTER_DAYS = 3;

/** A sale closed within this many hours of the first contact is an easy payer. */
export const EASY_PAY_HOURS = 24;

/** What the lead table knows about the person behind a conversation. */
export interface LeadFacts {
  status: string;
  value: number;
  createdAt: Date;
  /** When the lead reached WON or PAID: purchase time, or the first such status change. */
  soldAt: Date | null;
  channelGroup: string | null;
  campaign: string | null;
  keyword: string | null;
  blocked: boolean;
  /** Last message of this customer over all time (not only the chosen period). */
  lastMessageAt: Date | null;
  /** The website page this customer was added as a LINE friend from. Left out = not known. */
  page?: SourcePage;
}

export interface Conversation {
  lineUserId: string;
  messages: ChatMessage[];
  textCount: number;
  imageCount: number;
  firstAt: number;
  lastAt: number;
  lead: LeadFacts | null;
  outcome: ChatOutcome;
  /** Hours from first contact to the sale. Only for SOLD with a known sale time. */
  hoursToSold: number | null;
}

/** Largest stored webhook payload that is read. */
export const MAX_PAYLOAD_CHARS = 256_000;
/** LINE allows 5,000 characters in one text message; longer text is cut here. */
export const MAX_TEXT_CHARS = 5_000;

interface RawLineEvent {
  type?: unknown;
  timestamp?: unknown;
  webhookEventId?: unknown;
  source?: { type?: unknown; userId?: unknown };
  message?: { type?: unknown; id?: unknown; text?: unknown };
}

/**
 * The customer messages inside one stored webhook payload. Never throws: a payload that is
 * not a LINE event batch (a forward-failure note, a broken row) gives an empty list.
 * Only one-to-one chats are read; group and room events are skipped.
 */
export function extractMessages(payload: string | null | undefined, loggedAt: Date): ChatMessage[] {
  // A real LINE batch is a few KB. Anything far larger is not worth parsing on a page view.
  if (!payload || payload.length > MAX_PAYLOAD_CHARS) return [];
  let body: unknown;
  try {
    body = JSON.parse(payload);
  } catch {
    return [];
  }
  const events = (body as { events?: unknown } | null)?.events;
  if (!Array.isArray(events)) return [];

  const out: ChatMessage[] = [];
  for (const raw of events as RawLineEvent[]) {
    if (!raw || raw.type !== "message") continue;
    const lineUserId = raw.source?.userId;
    if (typeof lineUserId !== "string" || !lineUserId) continue;
    const sourceType = raw.source?.type;
    if (sourceType !== undefined && sourceType !== "user") continue;

    const messageType = raw.message?.type;
    const kind: ChatMessage["kind"] =
      messageType === "text" || messageType === "image" || messageType === "file" || messageType === "sticker"
        ? messageType
        : "other";
    const text =
      kind === "text" && typeof raw.message?.text === "string"
        ? raw.message.text.trim().slice(0, MAX_TEXT_CHARS)
        : undefined;
    if (kind === "text" && !text) continue;

    const at = typeof raw.timestamp === "number" && raw.timestamp > 0 ? raw.timestamp : loggedAt.getTime();
    const id = typeof raw.message?.id === "string" && raw.message.id ? raw.message.id : null;
    const eventId = typeof raw.webhookEventId === "string" && raw.webhookEventId ? raw.webhookEventId : null;
    const key = id ?? eventId ?? `${lineUserId}:${at}:${text ?? kind}`;
    out.push({ lineUserId, at, kind, key, ...(text ? { text } : {}) });
  }
  return out;
}

/** Decides how a conversation ended. `now` is passed in so the rule can be tested. */
export function classifyOutcome(lead: LeadFacts | null, lastMessageAtMs: number, now: Date): ChatOutcome {
  if (lead && SOLD_STATUSES.includes(lead.status)) return "SOLD";
  if (lead && (lead.status === "LOST" || lead.blocked)) return "LOST";
  const last = Math.max(lastMessageAtMs, lead?.lastMessageAt?.getTime() ?? 0);
  const silentDays = (now.getTime() - last) / 86_400_000;
  return silentDays >= GHOST_AFTER_DAYS ? "GHOSTED" : "ACTIVE";
}

/**
 * Groups messages into one conversation per customer, drops the same event seen twice, and
 * attaches the lead and the outcome. Customers who sent no text at all (only a follow, a
 * sticker or a picture) are left out: there is nothing to read.
 */
export function buildConversations(
  messages: ChatMessage[],
  leads: ReadonlyMap<string, LeadFacts>,
  now: Date,
): Conversation[] {
  const seen = new Set<string>();
  const byUser = new Map<string, ChatMessage[]>();
  for (const m of messages) {
    if (seen.has(m.key)) continue;
    seen.add(m.key);
    const list = byUser.get(m.lineUserId);
    if (list) list.push(m);
    else byUser.set(m.lineUserId, [m]);
  }

  const out: Conversation[] = [];
  for (const [lineUserId, list] of Array.from(byUser)) {
    const textCount = list.filter((m) => m.kind === "text").length;
    if (textCount === 0) continue;
    list.sort((a, b) => a.at - b.at);
    const lead = leads.get(lineUserId) ?? null;
    const firstAt = list[0].at;
    const lastAt = list[list.length - 1].at;
    const outcome = classifyOutcome(lead, lastAt, now);
    let hoursToSold: number | null = null;
    if (outcome === "SOLD" && lead?.soldAt) {
      // First contact = the earlier of the lead's creation and the first message in this period.
      const start = Math.min(lead.createdAt.getTime(), firstAt);
      hoursToSold = Math.max(0, (lead.soldAt.getTime() - start) / 3_600_000);
    }
    out.push({
      lineUserId,
      messages: list,
      textCount,
      imageCount: list.filter((m) => m.kind === "image").length,
      firstAt,
      lastAt,
      lead,
      outcome,
      hoursToSold,
    });
  }
  // Newest first, so a capped sample keeps the most recent chats.
  out.sort((a, b) => b.lastAt - a.lastAt);
  return out;
}

export interface OutcomeStat {
  outcome: ChatOutcome;
  conversations: number;
  /** Share of all conversations, 0 to 100. */
  share: number;
  /** Median number of text messages the customer sent. */
  medianTexts: number;
}

export interface ChatStats {
  conversations: number;
  textMessages: number;
  byOutcome: OutcomeStat[];
  soldRevenue: number;
  /** Median hours from first contact to the sale, over sales with a known time. */
  medianHoursToSold: number | null;
  /** Sales closed within EASY_PAY_HOURS of the first contact. */
  easyPayers: number;
  /** Sales with a known sale time (the base for easyPayers). */
  soldWithTime: number;
  /** Went quiet after one or two messages. */
  quickGhosts: number;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** The numbers shown on the page. These come from counting, not from the AI. */
export function computeStats(conversations: Conversation[]): ChatStats {
  const total = conversations.length;
  const byOutcome = CHAT_OUTCOMES.map((outcome) => {
    const rows = conversations.filter((c) => c.outcome === outcome);
    return {
      outcome,
      conversations: rows.length,
      share: total ? (rows.length / total) * 100 : 0,
      medianTexts: median(rows.map((c) => c.textCount)),
    };
  });
  const sold = conversations.filter((c) => c.outcome === "SOLD");
  const timed = sold.filter((c) => c.hoursToSold !== null).map((c) => c.hoursToSold as number);
  return {
    conversations: total,
    textMessages: conversations.reduce((sum, c) => sum + c.textCount, 0),
    byOutcome,
    soldRevenue: sold.reduce((sum, c) => sum + (c.lead?.value ?? 0), 0),
    medianHoursToSold: timed.length ? median(timed) : null,
    easyPayers: timed.filter((h) => h <= EASY_PAY_HOURS).length,
    soldWithTime: timed.length,
    quickGhosts: conversations.filter((c) => c.outcome === "GHOSTED" && c.textCount <= 2).length,
  };
}

// ---- Channels ---------------------------------------------------------------

/** Key of the chats with no tracked channel: the customer has no lead, or the lead has no channel. */
export const UNKNOWN_CHANNEL = "";
export const UNKNOWN_CHANNEL_LABEL = "ไม่ทราบช่องทาง";
const CHANNEL_KEY_MAX = 64;
/** Longest channel name written in the request to the AI. */
const CHANNEL_NAME_IN_PROMPT = 30;

/**
 * The channel a chat came from: the channel group of the customer's lead, as stored. Old data
 * can hold group names that are no longer in use, so the name is taken as it is.
 */
export function channelKeyOf(c: Conversation): string {
  return c.lead?.channelGroup?.trim().slice(0, CHANNEL_KEY_MAX) || UNKNOWN_CHANNEL;
}

/** The name of a channel as the request to the AI writes it. */
export function channelPromptName(key: string): string {
  return key === UNKNOWN_CHANNEL ? UNKNOWN_CHANNEL_LABEL : key.slice(0, CHANNEL_NAME_IN_PROMPT);
}

export interface ChannelStat {
  key: string;
  conversations: number;
  /** Share of all conversations, 0 to 100. */
  share: number;
  sold: number;
  ghosted: number;
  lost: number;
  active: number;
  /** Share of this channel's chats that ended in a sale / went quiet, 0 to 100. */
  soldRate: number;
  ghostRate: number;
  /** Median number of text messages the customer sent. */
  medianTexts: number;
  medianHoursToSold: number | null;
  revenue: number;
}

/**
 * The chats of the period split by the channel the customer came from. Counted from every
 * chat, no AI involved. Biggest channel first; the chats with no tracked channel come last.
 */
export function channelStats(conversations: Conversation[]): ChannelStat[] {
  const groups = new Map<string, Conversation[]>();
  for (const c of conversations) {
    const key = channelKeyOf(c);
    const rows = groups.get(key);
    if (rows) rows.push(c);
    else groups.set(key, [c]);
  }
  const out = Array.from(groups.entries()).map(([key, rows]) => groupFigures(key, rows, conversations.length));
  out.sort((a, b) => {
    const unknown = Number(a.key === UNKNOWN_CHANNEL) - Number(b.key === UNKNOWN_CHANNEL);
    return unknown || b.conversations - a.conversations || a.key.localeCompare(b.key);
  });
  return out;
}

/** The counted figures of one group of chats (`rows`, never empty) out of `total` chats. */
function groupFigures(key: string, rows: Conversation[], total: number): ChannelStat {
  const stats = computeStats(rows);
  const of = (outcome: ChatOutcome) => stats.byOutcome.find((o) => o.outcome === outcome)?.conversations ?? 0;
  return {
    key,
    conversations: rows.length,
    share: total ? (rows.length / total) * 100 : 0,
    sold: of("SOLD"),
    ghosted: of("GHOSTED"),
    lost: of("LOST"),
    active: of("ACTIVE"),
    soldRate: (of("SOLD") / rows.length) * 100,
    ghostRate: (of("GHOSTED") / rows.length) * 100,
    medianTexts: median(rows.map((c) => c.textCount)),
    medianHoursToSold: stats.medianHoursToSold,
    revenue: stats.soldRevenue,
  };
}

// ---- Website page -----------------------------------------------------------

/** The website page a customer was added as a friend from (see ./sourcePage.ts). */
export function pageOf(c: Conversation): SourcePage {
  return c.lead?.page ?? UNKNOWN_PAGE;
}

/** The figures of the chats of one page; `key` is the key of the page. */
export interface PageStat extends ChannelStat {
  page: SourcePage;
  /** Chats counted on the page the visit started on, because the pressed page is not known. */
  entry: number;
}

const isWebsitePage = (page: SourcePage) => page.host !== null;

/**
 * The chats of the period split by website page. Counted from every chat, no AI involved.
 * Website pages come first, most chats first; then the chats that came straight to LINE and
 * those with no known page.
 */
export function pageStats(conversations: Conversation[]): PageStat[] {
  const groups = new Map<string, { page: SourcePage; rows: Conversation[] }>();
  for (const c of conversations) {
    const page = pageOf(c);
    const group = groups.get(page.key);
    if (group) group.rows.push(c);
    else groups.set(page.key, { page, rows: [c] });
  }
  const last = (page: SourcePage) => (isWebsitePage(page) ? 0 : page.kind === "direct" ? 1 : 2);
  return Array.from(groups.values())
    .map(({ page, rows }) => ({
      ...groupFigures(page.key, rows, conversations.length),
      page,
      entry: rows.filter((c) => pageOf(c).kind === "entry").length,
    }))
    .sort((a, b) => last(a.page) - last(b.page) || b.conversations - a.conversations || a.key.localeCompare(b.key));
}

/** Longest page path written in the request to the AI. */
const PAGE_NAME_IN_PROMPT = 70;

/** The page as the request to the AI writes it: its path only, with personal data removed. */
export function pagePromptName(page: SourcePage): string {
  return maskPersonalData(page.label).slice(0, PAGE_NAME_IN_PROMPT).trim();
}

/** Fewer chats than this say too little about a page to set it against the others. */
export const MIN_CHATS_TO_COMPARE_PAGE = 5;
/** Smallest difference from the average of all chats, in percentage points, worth pointing out. */
const PAGE_RATE_GAP = 5;

export type PageHighlightKind = "chats" | "sold" | "revenue" | "fast" | "ghost";
export interface PageHighlight {
  kind: PageHighlightKind;
  stat: PageStat;
}

/**
 * What stands out among the website pages: the one with most chats, the best close rate, the
 * highest sales, the fastest sale and the most customers gone quiet. Rates and times need
 * MIN_CHATS_TO_COMPARE_PAGE chats, and a rate must be clearly off the average of all chats
 * (`stats`), so one lucky chat is never called a pattern.
 */
export function pageHighlights(pages: PageStat[], stats: ChatStats): PageHighlight[] {
  const website = pages.filter((p) => isWebsitePage(p.page));
  const enough = website.filter((p) => p.conversations >= MIN_CHATS_TO_COMPARE_PAGE);
  const average = (outcome: ChatOutcome) => stats.byOutcome.find((o) => o.outcome === outcome)?.share ?? 0;
  /** The page with the highest score; the one with more chats when two are level. */
  const best = (list: PageStat[], score: (p: PageStat) => number) =>
    list.reduce<PageStat | null>((top, p) => (top === null || score(p) > score(top) ? p : top), null);
  const out: PageHighlight[] = [];
  const add = (kind: PageHighlightKind, stat: PageStat | null) => {
    if (stat) out.push({ kind, stat });
  };
  add("chats", website[0] ?? null);
  add("sold", best(enough.filter((p) => p.soldRate >= average("SOLD") + PAGE_RATE_GAP), (p) => p.soldRate));
  // "The highest" says something only when there is another page to be higher than.
  if (website.length > 1) add("revenue", best(website.filter((p) => p.revenue > 0), (p) => p.revenue));
  const timed = enough.filter((p) => p.medianHoursToSold !== null && p.sold >= 2);
  if (timed.length > 1) add("fast", best(timed, (p) => -(p.medianHoursToSold ?? 0)));
  add("ghost", best(enough.filter((p) => p.ghostRate >= average("GHOSTED") + PAGE_RATE_GAP), (p) => p.ghostRate));
  return out;
}

// ---- Campaign and keyword ---------------------------------------------------

/** The two finer levels a channel is split into: the campaign and the keyword of the lead. */
export type SourceKind = "campaign" | "keyword";
export const SOURCE_KINDS: SourceKind[] = ["campaign", "keyword"];
export const SOURCE_KIND_LABEL: Record<SourceKind, string> = { campaign: "แคมเปญ", keyword: "คีย์เวิร์ด" };
const SOURCE_NAME_MAX = 120;
/** Longest campaign or keyword name written in the request to the AI. */
const SOURCE_NAME_IN_PROMPT = 40;

/** The campaign or the keyword a chat came from, as stored on the lead. "" = not known. */
export function sourceNameOf(c: Conversation, kind: SourceKind): string {
  const raw = kind === "campaign" ? c.lead?.campaign : c.lead?.keyword;
  return raw?.replace(/\s+/g, " ").trim().slice(0, SOURCE_NAME_MAX) ?? "";
}

/** The name of a campaign or keyword as the request to the AI writes it. */
export function sourcePromptName(name: string): string {
  return maskPersonalData(name).slice(0, SOURCE_NAME_IN_PROMPT).trim();
}

export interface SourceStat {
  /** The channel the chats came from (channelKeyOf). */
  channel: string;
  kind: SourceKind;
  name: string;
  conversations: number;
  /** Share of the chats of its channel, 0 to 100. */
  share: number;
  sold: number;
  ghosted: number;
  lost: number;
  active: number;
  soldRate: number;
  ghostRate: number;
  revenue: number;
}

/**
 * The chats of each channel split by campaign or by keyword. Counted from every chat, no AI
 * involved. A chat whose lead has no campaign (or no keyword) is in no row. Biggest first.
 */
export function sourceStats(conversations: Conversation[], kind: SourceKind): SourceStat[] {
  const perChannel = new Map<string, number>();
  const groups = new Map<string, { channel: string; name: string; rows: Conversation[] }>();
  for (const c of conversations) {
    const channel = channelKeyOf(c);
    perChannel.set(channel, (perChannel.get(channel) ?? 0) + 1);
    const name = sourceNameOf(c, kind);
    if (!name) continue;
    const id = `${channel}\n${name}`;
    const group = groups.get(id);
    if (group) group.rows.push(c);
    else groups.set(id, { channel, name, rows: [c] });
  }
  const out: SourceStat[] = Array.from(groups.values()).map(({ channel, name, rows }) => {
    const of = (outcome: ChatOutcome) => rows.filter((c) => c.outcome === outcome).length;
    return {
      channel,
      kind,
      name,
      conversations: rows.length,
      share: (rows.length / (perChannel.get(channel) ?? rows.length)) * 100,
      sold: of("SOLD"),
      ghosted: of("GHOSTED"),
      lost: of("LOST"),
      active: of("ACTIVE"),
      soldRate: (of("SOLD") / rows.length) * 100,
      ghostRate: (of("GHOSTED") / rows.length) * 100,
      revenue: rows.reduce((sum, c) => sum + (c.outcome === "SOLD" && c.lead ? c.lead.value : 0), 0),
    };
  });
  out.sort((a, b) => b.conversations - a.conversations || a.channel.localeCompare(b.channel) || a.name.localeCompare(b.name));
  return out;
}

// ---- Text sent to the AI ---------------------------------------------------

/**
 * Removes what could identify a person before any text leaves the system: e-mail addresses,
 * links (with or without http), LINE IDs, and any run of 7 or more digits (phone numbers, ID
 * and account numbers) in Arabic or Thai digits, with or without spaces, dots and dashes
 * inside. Short numbers such as prices and sizes stay.
 * Not removed: a name or an address the customer typed as plain words.
 */
export function maskPersonalData(text: string): string {
  return text
    .replace(/[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63})+/g, "[อีเมล]")
    .replace(/\bhttps?:\/\/\S+/gi, "[ลิงก์]")
    .replace(/\bwww\.\S+/gi, "[ลิงก์]")
    .replace(
      /\b[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){0,3}\.(?:com|net|org|info|biz|io|me|ly|cc|gg|to|app|shop|store|link|page|site|online|co\.th|in\.th|or\.th|ac\.th|go\.th)\b(?:\/\S*)?/gi,
      "[ลิงก์]",
    )
    .replace(/(?:line|ไลน์)\s*(?:id|ไอดี)\s*[:：=]?\s*[\w.@-]{3,40}/gi, "[ไอดี]")
    .replace(/(?:line|ไลน์)\s*[:：=]\s*[\w.@-]{3,40}/gi, "[ไอดี]")
    .replace(/(^|[^\w])@[\w.-]{3,40}/g, "$1[ไอดี]")
    .replace(/\+?[\d๐-๙](?:[\s.-]{0,3}[\d๐-๙]){6,}/g, "[เลข]");
}

/** Keeps the start and the end of a long chat: the start shows what they wanted, the end shows where it stopped. */
export function clipMiddle(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const head = Math.floor(maxChars * 0.6);
  const tail = maxChars - head;
  return `${text.slice(0, head)} … ${text.slice(text.length - tail)}`;
}

/** Most conversations of one outcome sent to the AI. Sales and silent chats matter most. */
export const SAMPLE_QUOTA: Record<ChatOutcome, number> = { SOLD: 90, GHOSTED: 90, LOST: 40, ACTIVE: 40 };
export const SAMPLE_MAX = 260;
// Thai text costs roughly one token per one or two characters, so the whole request stays
// near 100,000 characters to fit any model the app is set to use.
const CHARS_PER_CONVERSATION = 600;
const CHARS_MIN_PER_CONVERSATION = 220;
/** Room kept for the facts in front of each chat's text. */
const CHARS_FACTS = 150;
export const CHARS_TOTAL = 100_000;

/** `count` items taken at even steps over the whole list, so every part of it is represented. */
function spread<T>(items: T[], count: number): T[] {
  if (count <= 0) return [];
  if (items.length <= count) return items;
  const out: T[] = [];
  for (let i = 0; i < count; i++) out.push(items[Math.floor((i * items.length) / count)]);
  return out;
}

/**
 * Picks which conversations the AI reads. Each outcome gets its quota, taken at even steps
 * over the period (not only the newest), so a trend over time can be read from the sample;
 * room left over goes to the rest the same way. Input and result are newest first.
 */
export function sampleConversations(conversations: Conversation[]): Conversation[] {
  const picked = new Set<Conversation>();
  for (const outcome of CHAT_OUTCOMES) {
    const rows = conversations.filter((c) => c.outcome === outcome);
    for (const c of spread(rows, SAMPLE_QUOTA[outcome])) picked.add(c);
  }
  const rest = conversations.filter((c) => !picked.has(c));
  for (const c of spread(rest, SAMPLE_MAX - picked.size)) picked.add(c);
  return conversations.filter((c) => picked.has(c));
}

/** How much of one chat's text is sent, so that `count` chats fit the request together. */
export function charsPerConversation(count: number): number {
  const share = Math.floor(CHARS_TOTAL / Math.max(count, 1)) - CHARS_FACTS;
  return Math.min(CHARS_PER_CONVERSATION, Math.max(CHARS_MIN_PER_CONVERSATION, share));
}

function describeHours(hours: number): string {
  if (hours < 1) return "ไม่ถึง 1 ชม.";
  if (hours < 48) return `${Math.round(hours)} ชม.`;
  return `${Math.round(hours / 24)} วัน`;
}

/** The text one message is compared and quoted by: personal data removed, one line. */
export function messageText(text: string): string {
  return maskPersonalData(text).replace(/\s+/g, " ").trim();
}

/**
 * One line per conversation for the AI: when it started, the outcome and its numbers, then
 * the customer's messages with personal data removed. No name, no LINE user id: only a
 * running number, which the answer uses to point back at the chat.
 */
export function formatConversation(c: Conversation, index: number, maxChars: number = CHARS_PER_CONVERSATION): string {
  const facts = [`เริ่ม ${bkkDayLabel(bkkDay(c.firstAt))}`, `ผล: ${CHAT_OUTCOME_LABEL[c.outcome]}`, `ข้อความ ${c.textCount}`];
  if (c.outcome === "SOLD" && c.lead && c.lead.value > 0) facts.push(`ยอด ${Math.round(c.lead.value).toLocaleString("en-US")}`);
  if (c.hoursToSold !== null) facts.push(`ปิดใน ${describeHours(c.hoursToSold)}`);
  if (c.imageCount > 0) facts.push(`ส่งรูป ${c.imageCount}`);
  if (channelKeyOf(c) !== UNKNOWN_CHANNEL) facts.push(`ช่องทาง ${channelPromptName(channelKeyOf(c))}`);
  for (const kind of SOURCE_KINDS) {
    const name = sourcePromptName(sourceNameOf(c, kind));
    if (name) facts.push(`${SOURCE_KIND_LABEL[kind]} ${name}`);
  }
  const text = c.messages
    .filter((m) => m.kind === "text" && m.text)
    .map((m) => messageText(m.text as string))
    .join(" | ");
  return `#${index + 1} [${facts.join(" · ")}] ${clipMiddle(text, maxChars)}`;
}

// The request text, the answer and the stored report are in ./chatInsightsReport.ts.

/**
 * The last analysis of a project is kept in one lt_project_connection row of this type (the
 * same way the Overview view setting is kept), so no new table is needed. The row stays
 * NOT_CONNECTED, so the setup checklist ignores it, and project duplication does not copy it.
 */
export const CHAT_INSIGHTS_TYPE = "CHAT_INSIGHTS";

// ---- Running the analysis --------------------------------------------------

/** An error whose message was written for staff and is safe to show on the page. */
export class ChatInsightsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChatInsightsError";
  }
}

/** A started run blocks another one for this long. Longer than a run can take (5 minutes). */
export const RUN_LOCK_MS = 6 * 60_000;
/** After a finished run the next one waits this long, so repeated clicks do not each pay. */
export const RUN_COOLDOWN_MS = 60_000;

function readConfig(configJson: string | null | undefined): Record<string, unknown> {
  if (!configJson) return {};
  try {
    const raw: unknown = JSON.parse(configJson);
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Why a new run may not start now, as a message for staff. Null when it may. */
export function runBlockedReason(configJson: string | null | undefined, nowMs: number): string | null {
  const raw = readConfig(configJson);
  const running = typeof raw.running === "string" ? Date.parse(raw.running) : NaN;
  if (Number.isFinite(running) && nowMs - running < RUN_LOCK_MS) {
    return "มีการวิเคราะห์ของโปรเจกต์นี้กำลังทำงานอยู่ รอให้เสร็จก่อน (ราว 1-2 นาที) แล้วโหลดหน้านี้ใหม่";
  }
  const generated = typeof raw.generatedAt === "string" ? Date.parse(raw.generatedAt) : NaN;
  if (Number.isFinite(generated) && nowMs - generated < RUN_COOLDOWN_MS) {
    return "เพิ่งวิเคราะห์เสร็จไปเมื่อสักครู่ รอประมาณ 1 นาทีแล้วค่อยกดใหม่";
  }
  return null;
}

/** The stored row with the "a run has started" mark. The saved result, if any, stays in it. */
export function markRunning(configJson: string | null | undefined, nowIso: string): string {
  return JSON.stringify({ v: 1, ...readConfig(configJson), running: nowIso });
}

/** The stored row without the mark, for a run that failed. */
export function clearRunning(configJson: string | null | undefined): string {
  const { running: _running, ...rest } = readConfig(configJson);
  void _running;
  return JSON.stringify({ v: 1, ...rest });
}
