import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CircleDollarSign, Globe, Lightbulb, MessagesSquare, Quote, Share2, Timer, UserX, Users } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { SectionCard } from "@/components/line-tracking/ui";
import {
  ActionList,
  ActionRow,
  CATEGORICAL,
  DotPill,
  FigureRow,
  Gauge,
  OTHER_COLOR,
  ShareBar,
  Sparkline,
  TagChip,
  TargetBar,
  TintTile,
  TONE_HEX,
  TRACK,
  UnderlineTabs,
} from "@/components/ui/Widgets";
import { TopPagesTable } from "@/components/line-tracking/SourcePageTables";
import { ChatInsightsRunButton } from "@/components/line-tracking/ChatInsightsRunButton";
import {
  ChatInsightsCharts,
  type ChatTrendHeadline,
  type ChatTrendSeries,
  type ChatTrendView,
} from "@/components/line-tracking/ChatInsightsCharts";
import { fmtMoney } from "@/lib/line-tracking/format";
import { LEAD_STATUS_LABEL, type LeadStatus } from "@/lib/line-tracking/enums";
import { guardProjectPage } from "@/lib/line-tracking/pageGuard";
import { channelGroupLabel } from "@/lib/line-tracking/services/channelService";
import { getPageFunnel } from "@/lib/line-tracking/services/pageService";
import type { SourcePage } from "@/lib/line-tracking/sourcePage";
import {
  CHAT_INSIGHTS_DEFAULT_RANGE,
  CHAT_INSIGHTS_RANGES,
  CHAT_OUTCOMES,
  CHAT_OUTCOME_LABEL,
  CHAT_RANGE_LABEL,
  EASY_PAY_HOURS,
  GHOST_AFTER_DAYS,
  MIN_CHATS_TO_COMPARE_PAGE,
  SAMPLE_MAX,
  SOURCE_KINDS,
  UNKNOWN_CHANNEL,
  UNKNOWN_CHANNEL_LABEL,
  bkkDayStartMs,
  channelStats,
  normaliseChatRange,
  pageHighlights,
  pageStats,
  sourceStats,
  type ChatMessage,
  type ChatOutcome,
  type Conversation,
  type PageHighlightKind,
} from "@/lib/line-tracking/chatInsights";
import {
  GRANULARITIES,
  INSIGHT_SECTIONS,
  MIN_READ_PER_CHANNEL,
  MIN_READ_PER_PAGE,
  MIN_READ_PER_SOURCE,
  buildBuckets,
  chatPeriodLabel,
  coverageLabel,
  isChatId,
  outcomeTrend,
  resolveGranularity,
  segmentStats,
  segmentTrend,
  type InsightSection,
  type ReportEvidence,
} from "@/lib/line-tracking/chatInsightsReport";
import {
  MAX_LOG_ROWS,
  MIN_CONVERSATIONS_FOR_AI,
  acceptsUnverifiedLineEvents,
  getSavedChatInsights,
  loadChatDataForPage,
  type ChatPerson,
} from "@/lib/line-tracking/services/chatInsightsService";

export const dynamic = "force-dynamic";
// The AI analysis started from this page reads many chats; give it room to finish.
export const maxDuration = 300;

/** Chats per page of the list. */
const PAGE_SIZE = 30;
/** Newest messages shown when one chat is opened; a longer chat says how many were left out. */
const MESSAGES_SHOWN = 300;
const SEARCH_MAX = 80;
/** The report shows a few chats only; the full list is on the other tab. */
const PREVIEW_CHATS = 6;
const PREVIEW_MESSAGES = 4;
/** Rows in the small cards of the report. */
const CARD_ROWS = 4;
/** Channel cards at the bottom of the report; the share list above them names every channel. */
const CHANNEL_CARDS = 12;
/** Campaigns, and keywords, listed in one channel card; biggest first. */
const SOURCE_ROWS = 5;
/** Heading of the campaign list and of the keyword list in a channel card. */
const SOURCE_HEADING = { campaign: "แคมเปญ (Campaign)", keyword: "คีย์เวิร์ด (Keyword)" } as const;

const OUTCOME_COLOR: Record<ChatOutcome, string> = {
  SOLD: TONE_HEX.green,
  GHOSTED: TONE_HEX.amber,
  LOST: TONE_HEX.red,
  ACTIVE: TONE_HEX.blue,
};

const OUTCOME_TONE: Record<ChatOutcome, "green" | "amber" | "red" | "blue"> = {
  SOLD: "green",
  GHOSTED: "amber",
  LOST: "red",
  ACTIVE: "blue",
};

const KIND_LABEL: Record<ChatMessage["kind"], string> = {
  text: "",
  image: "[รูปภาพ]",
  file: "[ไฟล์]",
  sticker: "[สติกเกอร์]",
  other: "[ข้อความแบบอื่น]",
};

const SECTIONS: { key: InsightSection; title: string; empty: string }[] = [
  { key: "blockers", title: "ลูกค้าส่วนใหญ่ติดอะไร", empty: "ยังไม่พบจุดที่ลูกค้าติดซ้ำ ๆ ในแชทชุดนี้" },
  { key: "sells", title: "ขายอะไรได้", empty: "ยังไม่มีแชทที่ปิดการขายพอให้สรุป" },
  { key: "easySells", title: "ขายอะไรง่าย", empty: "ยังไม่มีข้อมูลพอ" },
  { key: "easyPayers", title: "ลูกค้าแบบไหนจ่ายเงินง่าย", empty: "ยังไม่มีข้อมูลพอ" },
  { key: "ghosters", title: "ลูกค้าแบบไหนทักแล้วหาย", empty: "ยังไม่มีข้อมูลพอ" },
];

function fmtHours(hours: number | null): string {
  if (hours === null) return "—";
  if (hours < 1) return "ไม่ถึง 1 ชม.";
  if (hours < 48) return `${Math.round(hours)} ชม.`;
  return `${Math.round(hours / 24)} วัน`;
}

function fmtPct(value: number | null, digits = 0): string {
  return value === null || !Number.isFinite(value) ? "—" : `${value.toFixed(digits)}%`;
}

/** The name of a channel as the page shows it. */
function channelLabel(key: string): string {
  return key === UNKNOWN_CHANNEL ? UNKNOWN_CHANNEL_LABEL : channelGroupLabel(key);
}

/** Website pages with a card of their own, and those named in the share bar. */
const PAGE_CARDS = 6;
const PAGE_BARS = 6;

const HIGHLIGHT_LABEL: Record<PageHighlightKind, string> = {
  chats: "พาคนมาทักแชทมากที่สุด",
  sold: "ปิดการขายได้ดีกว่าหน้าอื่น",
  revenue: "ยอดขายสูงสุด",
  fast: "ปิดการขายเร็วที่สุด",
  ghost: "ลูกค้าทักแล้วหายมากกว่าหน้าอื่น",
};

const DEFAULT_TIMEZONE = "Asia/Bangkok";

/** A date and time in the project's timezone; a timezone name the runtime does not know falls back to Bangkok. */
function fmtWhen(at: number | string, timeZone: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return d.toLocaleString("th-TH", { timeZone, dateStyle: "medium", timeStyle: "short" });
  } catch {
    return d.toLocaleString("th-TH", { timeZone: DEFAULT_TIMEZONE, dateStyle: "medium", timeStyle: "short" });
  }
}

/** True when the customer's name or anything they typed holds the search words. */
function matchesSearch(c: Conversation, person: ChatPerson | undefined, needle: string): boolean {
  if ((person?.name ?? "").toLowerCase().includes(needle)) return true;
  if ((person?.lineName ?? "").toLowerCase().includes(needle)) return true;
  return c.messages.some((m) => (m.text ?? "").toLowerCase().includes(needle));
}

/** Small card of the report: title, one line under it, then the content. */
function Panel({
  title,
  sub,
  action,
  children,
  className = "",
}: {
  title: string;
  sub?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex min-w-0 flex-col card p-5 ${className}`}>
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-brand-navy">{title}</h2>
          {sub && <p className="mt-0.5 break-words text-xs text-gray-500">{sub}</p>}
        </div>
        {action}
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/**
 * Customer messages the AI pointed at, each with where it came from: who, when, how the chat
 * ended, and a link to the chat. The quotes were checked against the real messages before
 * they were stored. Plain text only.
 */
/**
 * Share of each behaviour segment. The names are written by the AI and are long, so each
 * one gets a full row with its numbers on the line below; in the narrow cards of this row
 * a single-line legend left the name a column about 50px wide.
 */
function SegmentShare({ items }: { items: { name: string; value: number; valueLabel: string; color: string }[] }) {
  const total = items.reduce((sum, it) => sum + Math.max(it.value, 0), 0);
  if (total <= 0) return <div className="text-sm text-gray-500">ยังไม่มีกลุ่มพฤติกรรมในรายงานนี้</div>;
  const share = (value: number) => (Math.max(value, 0) / total) * 100;
  return (
    <div>
      <div className="flex h-3 gap-0.5 overflow-hidden rounded-full">
        {items.map((it, i) =>
          it.value > 0 ? (
            <div
              key={i}
              title={`${it.name}: ${share(it.value).toFixed(1)}%`}
              style={{ width: `${share(it.value)}%`, background: it.color }}
            />
          ) : null,
        )}
      </div>
      <ul className="mt-3 divide-y divide-gray-100">
        {items.map((it, i) => (
          <li key={i} className="flex gap-2 py-2 text-sm">
            <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: it.color }} />
            <div className="min-w-0 flex-1">
              <div className="line-clamp-2 break-words leading-snug text-gray-700" title={it.name}>
                {it.name}
              </div>
              <div className="mt-0.5 text-xs tabular-nums text-gray-500">
                {share(it.value).toFixed(1)}% · <span className="font-medium text-gray-900">{it.valueLabel}</span> แชท
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function EvidenceList({
  items,
  people,
  timeZone,
  chatHref,
}: {
  items: ReportEvidence[];
  people: Map<string, ChatPerson>;
  timeZone: string;
  chatHref: (id: string) => string;
}) {
  if (items.length === 0) return null;
  return (
    <div className="mt-3">
      <div className="text-xs font-semibold text-gray-500">หลักฐานจากแชท</div>
      <ul className="mt-1.5 space-y-2">
        {items.map((e, i) => (
          <li key={i} className="rounded-xl bg-gray-50 px-3 py-2">
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-gray-800">“{e.quote}”</p>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500">
              <span className="break-words">— {people.get(e.id)?.name ?? "ลูกค้า"}</span>
              <span>{fmtWhen(e.at, timeZone)}</span>
              <DotPill tone={OUTCOME_TONE[e.outcome]}>{CHAT_OUTCOME_LABEL[e.outcome]}</DotPill>
              <Link href={chatHref(e.id)} className="font-medium text-brand-blue hover:underline">
                เปิดแชท
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One customer's chat: a summary line that opens to what they typed. Plain text only. */
function ChatRow({
  conversation: c,
  person,
  currency,
  timeZone,
  leadsHref,
  open = false,
}: {
  conversation: Conversation;
  person: ChatPerson | undefined;
  currency: string;
  timeZone: string;
  leadsHref: string;
  open?: boolean;
}) {
  const shown = c.messages.slice(-MESSAGES_SHOWN);
  const hidden = c.messages.length - shown.length;
  const lastText = [...c.messages].reverse().find((m) => m.kind === "text" && m.text)?.text ?? "";
  const status = person?.leadStatus ?? null;
  return (
    <details open={open} className="group border-b border-gray-100 last:border-b-0">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 hover:bg-gray-50">
        <div className="min-w-0 flex-1 basis-56">
          <div className="break-words text-sm font-medium text-brand-navy">{person?.name ?? "(ไม่มีชื่อ)"}</div>
          <div className="truncate text-xs text-gray-500">{lastText}</div>
        </div>
        <DotPill tone={OUTCOME_TONE[c.outcome]}>{CHAT_OUTCOME_LABEL[c.outcome]}</DotPill>
        <span className="w-28 shrink-0 text-xs text-gray-600">
          {status ? (LEAD_STATUS_LABEL[status as LeadStatus] ?? status) : "ไม่มี lead"}
        </span>
        <span className="w-24 shrink-0 text-xs tabular-nums text-gray-600">
          {c.textCount.toLocaleString()} ข้อความ
          {c.imageCount > 0 ? ` · ${c.imageCount.toLocaleString()} รูป` : ""}
        </span>
        <span className="w-36 shrink-0 text-xs text-gray-500">{fmtWhen(c.lastAt, timeZone)}</span>
        <span className="shrink-0 text-xs text-brand-blue group-open:hidden">เปิดอ่าน</span>
        <span className="hidden shrink-0 text-xs text-brand-blue group-open:inline">ปิด</span>
      </summary>
      <div className="space-y-3 bg-gray-50 px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
          {person?.lineName && person.lineName !== person.name && <span>LINE: {person.lineName}</span>}
          {c.lead?.channelGroup && <span>ช่องทาง: {c.lead.channelGroup}</span>}
          {c.lead?.campaign && <span className="break-all">แคมเปญ: {c.lead.campaign}</span>}
          {c.outcome === "SOLD" && c.lead && c.lead.value > 0 && <span>ยอด: {fmtMoney(c.lead.value, currency)}</span>}
          {c.hoursToSold !== null && <span>ปิดการขายใน {fmtHours(c.hoursToSold)}</span>}
          {c.lead && (
            <Link href={leadsHref} className="text-brand-blue hover:underline">
              ดูใน Leads CRM
            </Link>
          )}
        </div>
        {hidden > 0 && (
          <p className="text-xs text-gray-500">
            แสดง {MESSAGES_SHOWN.toLocaleString()} ข้อความล่าสุด (ก่อนหน้านี้อีก {hidden.toLocaleString()} ข้อความ)
          </p>
        )}
        <ol className="space-y-1.5">
          {shown.map((m) => (
            <li key={m.key} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              <span className="w-36 shrink-0 text-xs tabular-nums text-gray-400">{fmtWhen(m.at, timeZone)}</span>
              {m.kind === "text" ? (
                <span className="min-w-0 flex-1 whitespace-pre-wrap break-words rounded-lg bg-white px-3 py-1.5 text-sm text-gray-800">
                  {m.text}
                </span>
              ) : (
                <span className="text-xs text-gray-500">{KIND_LABEL[m.kind]}</span>
              )}
            </li>
          ))}
        </ol>
      </div>
    </details>
  );
}

/**
 * Customer chats of a LINE project, as an insight report: counted trends by day, week or
 * month, behaviour groups and recommendations from the AI with the customer messages they
 * rest on, and the list of what each customer typed.
 * STAFF ONLY. The guard below runs before any read; an account with role CLIENT has no
 * LINE Tracking session at all, so it is sent away there.
 */
export default async function ChatInsightsPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ range?: string; view?: string; outcome?: string; q?: string; page?: string; chat?: string }>;
}) {
  const { projectId } = await params;
  await guardProjectPage(projectId, { clientAllowed: false });
  const sp = await searchParams;
  const range =
    typeof sp.range === "string" && CHAT_INSIGHTS_RANGES.includes(sp.range) ? sp.range : CHAT_INSIGHTS_DEFAULT_RANGE;
  const view = sp.view === "chats" ? "chats" : "report";
  const outcomeFilter = CHAT_OUTCOMES.find((o) => o === sp.outcome) ?? null;
  const q = (typeof sp.q === "string" ? sp.q : "").trim().slice(0, SEARCH_MAX);
  const pageAsked = typeof sp.page === "string" ? Number.parseInt(sp.page, 10) || 1 : 1;
  // One chat opened from a quote in the report. Anything that is not shaped like a LINE user id is ignored.
  const chatId = isChatId(sp.chat) ? sp.chat : null;

  // The page's reads are keyed by the project id of the url, so they start together with the project lookup.
  // A missing project still answers 404 first: the other reads are awaited only after that check.
  const pageData = Promise.all([
    loadChatDataForPage(projectId, range),
    getSavedChatInsights(projectId),
    acceptsUnverifiedLineEvents(projectId),
  ]);
  pageData.catch(() => {});
  const project = await prisma.ltProject.findUnique({
    where: { id: projectId },
    select: { name: true, currency: true, timezone: true },
  });
  if (!project) notFound();
  const timeZone = project.timezone || DEFAULT_TIMEZONE;

  const projectBase = `/line-tracking/projects/${projectId}`;
  const base = `${projectBase}/chat-insights`;
  /** Link to this page keeping the current choices, with some of them changed. An opened chat is kept only when asked. */
  const href = (change: {
    range?: string;
    view?: string;
    outcome?: string | null;
    q?: string | null;
    page?: number;
    chat?: string | null;
  }) => {
    const next = {
      range: change.range ?? range,
      view: change.view ?? view,
      outcome: change.outcome === undefined ? outcomeFilter : change.outcome,
      q: change.q === undefined ? q : change.q,
      page: change.page ?? 1,
      chat: change.chat ?? null,
    };
    const qs = new URLSearchParams({ range: next.range });
    if (next.view !== "report") qs.set("view", next.view);
    if (next.chat) {
      qs.set("chat", next.chat);
    } else {
      if (next.outcome) qs.set("outcome", next.outcome);
      if (next.q) qs.set("q", next.q);
      if (next.page > 1) qs.set("page", String(next.page));
    }
    return `${base}?${qs.toString()}`;
  };

  const header = (
    <div className="min-w-0">
      <div className="text-xs font-semibold uppercase tracking-wider text-gray-500">LINE Tracking · เฉพาะทีมงาน</div>
      <h1 className="mt-1 break-words text-2xl font-bold text-brand-navy sm:text-3xl">แชทลูกค้า · {project.name}</h1>
      <p className="mt-1 break-words text-sm text-gray-500">
        รายงาน Insight จากข้อความที่ลูกค้าพิมพ์เข้ามาใน LINE เทียบกับผลของ Lead: แนวโน้ม กลุ่มพฤติกรรม หลักฐานจากแชท ช่องทางและหน้าเว็บที่พาลูกค้าเข้ามา และคำแนะนำในการตอบ
      </p>
    </div>
  );

  const [{ conversations, people, stats, capped, fromDay, toDay }, saved, unverifiedAccepted] = await pageData;
  const outcome = Object.fromEntries(stats.byOutcome.map((o) => [o.outcome, o])) as Record<
    ChatOutcome,
    (typeof stats.byOutcome)[number]
  >;
  const enough = conversations.length >= MIN_CONVERSATIONS_FOR_AI;
  const periodLabel = chatPeriodLabel(range, fromDay, toDay);

  const chip = (active: boolean) =>
    `rounded-lg px-3 py-2 text-xs font-medium transition-colors sm:py-1.5 ${
      active ? "bg-white text-brand-navy shadow-sm" : "text-gray-500 hover:text-gray-700"
    }`;
  const pagerButton = "rounded-lg border border-gray-200 bg-white px-3 py-1.5 font-medium text-gray-700 hover:bg-gray-50";

  const top = (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        {header}
        <ChatInsightsRunButton projectId={projectId} range={range} hasResult={saved !== null} disabled={!enough} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-gray-100 p-1">
          {CHAT_INSIGHTS_RANGES.map((r) => (
            <Link key={r} href={href({ range: r, chat: chatId })} className={chip(range === r)}>
              {CHAT_RANGE_LABEL[r] ?? r}
            </Link>
          ))}
        </div>
        <span className="text-xs text-gray-500">นับจากวันที่ลูกค้าส่งข้อความ · {periodLabel}</span>
      </div>

      <UnderlineTabs
        active={view}
        tabs={[
          { key: "report", label: "รายงาน Insight", href: href({ view: "report" }) },
          { key: "chats", label: "แชททั้งหมด", count: stats.conversations, href: href({ view: "chats" }) },
        ]}
      />

      {capped && (
        <div className="card p-4 text-sm text-gray-600">
          ช่วงเวลานี้มีรายการแชทมากกว่า {MAX_LOG_ROWS.toLocaleString()} รายการ หน้านี้อ่านเฉพาะ{" "}
          {MAX_LOG_ROWS.toLocaleString()} รายการล่าสุด ตัวเลขและรายการแชทด้านล่างจึงไม่ครบทั้งช่วง ลองเลือกช่วงเวลาที่สั้นลง
        </div>
      )}
    </>
  );

  const limits = (
    <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-relaxed text-amber-900">
      <div className="font-semibold">ข้อจำกัดของข้อมูล</div>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        <li>มีเฉพาะข้อความฝั่งลูกค้า LINE ไม่ส่งข้อความที่แอดมินตอบมาให้ระบบ จึงไม่เห็นว่าแอดมินตอบอะไร</li>
        <li>อ่านได้เฉพาะข้อความตัวอักษร รูป สติกเกอร์ และไฟล์นับจำนวนได้แต่ไม่ได้อ่านเนื้อหา</li>
        <li>ผลของแต่ละแชทมาจากสถานะ Lead ในระบบ ถ้าทีมไม่อัปเดตสถานะ ผลตรงนี้จะคลาดเคลื่อนตาม</li>
        <li>
          ตัวเลขในการ์ดและกราฟนับจากทุกแชท ส่วนกลุ่มพฤติกรรมและข้อค้นพบมาจาก AI ถ้าแชทมีมากกว่า {SAMPLE_MAX} แชท AI
          จะอ่านเพียงบางส่วน ตัวเลขที่มีคำว่า “ประมาณ” หรือเครื่องหมาย ~ จึงเป็นค่าประมาณ
        </li>
        <li>
          ช่องทางของแต่ละแชทมาจากช่องทางของ Lead ที่ระบบจับได้ตอนลูกค้าเข้ามา แชทที่ไม่มี Lead หรือ Lead ไม่มีข้อมูลช่องทางจะอยู่ใน “{UNKNOWN_CHANNEL_LABEL}”
        </li>
        <li>
          แคมเปญและคีย์เวิร์ดมาจากลิงก์ที่ลูกค้ากดเข้ามา (utm_campaign และ utm_term หรือ keyword) ถ้าลิงก์โฆษณาส่งรหัสแคมเปญมา
          ชื่อแคมเปญตรงนี้จะเป็นรหัสตัวเลขของแพลตฟอร์มโฆษณา แชทที่ Lead ไม่มีข้อมูลสองอย่างนี้จะไม่อยู่ในรายการ และ AI
          อธิบายเฉพาะแคมเปญหรือคีย์เวิร์ดที่อ่านแชทได้ตั้งแต่ {MIN_READ_PER_SOURCE} แชทขึ้นไป
        </li>
        <li>
          หน้าเว็บของแต่ละแชทคือหน้าที่ลูกค้ากดปุ่ม LINE ก่อนเพิ่มเพื่อน ถ้าระบบไม่มีข้อมูลหน้าที่กด (เช่น ลูกค้าที่เข้ามาก่อนระบบเริ่มเก็บข้อมูลนี้)
          จะนับตามหน้าแรกที่เข้าเว็บแทน แชทที่จับคู่กับการเข้าเว็บไม่ได้จะอยู่ใน “ไม่ทราบหน้า” ส่วนจำนวนคนเพิ่มเพื่อนกับจำนวนแชทไม่เท่ากัน
          เพราะบางคนเพิ่มเพื่อนแล้วไม่พิมพ์ข้อความ และบางคนเพิ่มเพื่อนไว้ก่อนช่วงเวลานี้
        </li>
        {unverifiedAccepted && (
          <li>
            โปรเจกต์นี้ยังรับ event จาก LINE ที่ยืนยันลายเซ็นไม่ได้ คนนอกที่รู้ที่อยู่ webhook จึงส่งข้อความปลอมเข้ามาปนในรายการแชทและในผลวิเคราะห์ได้
            ถ้าเห็นข้อความแปลก ๆ ให้ระวัง จะปิดช่องนี้ได้โดยเปิด &quot;ปฏิเสธ event ที่ยืนยันไม่ได้&quot; ที่หน้า Setup ของ LINE OA
            (ก่อนเปิดให้เช็ค log ว่าไม่มี &quot;ยืนยันลายเซ็นไม่ได้&quot; ไม่อย่างนั้น event จริงจะถูกปฏิเสธไปด้วย)
          </li>
        )}
        <li>รายการแชทอัปเดตทุกประมาณ 1 นาที ข้อความหรือสถานะ Lead ที่เพิ่งเปลี่ยนอาจยังไม่ขึ้นทันที</li>
        <li>หน้านี้เปิดได้เฉพาะทีมงานที่ login เข้าระบบ บัญชีลูกค้าเปิด LINE Tracking ไม่ได้</li>
      </ul>
    </div>
  );

  // ---- Tab: every chat --------------------------------------------------------
  if (view === "chats") {
    // Outcome filter and search are applied here, on what was already read.
    const needle = q.toLowerCase();
    const listed = chatId
      ? conversations.filter((c) => c.lineUserId === chatId)
      : conversations.filter(
          (c) =>
            (!outcomeFilter || c.outcome === outcomeFilter) &&
            (!needle || matchesSearch(c, people.get(c.lineUserId), needle)),
        );
    const pages = Math.max(1, Math.ceil(listed.length / PAGE_SIZE));
    const page = Math.min(pages, Math.max(1, pageAsked));
    const pageRows = listed.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

    return (
      <div className="min-w-0 space-y-6">
        {top}

        {chatId ? (
          <div className="flex flex-wrap items-center gap-3 card p-4 text-sm text-gray-600">
            <span>กำลังแสดงแชทเดียวที่เปิดมาจากรายงาน</span>
            <Link href={href({ view: "chats", outcome: null, q: null })} className="font-medium text-brand-blue hover:underline">
              ดูแชททั้งหมด
            </Link>
            <Link href={href({ view: "report" })} className="font-medium text-brand-blue hover:underline">
              กลับไปที่รายงาน
            </Link>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <form action={base} method="get" className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <input type="hidden" name="range" value={range} />
              <input type="hidden" name="view" value="chats" />
              {outcomeFilter && <input type="hidden" name="outcome" value={outcomeFilter} />}
              <input
                type="search"
                name="q"
                defaultValue={q}
                maxLength={SEARCH_MAX}
                placeholder="ค้นหาชื่อลูกค้า หรือคำที่ลูกค้าพิมพ์ เช่น ราคา"
                className="w-full min-w-0 max-w-sm rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm focus:border-brand-blue focus:outline-none"
              />
              <button type="submit" className="rounded-xl bg-brand-blue px-4 py-2 text-sm font-semibold text-white hover:bg-brand-deep">
                ค้นหา
              </button>
              {(q || outcomeFilter) && (
                <Link
                  href={href({ q: null, outcome: null })}
                  className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
                >
                  ล้างตัวกรอง
                </Link>
              )}
            </form>
            <div className="flex flex-wrap items-center gap-1 rounded-xl bg-gray-100 p-1">
              <Link href={href({ outcome: null })} className={chip(outcomeFilter === null)}>
                ทั้งหมด
              </Link>
              {CHAT_OUTCOMES.map((o) => (
                <Link key={o} href={href({ outcome: o })} className={chip(outcomeFilter === o)}>
                  {CHAT_OUTCOME_LABEL[o]} ({outcome[o].conversations.toLocaleString()})
                </Link>
              ))}
            </div>
          </div>
        )}

        <div className="overflow-hidden card">
          {pageRows.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-gray-500">
              {chatId ? (
                <>
                  ไม่พบแชทนี้ในช่วงเวลาที่เลือก{" "}
                  {range !== "all" && (
                    <Link href={href({ range: "all", view: "chats", chat: chatId })} className="font-medium text-brand-blue hover:underline">
                      ลองค้นในทุกช่วงเวลา
                    </Link>
                  )}
                </>
              ) : conversations.length === 0 ? (
                "ยังไม่มีแชทที่มีข้อความในช่วงเวลานี้ ลองเลือกช่วงเวลาที่ยาวขึ้น"
              ) : (
                "ไม่เจอแชทที่ตรงกับตัวกรอง"
              )}
            </p>
          ) : (
            pageRows.map((c) => (
              <ChatRow
                key={c.lineUserId}
                conversation={c}
                person={people.get(c.lineUserId)}
                currency={project.currency}
                timeZone={timeZone}
                leadsHref={`${projectBase}/leads?range=all&q=${encodeURIComponent(c.lineUserId)}`}
                open={chatId !== null}
              />
            ))
          )}
        </div>

        {!chatId && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
            <span>
              {listed.length.toLocaleString()} แชท · หน้า {page.toLocaleString()} จาก {pages.toLocaleString()}
            </span>
            <div className="flex items-center gap-2">
              {page > 1 && (
                <Link href={href({ page: page - 1 })} className={pagerButton}>
                  ก่อนหน้า
                </Link>
              )}
              {page < pages && (
                <Link href={href({ page: page + 1 })} className={pagerButton}>
                  ถัดไป
                </Link>
              )}
            </div>
          </div>
        )}

        {limits}
      </div>
    );
  }

  // ---- Tab: the insight report ------------------------------------------------

  // Counted trend, once per time step that fits the period. The page hands all of them to the chart.
  const spanDays = toDay - fromDay + 1;
  const reportSpanDays = saved ? saved.toDay - saved.fromDay + 1 : 0;
  const defaultGranularity = resolveGranularity(null, spanDays).granularity;
  const series: ChatTrendSeries[] = GRANULARITIES.filter((g) => !resolveGranularity(g, spanDays).coarsened).map((g) => {
    const trend = saved && !resolveGranularity(g, reportSpanDays).coarsened ? segmentTrend(saved, g) : null;
    return {
      granularity: g,
      points: outcomeTrend(conversations, buildBuckets(fromDay, toDay, g), g),
      // The "other" column is left out of the lines: it is not a behaviour group.
      segments: trend && saved ? trend.rows.map((r) => ({ ...r, values: r.values.slice(0, saved.segments.length) })) : null,
    };
  });
  const sparkPoints = series.find((s) => s.granularity === defaultGranularity)?.points ?? [];

  // Estimates from the saved AI report.
  const segStats = saved ? segmentStats(saved) : [];
  const allRead = saved ? saved.analysed >= saved.conversations : false;
  const approx = allRead ? "" : "~";
  const topSegment = segStats.filter((s) => s.index >= 0).sort((a, b) => b.share - a.share)[0] ?? null;
  const blockers = saved ? [...saved.findings.blockers].sort((a, b) => b.est - a.est).slice(0, CARD_ROWS) : [];
  const blockerMax = Math.max(1, ...blockers.map((b) => b.est));
  const reportRange = saved ? normaliseChatRange(saved.range) : range;
  /** Opens one chat of the report, in the period the report was made for. */
  const chatHref = (id: string) => href({ range: reportRange, view: "chats", chat: id });

  // A few quotes for the small card: the first of every group and finding, then the second, one per chat.
  const evidenceSources: ReportEvidence[][] = saved
    ? [...saved.segments.map((s) => s.evidence), ...INSIGHT_SECTIONS.flatMap((k) => saved.findings[k].map((f) => f.evidence))]
    : [];
  const cardEvidence: ReportEvidence[] = [];
  const quotedChats = new Set<string>();
  for (let depth = 0; depth < 3 && cardEvidence.length < CARD_ROWS; depth++) {
    for (const source of evidenceSources) {
      const e = source[depth];
      if (!e || quotedChats.has(e.id) || cardEvidence.length >= CARD_ROWS) continue;
      quotedChats.add(e.id);
      cardEvidence.push(e);
    }
  }

  const recent = [...conversations].sort((a, b) => b.lastAt - a.lastAt);

  // Where the chats came from. Counted from every chat of the selected period; the text about
  // how each channel's customers behave comes from the saved AI report.
  const channels = channelStats(conversations);
  const topChannel = channels.find((ch) => ch.key !== UNKNOWN_CHANNEL) ?? null;
  const unknownChannel = channels.find((ch) => ch.key === UNKNOWN_CHANNEL) ?? null;
  const channelColor = (key: string, i: number) => (key === UNKNOWN_CHANNEL ? OTHER_COLOR : (CATEGORICAL[i] ?? OTHER_COLOR));
  const hasChannelReport = saved !== null && saved.channels.length > 0;
  // One level down: the campaigns and keywords of each channel, counted the same way.
  const sources = SOURCE_KINDS.flatMap((kind) => sourceStats(conversations, kind));

  // Which website page the customers came from: friends added in the period (leads), and how
  // the chats of the period went. Two different counts; the page names each one.
  const pages = pageStats(conversations);
  const friendRows = await getPageFunnel(
    projectId,
    { from: new Date(bkkDayStartMs(fromDay)), to: new Date(bkkDayStartMs(toDay + 1) - 1) },
    { withClicks: false },
  );
  const friendTotal = friendRows.reduce((sum, r) => sum + r.leads, 0);
  const topFriendPage = friendRows.find((r) => r.page.host !== null && r.leads > 0) ?? null;
  const websitePages = pages.filter((p) => p.page.host !== null);
  const websiteHosts = new Set([...websitePages, ...friendRows].flatMap((r) => (r.page.host ? [r.page.host] : [])));
  /** The path alone is enough while every page is on one website. */
  const pageName = (p: SourcePage) => (p.host && websiteHosts.size > 1 ? `${p.host} · ${p.label}` : p.label);
  const highlights = pageHighlights(pages, stats);
  const hasPageReport = saved !== null && saved.pages.length > 0;
  // A page the AI described always gets its card, also when others have more chats.
  const cardPages = websitePages.filter((p, i) => i < PAGE_CARDS || (saved?.pages.some((told) => told.key === p.key) ?? false));
  const otherPages = websitePages.slice(PAGE_BARS);
  const pageShareItems = [
    ...websitePages.slice(0, PAGE_BARS).map((p, i) => ({ label: pageName(p.page), value: p.conversations, color: CATEGORICAL[i] ?? OTHER_COLOR })),
    ...(otherPages.length > 0
      ? [
          {
            label: `หน้าอื่น ๆ (${otherPages.length.toLocaleString()} หน้า)`,
            value: otherPages.reduce((sum, p) => sum + p.conversations, 0),
            color: OTHER_COLOR,
          },
        ]
      : []),
    ...pages.filter((p) => p.page.host === null).map((p) => ({ label: p.page.label, value: p.conversations, color: OTHER_COLOR })),
  ].map((it) => ({ ...it, valueLabel: `${it.value.toLocaleString()} แชท` }));

  const easyShare = stats.soldWithTime > 0 ? (stats.easyPayers / stats.soldWithTime) * 100 : null;

  const headlines: Record<ChatTrendView, ChatTrendHeadline> = {
    customers: {
      value: stats.conversations.toLocaleString(),
      caption: `ลูกค้าที่ส่งข้อความ · ${stats.textMessages.toLocaleString()} ข้อความ`,
    },
    outcomes: {
      value: `${outcome.SOLD.conversations.toLocaleString()} / ${stats.conversations.toLocaleString()}`,
      caption: "แชทที่ปิดการขาย จากแชททั้งหมดของช่วงนี้",
    },
    rates: {
      value: fmtPct(stats.conversations ? outcome.SOLD.share : null, 1),
      caption: `อัตราปิดการขายทั้งช่วง · ทักแล้วหาย ${fmtPct(stats.conversations ? outcome.GHOSTED.share : null, 1)}`,
    },
    segments: topSegment
      ? { value: `${approx}${topSegment.share.toFixed(0)}%`, caption: `กลุ่มใหญ่ที่สุด: ${topSegment.name}` }
      : { value: "—", caption: "ยังไม่มีรายงานจาก AI" },
  };

  const tileLabel = (icon: ReactNode, text: string) => (
    <span className="inline-flex items-center gap-1.5">
      {icon}
      {text}
    </span>
  );

  return (
    <div className="min-w-0 space-y-6">
      {top}

      {/* Row 1: four figures, each with a small visual. All counted, none from the AI. */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <TintTile
          tint="blue"
          label={tileLabel(<Users className="h-4 w-4" aria-hidden="true" />, "ลูกค้าที่ทักแชท")}
          value={stats.conversations.toLocaleString()}
          sub={`${stats.textMessages.toLocaleString()} ข้อความ · ${CHAT_RANGE_LABEL[range] ?? range}`}
        >
          <Sparkline values={sparkPoints.map((p) => p.total)} />
        </TintTile>
        <TintTile
          tint="mint"
          label={tileLabel(<CircleDollarSign className="h-4 w-4" aria-hidden="true" />, "ยอดขายจากแชท")}
          value={fmtMoney(stats.soldRevenue, project.currency)}
          sub={`ปิดการขาย ${outcome.SOLD.conversations.toLocaleString()} แชท (${fmtPct(stats.conversations ? outcome.SOLD.share : null)})`}
        >
          <Sparkline values={sparkPoints.map((p) => p.SOLD)} color={TONE_HEX.green} />
        </TintTile>
        <TintTile
          tint="amber"
          label={tileLabel(<UserX className="h-4 w-4" aria-hidden="true" />, "ทักแล้วหาย")}
          value={fmtPct(stats.conversations ? outcome.GHOSTED.share : null)}
          sub={`${outcome.GHOSTED.conversations.toLocaleString()} แชท · หายหลังพิมพ์ 1-2 ข้อความ ${stats.quickGhosts.toLocaleString()} แชท`}
        >
          <TargetBar value={outcome.GHOSTED.share} max={100} tone="amber" size="sm" title="สัดส่วนแชทที่ทักแล้วหาย" />
        </TintTile>
        <TintTile
          tint="neutral"
          label={tileLabel(<Timer className="h-4 w-4" aria-hidden="true" />, `จ่ายภายใน ${EASY_PAY_HOURS} ชม.`)}
          value={stats.soldWithTime ? `${stats.easyPayers.toLocaleString()} จาก ${stats.soldWithTime.toLocaleString()}` : "—"}
          sub={`เวลาปิดการขาย (ค่ากลาง) ${fmtHours(stats.medianHoursToSold)}`}
        >
          <DotPill tone={easyShare === null ? "gray" : "blue"}>
            {easyShare === null ? "ยังไม่มียอดขายที่รู้เวลา" : `${easyShare.toFixed(0)}% ของยอดขายที่รู้เวลา`}
          </DotPill>
        </TintTile>
      </div>

      {/* Row 2: the trend chart, and what the Marketing Agent says to do. */}
      <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2">
          <ChatInsightsCharts
            series={series}
            defaultGranularity={defaultGranularity}
            headlines={headlines}
            segmentNames={saved ? saved.segments.map((s) => s.name) : []}
            periodLabel={periodLabel}
            reportPeriodLabel={saved ? saved.periodLabel : null}
            coverage={saved ? coverageLabel(saved) : null}
          />
        </div>
        <Panel
          title="คำแนะนำจาก Marketing Agent"
          sub={saved ? "เรียงตามผลที่คาดว่าจะได้ กดเพื่ออ่านวิธีทำ" : "ยังไม่มีรายงานจาก AI"}
          className="h-full"
        >
          {saved && saved.actions.length > 0 ? (
            <>
              <ActionList>
                {saved.actions.slice(0, CARD_ROWS).map((a, i) => (
                  <ActionRow
                    key={i}
                    icon={<Lightbulb className="h-5 w-5" aria-hidden="true" />}
                    tone="blue"
                    title={a.title}
                    sub={<span className="line-clamp-2 break-words">{a.why || a.how}</span>}
                    href={`#action-${i}`}
                  />
                ))}
              </ActionList>
              <a href="#actions" className="mt-3 inline-block text-xs font-medium text-brand-blue hover:underline">
                ดูคำแนะนำทั้งหมด ({saved.actions.length.toLocaleString()})
              </a>
            </>
          ) : (
            <p className="text-sm leading-relaxed text-gray-600">
              {saved
                ? "รายงานล่าสุดยังไม่มีคำแนะนำ ลองกด “วิเคราะห์ใหม่ด้วย AI” ด้านบน"
                : "กด “วิเคราะห์ด้วย AI” ด้านบน ระบบจะอ่านแชทของช่วงเวลาที่เลือก แล้วแบ่งกลุ่มพฤติกรรมลูกค้า สรุปจุดที่ลูกค้าติด และบอกว่าควรปรับการตอบแชทอย่างไร พร้อมข้อความจริงของลูกค้าเป็นหลักฐาน"}
            </p>
          )}
        </Panel>
      </div>

      {/* Row 3: four small cards. */}
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-4">
        {saved && segStats.length > 0 ? (
          <Panel title="กลุ่มพฤติกรรมลูกค้า" sub={coverageLabel(saved)}>
            <SegmentShare
              items={segStats.map((s) => ({
                name: s.name,
                value: s.est,
                valueLabel: `${approx}${s.est.toLocaleString()}`,
                color: s.index === -1 ? OTHER_COLOR : CATEGORICAL[s.index],
              }))}
            />
          </Panel>
        ) : (
          <Panel title="แชทจบแบบไหน" sub="นับจากทุกแชทของช่วงนี้">
            <ShareBar
              emptyText="ยังไม่มีแชทที่มีข้อความในช่วงเวลานี้"
              items={stats.byOutcome.map((o) => ({
                label: CHAT_OUTCOME_LABEL[o.outcome],
                value: o.conversations,
                color: OUTCOME_COLOR[o.outcome],
              }))}
            />
          </Panel>
        )}

        {blockers.length > 0 ? (
          <Panel title="ลูกค้าติดอะไรมากที่สุด" sub={allRead ? "จำนวนแชทที่พบ" : "จำนวนแชทโดยประมาณ"}>
            <ul className="space-y-3">
              {blockers.map((b, i) => (
                <li key={i}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="line-clamp-2 min-w-0 flex-1 break-words text-sm text-gray-700">{b.title}</span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-brand-navy">
                      {approx}
                      {b.est.toLocaleString()}
                    </span>
                  </div>
                  <div className="mt-1 h-2 rounded-full" style={{ background: TRACK }}>
                    <div
                      className="h-2 rounded-full"
                      style={{ width: `${Math.max((b.est / blockerMax) * 100, 3)}%`, background: TONE_HEX.blue, opacity: i === 0 ? 1 : 0.4 }}
                    />
                  </div>
                </li>
              ))}
            </ul>
            {blockers[0].tip && (
              <p className="mt-3 break-words rounded-lg bg-blue-50 px-3 py-2 text-xs leading-relaxed text-blue-900">
                <span className="font-semibold">ควรตอบ: </span>
                {blockers[0].tip}
              </p>
            )}
          </Panel>
        ) : (
          <Panel title="ลูกค้าพิมพ์กี่ข้อความ" sub="ค่ากลางต่อแชท นับจากทุกแชท">
            <ul className="divide-y divide-gray-100">
              {stats.byOutcome.map((o) => (
                <li key={o.outcome} className="flex items-center gap-2 py-2 text-sm">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: OUTCOME_COLOR[o.outcome] }} />
                  <span className="min-w-0 flex-1 break-words text-gray-700">{CHAT_OUTCOME_LABEL[o.outcome]}</span>
                  <span className="shrink-0 font-medium tabular-nums text-brand-navy">
                    {o.conversations ? `${o.medianTexts.toLocaleString()} ข้อความ` : "—"}
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
        )}

        {cardEvidence.length > 0 ? (
          <Panel title="หลักฐานจากแชท" sub="ข้อความจริงของลูกค้าที่รายงานอ้างถึง">
            <ul className="divide-y divide-gray-100">
              {cardEvidence.map((e, i) => (
                <li key={i} className="py-2.5 first:pt-0 last:pb-0">
                  <p className="line-clamp-2 break-words text-sm text-gray-800">“{e.quote}”</p>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500">
                    <span className="max-w-[9rem] truncate">{people.get(e.id)?.name ?? "ลูกค้า"}</span>
                    <DotPill tone={OUTCOME_TONE[e.outcome]}>{CHAT_OUTCOME_LABEL[e.outcome]}</DotPill>
                    <Link href={chatHref(e.id)} className="font-medium text-brand-blue hover:underline">
                      เปิดแชท
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          </Panel>
        ) : (
          <Panel title="ข้อความล่าสุดจากลูกค้า" sub="ยังไม่มีหลักฐานจากรายงาน AI">
            {recent.length === 0 ? (
              <p className="text-sm text-gray-500">ยังไม่มีแชทในช่วงเวลานี้</p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {recent.slice(0, CARD_ROWS).map((c) => (
                  <li key={c.lineUserId} className="py-2.5 first:pt-0 last:pb-0">
                    <p className="line-clamp-2 break-words text-sm text-gray-800">
                      {[...c.messages].reverse().find((m) => m.kind === "text" && m.text)?.text ?? "(ไม่มีข้อความตัวอักษร)"}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500">
                      <span className="max-w-[9rem] truncate">{people.get(c.lineUserId)?.name ?? "ลูกค้า"}</span>
                      <Link href={href({ view: "chats", chat: c.lineUserId })} className="font-medium text-brand-blue hover:underline">
                        เปิดแชท
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}

        <Panel title="อัตราปิดการขาย" sub="นับจากทุกแชทของช่วงนี้">
          <Gauge
            pct={outcome.SOLD.share}
            tone="green"
            value={fmtPct(stats.conversations ? outcome.SOLD.share : null, 1)}
            caption={`ปิดการขาย ${outcome.SOLD.conversations.toLocaleString()} จาก ${stats.conversations.toLocaleString()} แชท`}
            ariaLabel={`อัตราปิดการขาย ${outcome.SOLD.share.toFixed(1)}%`}
          />
          <dl className="mt-4 divide-y divide-gray-100 border-t border-gray-100 text-sm">
            {[
              { label: "ทักแล้วหาย", value: fmtPct(stats.conversations ? outcome.GHOSTED.share : null) },
              { label: "ไม่ซื้อ", value: fmtPct(stats.conversations ? outcome.LOST.share : null) },
              { label: "ยังคุยอยู่", value: fmtPct(stats.conversations ? outcome.ACTIVE.share : null) },
            ].map((row) => (
              <div key={row.label} className="flex items-baseline justify-between gap-2 py-1.5">
                <dt className="text-gray-500">{row.label}</dt>
                <dd className="font-semibold tabular-nums text-brand-navy">{row.value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs leading-relaxed text-gray-500">
            “ทักแล้วหาย” คือลูกค้าที่ยังไม่ซื้อ ไม่ได้ถูกปิดเป็น Lost และเงียบไปตั้งแต่ {GHOST_AFTER_DAYS} วันขึ้นไป
          </p>
        </Panel>
      </div>

      {!enough && (
        <div className="card p-4 text-sm text-gray-600">
          ช่วงเวลานี้มีแชทที่มีข้อความ {conversations.length.toLocaleString()} แชท ต้องมีอย่างน้อย{" "}
          {MIN_CONVERSATIONS_FOR_AI} แชทจึงจะให้ AI วิเคราะห์ได้ ลองเลือกช่วงเวลาที่ยาวขึ้น
        </div>
      )}

      {saved ? (
        <>
          {(reportRange !== range || saved.fromDay !== fromDay || saved.toDay !== toDay) && (
            <div className="card p-4 text-sm text-gray-600">
              รายงานจาก AI ด้านล่างทำไว้สำหรับช่วง {saved.periodLabel || "—"} ส่วนการ์ดและกราฟที่นับจากแชทด้านบนเป็นของช่วงที่เลือกอยู่ตอนนี้
              กด “วิเคราะห์ใหม่ด้วย AI” ถ้าต้องการรายงานของช่วงนี้
            </div>
          )}

          <SectionCard title="สรุปสำหรับผู้บริหาร">
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-gray-700">{saved.summary || "—"}</p>
            {saved.trendNote && (
              <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-gray-700">
                <span className="font-semibold text-brand-navy">แนวโน้ม: </span>
                {saved.trendNote}
              </p>
            )}
            <div className="mt-4 space-y-1 border-t border-gray-100 pt-3 text-xs leading-relaxed text-gray-500">
              <p className="break-words">
                <span className="font-semibold">แหล่งอ้างอิง: </span>
                ข้อความที่ลูกค้าพิมพ์ใน LINE OA ของโปรเจกต์นี้ · ช่วง {saved.periodLabel || "—"} · {coverageLabel(saved)} · วิเคราะห์เมื่อ{" "}
                {fmtWhen(saved.generatedAt, timeZone)}
                {saved.generatedBy ? ` · โดย ${saved.generatedBy}` : ""}
              </p>
              <p>
                ข้อความตัวอย่างทุกข้อความถูกตรวจว่าตรงกับข้อความจริงในแชทก่อนแสดง กด “เปิดแชท” เพื่ออ่านแชทต้นทาง
                ส่วนข้อสรุปเป็นการอ่านของ AI ใช้เป็นแนวทาง ควรเปิดแชทจริงตรวจก่อนเปลี่ยนวิธีตอบ
              </p>
            </div>
          </SectionCard>

          {saved.segments.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-base font-semibold text-brand-navy">กลุ่มพฤติกรรมลูกค้า</h2>
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                {saved.segments.map((segment, i) => {
                  const stat = segStats.find((s) => s.index === i) ?? null;
                  return (
                    <div key={i} className="min-w-0 card p-5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-2">
                          <span className="mt-1.5 h-3 w-3 shrink-0 rounded-[4px]" style={{ background: CATEGORICAL[i] ?? OTHER_COLOR }} />
                          <h3 className="min-w-0 break-words text-base font-semibold text-brand-navy">{segment.name}</h3>
                        </div>
                        {stat && (
                          <span className="shrink-0 text-sm font-semibold tabular-nums text-brand-navy">
                            {allRead ? "" : "ประมาณ "}
                            {stat.share.toFixed(0)}%
                          </span>
                        )}
                      </div>
                      {segment.description && (
                        <p className="mt-2 break-words text-sm leading-relaxed text-gray-600">{segment.description}</p>
                      )}
                      {segment.signals.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {segment.signals.map((signal, n) => (
                            <TagChip key={n}>{signal}</TagChip>
                          ))}
                        </div>
                      )}
                      {stat && (
                        <FigureRow
                          className="mt-4"
                          figures={[
                            { label: allRead ? "จำนวนแชท" : "แชท (ประมาณ)", value: `${approx}${stat.est.toLocaleString()}` },
                            { label: "ปิดการขาย", value: fmtPct(stat.soldRate) },
                            { label: "ทักแล้วหาย", value: fmtPct(stat.ghostRate) },
                          ]}
                        />
                      )}
                      <EvidenceList items={segment.evidence} people={people} timeZone={timeZone} chatHref={chatHref} />
                      {segment.advice && (
                        <p className="mt-3 break-words rounded-lg bg-blue-50 px-3 py-2 text-sm leading-relaxed text-blue-900">
                          <span className="font-semibold">Marketing Agent แนะนำ: </span>
                          {segment.advice}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {SECTIONS.map((section) => (
              <SectionCard key={section.key} title={section.title}>
                {saved.findings[section.key].length > 0 ? (
                  <ul className="divide-y divide-gray-100">
                    {saved.findings[section.key].map((f, i) => (
                      <li key={i} className="py-4 first:pt-0 last:pb-0">
                        <div className="break-words text-sm font-semibold text-brand-navy">{f.title}</div>
                        <div className="mt-0.5 text-xs text-gray-500">
                          {allRead
                            ? `พบใน ${f.read.toLocaleString()} แชท`
                            : `พบใน ${f.read.toLocaleString()} แชทที่ AI อ่าน (ประมาณ ${f.est.toLocaleString()} แชททั้งช่วง)`}
                        </div>
                        {f.detail && <p className="mt-1.5 break-words text-sm leading-relaxed text-gray-600">{f.detail}</p>}
                        <EvidenceList items={f.evidence} people={people} timeZone={timeZone} chatHref={chatHref} />
                        {f.tip && (
                          <p className="mt-3 break-words rounded-lg bg-blue-50 px-3 py-2 text-xs leading-relaxed text-blue-900">
                            <span className="font-semibold">ควรตอบ: </span>
                            {f.tip}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-gray-500">{section.empty}</p>
                )}
              </SectionCard>
            ))}
          </div>

          {saved.actions.length > 0 && (
            <div id="actions" className="scroll-mt-24">
              <SectionCard title="คำแนะนำจาก Marketing Agent">
                <ol className="divide-y divide-gray-100">
                  {saved.actions.map((a, i) => (
                    <li key={i} id={`action-${i}`} className="flex scroll-mt-24 gap-3 py-4 first:pt-0 last:pb-0">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-50 text-sm font-semibold tabular-nums text-blue-700">
                        {i + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="min-w-0 break-words text-sm font-semibold text-brand-navy">{a.title}</span>
                          {a.area && <TagChip>{a.area}</TagChip>}
                        </div>
                        {a.why && (
                          <p className="mt-1.5 break-words text-sm leading-relaxed text-gray-600">
                            <span className="font-semibold text-brand-navy">ทำไม: </span>
                            {a.why}
                          </p>
                        )}
                        {a.how && (
                          <p className="mt-1 break-words text-sm leading-relaxed text-gray-600">
                            <span className="font-semibold text-brand-navy">ทำอย่างไร: </span>
                            {a.how}
                          </p>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              </SectionCard>
            </div>
          )}
        </>
      ) : (
        <SectionCard title="ยังไม่มีรายงานจาก AI">
          <p className="text-sm leading-relaxed text-gray-600">
            กด “วิเคราะห์ด้วย AI” ด้านบน ระบบจะส่งข้อความลูกค้าของช่วงเวลาที่เลือก (สูงสุด {SAMPLE_MAX} แชท) ให้ AI
            แบ่งกลุ่มพฤติกรรมลูกค้า สรุปว่าลูกค้าติดอะไร ขายอะไรได้ ขายอะไรง่าย แบบไหนจ่ายง่าย แบบไหนทักแล้วหาย
            พร้อมข้อความจริงของลูกค้าเป็นหลักฐาน และคำแนะนำในการตอบแชท ก่อนส่งระบบจะลบเบอร์โทร อีเมล ลิงก์ และเลขยาว ๆ ออก
            และไม่ส่งชื่อหรือ LINE ID ของลูกค้า การ์ดและกราฟด้านบนนับจากแชทโดยตรง ดูได้โดยไม่ต้องใช้ AI
          </p>
        </SectionCard>
      )}

      {/* A few chats only; the whole list is on the other tab. */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="inline-flex items-center gap-2 text-base font-semibold text-brand-navy">
              <MessagesSquare className="h-4 w-4 text-gray-500" aria-hidden="true" />
              ข้อความในแชท
            </h2>
            <p className="mt-0.5 text-xs text-gray-500">
              แสดง {Math.min(PREVIEW_CHATS, recent.length).toLocaleString()} จาก {recent.length.toLocaleString()} แชท
              (แชทล่าสุด ข้อความท้าย ๆ ของแต่ละแชท)
            </p>
          </div>
          {recent.length > 0 && (
            <Link href={href({ view: "chats" })} className="text-sm font-medium text-brand-blue hover:underline">
              ดูแชททั้งหมด ({recent.length.toLocaleString()})
            </Link>
          )}
        </div>
        {recent.length === 0 ? (
          <div className="card px-4 py-8 text-center text-sm text-gray-500">
            ยังไม่มีแชทที่มีข้อความในช่วงเวลานี้ ลองเลือกช่วงเวลาที่ยาวขึ้น
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {recent.slice(0, PREVIEW_CHATS).map((c) => {
              const texts = c.messages.filter((m) => m.kind === "text" && m.text);
              const shown = texts.slice(-PREVIEW_MESSAGES);
              const more = texts.length - shown.length;
              return (
                <div key={c.lineUserId} className="flex min-w-0 flex-col card p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-brand-navy">
                        {people.get(c.lineUserId)?.name ?? "(ไม่มีชื่อ)"}
                      </div>
                      <div className="text-xs text-gray-500">{fmtWhen(c.lastAt, timeZone)}</div>
                    </div>
                    <DotPill tone={OUTCOME_TONE[c.outcome]}>{CHAT_OUTCOME_LABEL[c.outcome]}</DotPill>
                  </div>
                  <ul className="mt-3 flex-1 space-y-1.5">
                    {shown.length === 0 ? (
                      <li className="text-xs text-gray-500">ไม่มีข้อความตัวอักษร (ส่งรูป สติกเกอร์ หรือไฟล์)</li>
                    ) : (
                      shown.map((m) => (
                        <li key={m.key} className="flex gap-2 rounded-lg bg-gray-50 px-3 py-1.5">
                          <Quote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gray-400" aria-hidden="true" />
                          <span className="line-clamp-3 min-w-0 break-words text-sm text-gray-800">{m.text}</span>
                        </li>
                      ))
                    )}
                  </ul>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
                    <span>{more > 0 ? `+ อีก ${more.toLocaleString()} ข้อความก่อนหน้า` : ""}</span>
                    <Link href={href({ view: "chats", chat: c.lineUserId })} className="font-medium text-brand-blue hover:underline">
                      เปิดแชท
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Channels: where the chats came from and how the customers of each one behave. */}
      {channels.length > 0 && (
        <div id="channels" className="space-y-3">
          <div>
            <h2 className="inline-flex items-center gap-2 text-base font-semibold text-brand-navy">
              <Share2 className="h-4 w-4 text-gray-500" aria-hidden="true" />
              พฤติกรรมลูกค้าแยกตามช่องทาง แคมเปญ และคีย์เวิร์ด
            </h2>
            <p className="mt-0.5 break-words text-xs text-gray-500">
              แบ่งแชทตามช่องทางที่ลูกค้าเข้ามา (ช่องทางของ Lead) แล้วแยกต่อถึงแคมเปญและคีย์เวิร์ดของแต่ละช่องทาง ตัวเลขนับจากทุกแชทของช่วง{" "}
              {periodLabel} (ข้อความต่อแชทและเวลาปิดการขายเป็นค่ากลาง) ส่วนคำอธิบายพฤติกรรมมาจาก AI
              {saved ? ` ในรายงานของช่วง ${saved.periodLabel || "—"}` : ""}
            </p>
          </div>

          <Panel
            title="ลูกค้ามาจากช่องทางไหน"
            sub={`${conversations.length.toLocaleString()} แชท · ${channels.filter((ch) => ch.key !== UNKNOWN_CHANNEL).length.toLocaleString()} ช่องทาง`}
          >
            <p className="mb-3 break-words text-sm leading-relaxed text-gray-700">
              {topChannel ? (
                <>
                  แชทที่ทราบช่องทางมาจาก <span className="font-semibold text-brand-navy">{channelLabel(topChannel.key)}</span> มากที่สุด{" "}
                  {topChannel.conversations.toLocaleString()} แชท ({fmtPct(topChannel.share)} ของแชททั้งหมด)
                  {unknownChannel
                    ? ` · ${UNKNOWN_CHANNEL_LABEL} ${unknownChannel.conversations.toLocaleString()} แชท (${fmtPct(unknownChannel.share)})`
                    : ""}
                </>
              ) : (
                <>ยังไม่มีแชทที่ทราบช่องทางในช่วงนี้ ทุกแชทเป็นลูกค้าที่ระบบจับที่มาไม่ได้</>
              )}
            </p>
            <ShareBar
              items={channels.map((ch, i) => ({
                label: channelLabel(ch.key),
                value: ch.conversations,
                valueLabel: `${ch.conversations.toLocaleString()} แชท`,
                color: channelColor(ch.key, i),
              }))}
            />
            {SOURCE_KINDS.map((kind) => {
              // Biggest of its kind over every channel (sourceStats sorts by chats).
              const top = sources.find((src) => src.kind === kind);
              if (!top) return null;
              return (
                <p key={kind} className="mt-3 break-words text-sm leading-relaxed text-gray-700">
                  {kind === "campaign" ? "แคมเปญ" : "คีย์เวิร์ด"}ที่พาแชทเข้ามามากที่สุด:{" "}
                  <span className="font-semibold text-brand-navy">{top.name}</span> ({channelLabel(top.channel)}){" "}
                  {top.conversations.toLocaleString()} แชท · ปิดการขาย {fmtPct(top.soldRate)} · ทักแล้วหาย {fmtPct(top.ghostRate)}
                </p>
              );
            })}
            {unknownChannel && (
              <p className="mt-3 break-words text-xs leading-relaxed text-gray-500">
                {UNKNOWN_CHANNEL_LABEL} คือแชทที่ยังไม่มี Lead หรือ Lead ไม่มีข้อมูลช่องทาง เช่น ลูกค้าทัก LINE OA เองโดยไม่ได้มาจากลิงก์ที่ติดตามไว้
              </p>
            )}
          </Panel>

          {!hasChannelReport && (
            <p className="break-words rounded-lg bg-gray-50 px-3 py-2 text-xs leading-relaxed text-gray-600">
              {saved
                ? "รายงานล่าสุดยังไม่มีคำอธิบายพฤติกรรมรายช่องทาง กด “วิเคราะห์ใหม่ด้วย AI” ด้านบนเพื่อให้ AI อธิบาย การ์ดด้านล่างแสดงตัวเลขที่นับจากแชทไปก่อน"
                : "ยังไม่มีรายงานจาก AI การ์ดด้านล่างแสดงตัวเลขที่นับจากแชท กด “วิเคราะห์ด้วย AI” ด้านบนเพื่อให้ AI อธิบายพฤติกรรมของลูกค้าแต่ละช่องทาง"}
            </p>
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {channels.slice(0, CHANNEL_CARDS).map((stat, i) => {
              const told = saved?.channels.find((ch) => ch.key === stat.key) ?? null;
              return (
                <div key={stat.key || "unknown"} className="min-w-0 card p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2">
                      <span
                        className="mt-1.5 h-3 w-3 shrink-0 rounded-[4px]"
                        style={{ background: channelColor(stat.key, i) }}
                        aria-hidden="true"
                      />
                      <h3 className="min-w-0 break-words text-base font-semibold text-brand-navy">{channelLabel(stat.key)}</h3>
                    </div>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-brand-navy">{fmtPct(stat.share)}</span>
                  </div>
                  {told ? (
                    <p className="mt-2 break-words text-sm leading-relaxed text-gray-600">{told.behaviour}</p>
                  ) : (
                    <p className="mt-2 break-words text-sm leading-relaxed text-gray-500">
                      {hasChannelReport
                        ? `AI ไม่ได้อธิบายช่องทางนี้ เพราะอ่านแชทของช่องทางนี้ไม่ถึง ${MIN_READ_PER_CHANNEL} แชท หรือช่องทางนี้ไม่อยู่ในช่วงของรายงาน`
                        : "ยังไม่มีคำอธิบายพฤติกรรมจาก AI"}
                    </p>
                  )}
                  {told && told.signals.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {told.signals.map((signal, j) => (
                        <TagChip key={j}>{signal}</TagChip>
                      ))}
                    </div>
                  )}
                  <FigureRow
                    className="mt-4"
                    figures={[
                      { label: "แชท", value: stat.conversations.toLocaleString() },
                      { label: "ปิดการขาย", value: fmtPct(stat.soldRate) },
                      { label: "ทักแล้วหาย", value: fmtPct(stat.ghostRate) },
                    ]}
                  />
                  <FigureRow
                    className="mt-3"
                    figures={[
                      { label: "ยอดขาย", value: fmtMoney(stat.revenue, project.currency) },
                      { label: "ข้อความต่อแชท", value: stat.medianTexts.toLocaleString() },
                      { label: "เวลาปิดการขาย", value: fmtHours(stat.medianHoursToSold) },
                    ]}
                  />
                  {SOURCE_KINDS.map((kind) => {
                    const rows = sources.filter((src) => src.kind === kind && src.channel === stat.key);
                    if (rows.length === 0) return null;
                    const named = rows.reduce((sum, row) => sum + row.conversations, 0);
                    return (
                      <div key={kind} className="mt-4 border-t border-gray-100 pt-3">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                          <h4 className="text-xs font-semibold text-gray-700">{SOURCE_HEADING[kind]}</h4>
                          <span className="text-xs tabular-nums text-gray-500">
                            {rows.length.toLocaleString()} รายการ · {named.toLocaleString()} จาก {stat.conversations.toLocaleString()} แชท
                          </span>
                        </div>
                        <ul className="mt-2 space-y-2.5">
                          {rows.slice(0, SOURCE_ROWS).map((row) => {
                            const note = told?.sources.find((src) => src.kind === kind && src.name === row.name) ?? null;
                            return (
                              <li key={row.name} className="min-w-0">
                                <div className="break-words text-sm font-medium text-brand-navy">{row.name}</div>
                                <div className="mt-0.5 break-words text-xs tabular-nums text-gray-500">
                                  {row.conversations.toLocaleString()} แชท ({fmtPct(row.share)} ของช่องทาง) · ปิดการขาย {fmtPct(row.soldRate)} ·
                                  ทักแล้วหาย {fmtPct(row.ghostRate)}
                                  {row.revenue > 0 ? ` · ยอดขาย ${fmtMoney(row.revenue, project.currency)}` : ""}
                                </div>
                                {note && (
                                  <p className="mt-1 break-words text-xs leading-relaxed text-gray-600">
                                    {note.behaviour} <span className="text-gray-500">(AI อ่าน {note.read.toLocaleString()} แชท)</span>
                                  </p>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                        {rows.length > SOURCE_ROWS && (
                          <p className="mt-2 text-xs text-gray-500">
                            แสดง {SOURCE_ROWS} รายการแรก จากทั้งหมด {rows.length.toLocaleString()} รายการ
                          </p>
                        )}
                      </div>
                    );
                  })}
                  {stat.key !== UNKNOWN_CHANNEL && !sources.some((src) => src.channel === stat.key) && (
                    <p className="mt-4 break-words border-t border-gray-100 pt-3 text-xs leading-relaxed text-gray-500">
                      แชทของช่องทางนี้ไม่มีข้อมูลแคมเปญหรือคีย์เวิร์ด
                    </p>
                  )}
                  {told && (
                    <>
                      <p className="mt-3 text-xs text-gray-500">AI อ่าน {told.read.toLocaleString()} แชทของช่องทางนี้</p>
                      <EvidenceList items={told.evidence} people={people} timeZone={timeZone} chatHref={chatHref} />
                      {told.advice && (
                        <p className="mt-3 break-words rounded-lg bg-blue-50 px-3 py-2 text-sm leading-relaxed text-blue-900">
                          <span className="font-semibold">Marketing Agent แนะนำ: </span>
                          {told.advice}
                        </p>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
          {channels.length > CHANNEL_CARDS && (
            <p className="text-xs text-gray-500">
              แสดงการ์ด {CHANNEL_CARDS} ช่องทางแรก จากทั้งหมด {channels.length.toLocaleString()} ช่องทาง รายชื่อครบอยู่ในแถบด้านบน
            </p>
          )}
        </div>
      )}

      {/* Website pages: which page brings the friends, and how the customers of each one behave. */}
      {(pages.length > 0 || friendTotal > 0) && (
        <div id="pages" className="space-y-3">
          <div>
            <h2 className="inline-flex items-center gap-2 text-base font-semibold text-brand-navy">
              <Globe className="h-4 w-4 text-gray-500" aria-hidden="true" />
              หน้าเว็บที่พาลูกค้าเข้ามา (URL)
            </h2>
            <p className="mt-0.5 break-words text-xs text-gray-500">
              หน้าไหนพาคนเพิ่มเพื่อนมากที่สุด และลูกค้าจากแต่ละหน้าคุยแล้วจบอย่างไร ตัวเลขนับจากทุกคนของช่วง {periodLabel}{" "}
              ส่วนคำอธิบายพฤติกรรมมาจาก AI
              {saved ? ` ในรายงานของช่วง ${saved.periodLabel || "—"}` : ""}
            </p>
          </div>

          <p className="break-words text-sm leading-relaxed text-gray-700">
            {topFriendPage ? (
              <>
                คนเพิ่มเพื่อนมาจาก <span className="font-semibold text-brand-navy">{pageName(topFriendPage.page)}</span> มากที่สุด{" "}
                {topFriendPage.leads.toLocaleString()} คน ({fmtPct((topFriendPage.leads / friendTotal) * 100)} ของคนเพิ่มเพื่อนทั้งหมด{" "}
                {friendTotal.toLocaleString()} คนในช่วงนี้)
              </>
            ) : (
              <>ช่วงนี้ยังไม่มีคนเพิ่มเพื่อนที่ทราบหน้าเว็บ</>
            )}
          </p>

          <TopPagesTable rows={friendRows} currency={project.currency} />

          {pages.length > 0 && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <Panel
                title="สัดส่วนแชทตามหน้าเว็บ"
                sub={`${conversations.length.toLocaleString()} แชท · ${websitePages.length.toLocaleString()} หน้า`}
              >
                <ShareBar items={pageShareItems} />
              </Panel>
              <Panel title="จุดที่น่าสนใจ" sub="เทียบระหว่างหน้าเว็บ นับจากแชทของช่วงนี้ ไม่ได้มาจาก AI">
                {highlights.length > 0 ? (
                  <ul className="divide-y divide-gray-100">
                    {highlights.map(({ kind, stat }) => (
                      <li key={kind} className="py-2.5 first:pt-0">
                        <div className="text-xs font-semibold text-gray-500">{HIGHLIGHT_LABEL[kind]}</div>
                        <div className="mt-0.5 break-words text-sm font-semibold text-brand-navy">{pageName(stat.page)}</div>
                        <div className="mt-0.5 break-words text-xs tabular-nums text-gray-600">
                          {kind === "chats" && `${stat.conversations.toLocaleString()} แชท (${fmtPct(stat.share)} ของแชททั้งหมด)`}
                          {kind === "sold" &&
                            `ปิดการขาย ${fmtPct(stat.soldRate)} (${stat.sold.toLocaleString()} จาก ${stat.conversations.toLocaleString()} แชท) เทียบกับเฉลี่ยทุกแชท ${fmtPct(outcome.SOLD.share)}`}
                          {kind === "revenue" && `${fmtMoney(stat.revenue, project.currency)} จาก ${stat.sold.toLocaleString()} แชทที่ปิดการขาย`}
                          {kind === "fast" && `ค่ากลาง ${fmtHours(stat.medianHoursToSold)} จาก ${stat.sold.toLocaleString()} แชทที่ปิดการขาย`}
                          {kind === "ghost" &&
                            `ทักแล้วหาย ${fmtPct(stat.ghostRate)} (${stat.ghosted.toLocaleString()} จาก ${stat.conversations.toLocaleString()} แชท) เทียบกับเฉลี่ยทุกแชท ${fmtPct(outcome.GHOSTED.share)}`}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-gray-500">ยังไม่มีแชทที่ทราบหน้าเว็บในช่วงนี้</p>
                )}
                {highlights.length > 0 && (
                  <p className="mt-3 break-words text-xs leading-relaxed text-gray-500">
                    อัตราและเวลาเทียบเฉพาะหน้าที่มีตั้งแต่ {MIN_CHATS_TO_COMPARE_PAGE} แชทขึ้นไป
                  </p>
                )}
              </Panel>
            </div>
          )}

          {websitePages.length > 0 && !hasPageReport && (
            <p className="break-words rounded-lg bg-gray-50 px-3 py-2 text-xs leading-relaxed text-gray-600">
              {saved
                ? "รายงานล่าสุดยังไม่มีคำอธิบายลูกค้ารายหน้าเว็บ กด “วิเคราะห์ใหม่ด้วย AI” ด้านบนเพื่อให้ AI อธิบาย การ์ดด้านล่างแสดงตัวเลขที่นับจากแชทไปก่อน"
                : "ยังไม่มีรายงานจาก AI การ์ดด้านล่างแสดงตัวเลขที่นับจากแชท กด “วิเคราะห์ด้วย AI” ด้านบนเพื่อให้ AI อธิบายลูกค้าของแต่ละหน้าเว็บ"}
            </p>
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {cardPages.map((stat, i) => {
              const told = saved?.pages.find((p) => p.key === stat.key) ?? null;
              return (
                <div key={stat.key} className="min-w-0 card p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2">
                      <span
                        className="mt-1.5 h-3 w-3 shrink-0 rounded-[4px]"
                        style={{ background: (i < PAGE_BARS ? CATEGORICAL[i] : undefined) ?? OTHER_COLOR }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <h3 className="break-words text-base font-semibold text-brand-navy">
                          {stat.page.href ? (
                            <a href={stat.page.href} target="_blank" rel="noopener noreferrer" className="hover:underline">
                              {stat.page.label}
                            </a>
                          ) : (
                            stat.page.label
                          )}
                        </h3>
                        <p className="break-words text-xs text-gray-500">
                          {stat.page.host}
                          {stat.entry > 0
                            ? ` · ${stat.entry.toLocaleString()} จาก ${stat.conversations.toLocaleString()} แชทนับจากหน้าแรกที่เข้า`
                            : ""}
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-brand-navy">{fmtPct(stat.share)}</span>
                  </div>
                  {told ? (
                    <p className="mt-2 break-words text-sm leading-relaxed text-gray-600">{told.behaviour}</p>
                  ) : (
                    <p className="mt-2 break-words text-sm leading-relaxed text-gray-500">
                      {hasPageReport
                        ? `AI ไม่ได้อธิบายหน้านี้ เพราะอ่านแชทของหน้านี้ไม่ถึง ${MIN_READ_PER_PAGE} แชท มีหน้าอื่นที่แชทมากกว่า หรือหน้านี้ไม่อยู่ในช่วงของรายงาน`
                        : "ยังไม่มีคำอธิบายพฤติกรรมจาก AI"}
                    </p>
                  )}
                  {told && told.signals.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {told.signals.map((signal, j) => (
                        <TagChip key={j}>{signal}</TagChip>
                      ))}
                    </div>
                  )}
                  <FigureRow
                    className="mt-4"
                    figures={[
                      { label: "แชท", value: stat.conversations.toLocaleString() },
                      { label: "ปิดการขาย", value: fmtPct(stat.soldRate) },
                      { label: "ทักแล้วหาย", value: fmtPct(stat.ghostRate) },
                    ]}
                  />
                  <FigureRow
                    className="mt-3"
                    figures={[
                      { label: "ยอดขาย", value: fmtMoney(stat.revenue, project.currency) },
                      { label: "ข้อความต่อแชท", value: stat.medianTexts.toLocaleString() },
                      { label: "เวลาปิดการขาย", value: fmtHours(stat.medianHoursToSold) },
                    ]}
                  />
                  {told && (
                    <>
                      <p className="mt-3 text-xs text-gray-500">AI อ่าน {told.read.toLocaleString()} แชทของหน้านี้</p>
                      <EvidenceList items={told.evidence} people={people} timeZone={timeZone} chatHref={chatHref} />
                      {told.advice && (
                        <p className="mt-3 break-words rounded-lg bg-blue-50 px-3 py-2 text-sm leading-relaxed text-blue-900">
                          <span className="font-semibold">Marketing Agent แนะนำ: </span>
                          {told.advice}
                        </p>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
          {websitePages.length > cardPages.length && (
            <p className="text-xs text-gray-500">
              แสดงการ์ด {cardPages.length} หน้าที่มีแชทมากที่สุดหรือมีคำอธิบายจาก AI จากทั้งหมด {websitePages.length.toLocaleString()} หน้า
            </p>
          )}
        </div>
      )}

      {limits}
    </div>
  );
}
