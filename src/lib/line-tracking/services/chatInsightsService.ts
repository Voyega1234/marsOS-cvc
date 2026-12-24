// Chat Insights, the part that touches the database and the AI. The rules and the text
// handling are in ../chatInsights.ts; the report (trend, request, answer check, stored
// form) is in ../chatInsightsReport.ts.
//
// STAFF ONLY, and no authorization happens here: the page calls guardProjectPage with
// clientAllowed false, and the server action checks for a staff session, before anything in
// this file. Never call these from a page, route or action a client viewer can reach.
//
// Read-only on the tracking data. The only write is the saved analysis, in one
// lt_project_connection row of type CHAT_INSIGHTS.
//
// The chat text comes from the webhook log, which also holds events whose LINE signature
// could not be verified unless the project refuses those (see acceptsUnverifiedLineEvents).
// Treat every message as untrusted text: it is only ever printed as plain text or sent to
// the AI as data.
//
// The AI call goes through `orChat` in `@/lib/openrouter`: the MarsOS OpenRouter key and the
// MarsOS trace name (mars_<client>_<action>). The cost of every call, failed ones included,
// is written to the AIJob table so it shows on the AI Cost page.
import { prisma } from "@/lib/prisma";
import { orChat, type ORUsage } from "@/lib/openrouter";
import { clientSlugFromProject } from "@/lib/orClient";
import { logAIJob } from "@/lib/logAIJob";
import type { LineConfig } from "@/lib/line-tracking/connectors";
import { getConnectionConfig } from "@/lib/line-tracking/services/connectionStore";
import { loadSourcePages } from "@/lib/line-tracking/services/pageService";
import {
  CHAT_INSIGHTS_TYPE,
  ChatInsightsError,
  SOLD_STATUSES,
  bkkDay,
  bkkDayStartMs,
  buildConversations,
  channelStats,
  pageStats,
  SOURCE_KINDS,
  sourceStats,
  chatRangeFromDay,
  clearRunning,
  computeStats,
  extractMessages,
  markRunning,
  normaliseChatRange,
  runBlockedReason,
  sampleConversations,
  type ChatMessage,
  type ChatStats,
  type Conversation,
  type LeadFacts,
} from "@/lib/line-tracking/chatInsights";
import {
  CHAT_REPORT_SYSTEM_PROMPT,
  GRANULARITY_UNIT,
  buildBuckets,
  buildReport,
  buildReportPrompt,
  chatPeriodLabel,
  firstChatDay,
  outcomeTrend,
  parseInsightsAnswer,
  parseSavedReport,
  resolveGranularity,
  type ChatReport,
  type InsightsAnswer,
} from "@/lib/line-tracking/chatInsightsReport";

/**
 * The model that writes the report when nothing else is configured: the one the rest of
 * LINE Tracking already reads slips with. A reasoning model is a poor default here: its
 * reasoning counts against the 16,000-token answer, so the JSON stops unfinished
 * (finish: length) and one call takes about two minutes.
 */
export const CHAT_INSIGHTS_MODEL_DEFAULT = "google/gemini-3.7-flash";

/**
 * The model for the Chat Insights report. LINE_TRACKING_CHAT_INSIGHTS_MODEL may name another
 * model on OpenRouter ("provider/model"); a value in any other form is ignored.
 * OPENROUTER_MODEL_DEFAULT is not consulted: it serves the rest of MarsOS.
 */
export function chatInsightsModel(env: Record<string, string | undefined> = process.env): string {
  const override = env.LINE_TRACKING_CHAT_INSIGHTS_MODEL?.trim();
  return override && /^[a-z0-9][\w.-]*\/[\w.:-]+$/i.test(override) ? override : CHAT_INSIGHTS_MODEL_DEFAULT;
}

const AI_TRACE = "chat_insights";
const AI_JOB_TYPE = "LINE_TRACKING_CHAT_INSIGHTS";
/** Calls made for one report at most: the first, and up to two more when the answer is unusable. */
const AI_MAX_ATTEMPTS = 3;
const AI_MAX_OUTPUT_TOKENS = 16_000;
const AI_TEMPERATURE = 0.2;
/** One call may take this long. */
const AI_CALL_TIMEOUT_MS = 150_000;
/** All calls of one run together. Below the page's maxDuration (300 s) and the run lock (6 minutes). */
const AI_BUDGET_MS = 270_000;
/** No new call is started with less time than this left. */
const AI_MIN_CALL_MS = 30_000;

/** Who pressed the button. The cost of the run is booked to this user. */
export interface ChatInsightsStaff {
  id: string;
  label: string;
  organizationId: string | null;
}

interface InsightsProject {
  id: string;
  name: string;
  clientName: string | null;
  businessType: string | null;
  organizationId: string | null;
}

/** Most webhook log rows read for one period, newest first. Above this the page says so. */
export const MAX_LOG_ROWS = 10_000;
const LOG_PAGE = 2_000;
const ID_CHUNK = 1_000;

/** Fewer conversations than this is too little to draw a pattern from. */
export const MIN_CONVERSATIONS_FOR_AI = 5;

/**
 * Who a conversation belongs to, for the chat list staff read. Kept apart from Conversation
 * on purpose: Conversation is what the AI prompt is built from, and it carries no name.
 */
export interface ChatPerson {
  /** The name sales typed on the lead, else the LINE display name. */
  name: string | null;
  /** LINE display name, shown beside a typed name. */
  lineName: string | null;
  /** Status of the lead this conversation is judged by, when the customer has one. */
  leadStatus: string | null;
}

export interface ChatData {
  conversations: Conversation[];
  /** Keyed by LINE user id. For the staff page only; never passed to the AI. */
  people: Map<string, ChatPerson>;
  stats: ChatStats;
  /** True when the period holds more log rows than MAX_LOG_ROWS, so the oldest were left out. */
  capped: boolean;
  /** The period as one of CHAT_INSIGHTS_RANGES. */
  range: string;
  /** First and last Bangkok day of the period. For "all", the first day is that of the oldest message read. */
  fromDay: number;
  toDay: number;
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Customer messages from the stored LINE webhook batches, from `fromMs` on (null = all that
 * is kept).
 */
async function readMessages(projectId: string, fromMs: number | null): Promise<{ messages: ChatMessage[]; capped: boolean }> {
  const where = {
    projectId,
    source: "LINE",
    // The payload is stored as compact JSON, so this picks the batches that hold a message
    // event and skips follow, unfollow and forward-failure rows without reading them.
    payload: { contains: '"type":"message"' },
    ...(fromMs === null ? {} : { createdAt: { gte: new Date(fromMs) } }),
  };
  const messages: ChatMessage[] = [];
  let cursor: string | undefined;
  let read = 0;
  let capped = false;
  for (;;) {
    const rows = await prisma.webhookLog.findMany({
      where,
      select: { id: true, payload: true, createdAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: LOG_PAGE,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    for (const row of rows) {
      for (const message of extractMessages(row.payload, row.createdAt)) {
        // A batch can arrive after the period starts and hold a message stamped before it.
        if (fromMs === null || message.at >= fromMs) messages.push(message);
      }
    }
    read += rows.length;
    if (rows.length < LOG_PAGE) break;
    cursor = rows[rows.length - 1].id;
    if (read >= MAX_LOG_ROWS) {
      // Cut only when an older row is really left out: a log of exactly MAX_LOG_ROWS rows is complete.
      const older = await prisma.webhookLog.findMany({
        where,
        select: { id: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 1,
        cursor: { id: cursor },
        skip: 1,
      });
      capped = older.length > 0;
      break;
    }
  }
  return { messages, capped };
}

/** What the lead table knows about each customer, and who they are, keyed by LINE user id. */
async function readLeadFacts(
  projectId: string,
  lineUserIds: string[],
): Promise<{ facts: Map<string, LeadFacts>; people: Map<string, ChatPerson> }> {
  const facts = new Map<string, LeadFacts>();
  const people = new Map<string, ChatPerson>();
  for (const ids of chunk(lineUserIds, ID_CHUNK)) {
    const users = await prisma.lineUser.findMany({
      where: { projectId, lineUserId: { in: ids } },
      select: {
        id: true,
        lineUserId: true,
        displayName: true,
        lastMessageAt: true,
        blockedAt: true,
        friendStatus: true,
      },
    });
    if (users.length === 0) continue;
    const leads = await prisma.lead.findMany({
      where: { projectId, lineUserId: { in: users.map((u) => u.id) } },
      select: {
        lineUserId: true,
        clickId: true,
        displayName: true,
        fullName: true,
        status: true,
        value: true,
        createdAt: true,
        purchasedAt: true,
        channelGroup: true,
        campaign: true,
        keyword: true,
        statusHistory: {
          where: { newStatus: { in: [...SOLD_STATUSES] } },
          orderBy: { createdAt: "asc" },
          take: 1,
          select: { createdAt: true },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    // One customer can have more than one lead: a sold one wins, otherwise the newest.
    const byUser = new Map<string, (typeof leads)[number]>();
    for (const lead of leads) {
      if (!lead.lineUserId) continue;
      const current = byUser.get(lead.lineUserId);
      const isSold = SOLD_STATUSES.includes(lead.status);
      if (!current || (isSold && !SOLD_STATUSES.includes(current.status))) byUser.set(lead.lineUserId, lead);
    }
    const pages = await loadSourcePages(projectId, Array.from(byUser.values(), (lead) => lead.clickId));
    for (const user of users) {
      const lead = byUser.get(user.id);
      const lineName = user.displayName ?? lead?.displayName ?? null;
      people.set(user.lineUserId, {
        name: lead?.fullName ?? lineName,
        lineName,
        leadStatus: lead?.status ?? null,
      });
      if (!lead) continue;
      facts.set(user.lineUserId, {
        status: lead.status,
        value: lead.value,
        createdAt: lead.createdAt,
        soldAt: lead.purchasedAt ?? lead.statusHistory[0]?.createdAt ?? null,
        channelGroup: lead.channelGroup,
        campaign: lead.campaign,
        keyword: lead.keyword,
        blocked: user.blockedAt !== null || user.friendStatus === "BLOCKED",
        lastMessageAt: user.lastMessageAt,
        page: (lead.clickId && pages.get(lead.clickId)) || undefined,
      });
    }
  }
  return { facts, people };
}

/**
 * The conversations of a period with their outcomes, and the counted numbers. `range` is one
 * of CHAT_INSIGHTS_RANGES (anything else is read as the default); the period ends today,
 * Bangkok time.
 */
export async function loadChatData(projectId: string, range: string, now: Date = new Date()): Promise<ChatData> {
  const period = normaliseChatRange(range);
  const toDay = bkkDay(now.getTime());
  const startDay = chatRangeFromDay(period, now);
  const { messages, capped } = await readMessages(projectId, startDay === null ? null : bkkDayStartMs(startDay));
  const lineUserIds = Array.from(new Set(messages.map((m) => m.lineUserId)));
  const { facts, people } = await readLeadFacts(projectId, lineUserIds);
  const conversations = buildConversations(messages, facts, now);
  return {
    conversations,
    people,
    stats: computeStats(conversations),
    capped,
    range: period,
    fromDay: startDay ?? firstChatDay(conversations, toDay),
    toDay,
  };
}

/** How long the page reuses one read of a project's chats. */
const PAGE_MEMO_MS = 60_000;
const PAGE_MEMO_MAX = 6;
const pageMemo = new Map<string, { at: number; data: Promise<ChatData> }>();

/**
 * loadChatData for the page. Searching, filtering and paging the list each load the page
 * again, and one read goes through every log row of the period; this keeps the last read of
 * a project and period for a minute in the memory of the running server instance, so those
 * clicks do not each repeat it. A lead status changed in that minute shows up after it.
 * Nothing is stored outside the instance's memory.
 */
export function loadChatDataForPage(projectId: string, range: string): Promise<ChatData> {
  const now = Date.now();
  for (const [key, entry] of Array.from(pageMemo)) if (now - entry.at >= PAGE_MEMO_MS) pageMemo.delete(key);
  const key = `${projectId}:${normaliseChatRange(range)}`;
  const hit = pageMemo.get(key);
  if (hit) return hit.data;

  const data = loadChatData(projectId, range);
  const entry = { at: now, data };
  pageMemo.set(key, entry);
  // A failed read is not kept.
  data.catch(() => {
    if (pageMemo.get(key) === entry) pageMemo.delete(key);
  });
  while (pageMemo.size > PAGE_MEMO_MAX) {
    const oldest = pageMemo.keys().next().value;
    if (oldest === undefined) break;
    pageMemo.delete(oldest);
  }
  return data;
}

/**
 * True when the project's LINE webhook takes events it could not verify as coming from LINE
 * (the default). Someone who knows the webhook address could then post made-up messages,
 * and they would be listed and analysed here like real ones.
 */
export async function acceptsUnverifiedLineEvents(projectId: string): Promise<boolean> {
  const config = await getConnectionConfig<LineConfig>(projectId, "LINE");
  return config.requireVerified !== "on";
}

/**
 * The last saved report of the project, or null. It holds LINE user ids and quoted customer
 * messages: staff pages only.
 */
export async function getSavedChatInsights(projectId: string): Promise<ChatReport | null> {
  const row = await prisma.projectConnection.findUnique({
    where: { projectId_type: { projectId, type: CHAT_INSIGHTS_TYPE } },
    select: { configJson: true },
  });
  return parseSavedReport(row?.configJson);
}

/**
 * Marks the project's row as "a run has started". Throws when another run holds the mark or
 * one has just finished. The write only goes through if the row is still as it was read, so
 * two runs started at the same moment cannot both pass.
 * Returns the row text to put back if the run fails.
 */
async function takeRunLock(projectId: string): Promise<string> {
  const key = { projectId, type: CHAT_INSIGHTS_TYPE };
  const busy = "มีการวิเคราะห์ของโปรเจกต์นี้กำลังทำงานอยู่ รอให้เสร็จก่อน (ราว 1-2 นาที) แล้วโหลดหน้านี้ใหม่";
  const row = await prisma.projectConnection.findUnique({
    where: { projectId_type: key },
    select: { configJson: true },
  });
  const blocked = runBlockedReason(row?.configJson, Date.now());
  if (blocked) throw new ChatInsightsError(blocked);

  const marked = markRunning(row?.configJson, new Date().toISOString());
  if (row) {
    const taken = await prisma.projectConnection.updateMany({
      where: { ...key, configJson: row.configJson },
      data: { configJson: marked },
    });
    if (taken.count !== 1) throw new ChatInsightsError(busy);
  } else {
    try {
      await prisma.projectConnection.create({ data: { ...key, status: "NOT_CONNECTED", configJson: marked } });
    } catch {
      // The row appeared in between: another run created it first.
      throw new ChatInsightsError(busy);
    }
  }
  return clearRunning(marked);
}

/**
 * Reads the period's chats, asks the AI for the report and saves it over the last one. One run at a time per project. Throws a ChatInsightsError, whose message is written
 * for staff, when it cannot be done; any other error is a fault and its message is not for
 * the page.
 */
export async function runChatInsights(
  projectId: string,
  range: string,
  staff: ChatInsightsStaff,
): Promise<ChatReport> {
  const project = await prisma.ltProject.findUnique({
    where: { id: projectId },
    select: { id: true, name: true, clientName: true, businessType: true, organizationId: true },
  });
  if (!project) throw new ChatInsightsError("ไม่พบโปรเจกต์");

  const unlocked = await takeRunLock(projectId);
  try {
    return await analyseAndSave(projectId, project, range, staff);
  } catch (err) {
    // Take the mark off so the next run is not kept waiting; the last saved result stays.
    await prisma.projectConnection
      .update({
        where: { projectId_type: { projectId, type: CHAT_INSIGHTS_TYPE } },
        data: { configJson: unlocked },
      })
      .catch((cleanupErr) =>
        console.error("[chat-insights] could not clear the run mark:", cleanupErr instanceof Error ? cleanupErr.message : cleanupErr),
      );
    throw err;
  }
}

/** The object in the AI's answer, checked. Null when there is none or nothing in it is usable. */
function readAnswer(text: string): InsightsAnswer | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return parseInsightsAnswer(JSON.parse(text.slice(start, end + 1)));
  } catch {
    return null;
  }
}

/** An organization to book the cost to: the staff member's, else the project's, else the first active ADMIN's. */
async function costOrganization(project: InsightsProject, staff: ChatInsightsStaff): Promise<string | null> {
  if (staff.organizationId) return staff.organizationId;
  if (project.organizationId) return project.organizationId;
  const admin = await prisma.user.findFirst({
    where: { status: "ACTIVE", role: "ADMIN", organizationId: { not: null } },
    orderBy: { createdAt: "asc" },
    select: { organizationId: true },
  });
  return admin?.organizationId ?? null;
}

/**
 * Asks the AI for the report: the answer is JSON, and an answer that cannot be used is asked
 * for again, AI_MAX_ATTEMPTS calls at most. Every call is written to the AIJob table with its
 * tokens and cost, a failed or unusable one included. The summary names the project and the
 * size of the request, never the chat text.
 */
async function askForReport(
  prompt: string,
  project: InsightsProject,
  staff: ChatInsightsStaff,
  info: { periodLabel: string; conversations: number; read: number },
): Promise<InsightsAnswer> {
  if (!process.env.OPENROUTER_API_KEY) {
    // No AI key is configured: say so instead of showing made-up findings.
    throw new ChatInsightsError("ยังไม่ได้ตั้งค่า AI ในระบบ จึงวิเคราะห์ไม่ได้");
  }
  const model = chatInsightsModel();
  const client = clientSlugFromProject(project);
  let organizationId: string | null = null;
  try {
    organizationId = await costOrganization(project, staff);
  } catch (err) {
    console.error("[chat-insights] could not find an organization for the cost record:", err instanceof Error ? err.message : err);
  }

  const deadline = Date.now() + AI_BUDGET_MS;
  let lastError: unknown = new Error("the AI answer could not be used");
  for (let attempt = 1; attempt <= AI_MAX_ATTEMPTS; attempt++) {
    const left = deadline - Date.now();
    if (attempt > 1 && left < AI_MIN_CALL_MS) break;

    let usage: ORUsage | undefined;
    let answer: InsightsAnswer | null = null;
    let failure: string | undefined;
    let final = false;
    try {
      const r = await orChat({
        trace: AI_TRACE,
        client,
        model,
        messages: [
          { role: "system", content: CHAT_REPORT_SYSTEM_PROMPT },
          { role: "user", content: prompt },
        ],
        jsonMode: true,
        temperature: AI_TEMPERATURE,
        maxTokens: AI_MAX_OUTPUT_TOKENS,
        timeoutMs: Math.max(AI_MIN_CALL_MS, Math.min(AI_CALL_TIMEOUT_MS, left)),
      });
      usage = r.usage;
      answer = readAnswer(r.text);
      if (!answer) {
        failure = `answer not usable (finish: ${r.finishReason ?? "-"})`;
        lastError = new Error(failure);
      }
    } catch (err) {
      // orChat attaches the usage to an "empty answer" error: that call is still billed.
      usage = (err as { usage?: ORUsage } | null)?.usage;
      failure = err instanceof Error ? err.message : String(err);
      lastError = err;
      // A refused request (bad request, key, permission) gives the same answer when asked again.
      final = /\b(400|401|403)\b/.test(failure) && !/\b429\b/.test(failure);
    }

    if (organizationId) {
      // AIJob.projectId points at an SEO project, so the LINE Tracking project goes in the summary.
      await logAIJob({
        organizationId,
        jobType: AI_JOB_TYPE,
        status: answer ? "SUCCESS" : "FAILED",
        modelProvider: "openrouter",
        modelName: model,
        tokenUsed: usage?.totalTokens,
        estimatedCost: usage?.costUsd,
        errorMessage: answer ? undefined : `AI: ${failure ?? "-"}`,
        createdById: staff.id,
        inputSummary: [
          `LINE Tracking project: ${project.name || "-"} (${project.id})`,
          `chat insights: ${info.periodLabel}`,
          `chats: ${info.conversations}, read by the AI: ${info.read}`,
          `request: ${prompt.length} characters, attempt ${attempt} of ${AI_MAX_ATTEMPTS}`,
        ].join("\n"),
      });
    } else {
      console.warn("[chat-insights] cost not recorded: no organization to book it to");
    }

    if (answer) return answer;
    if (final) break;
  }
  throw lastError;
}

async function analyseAndSave(
  projectId: string,
  project: InsightsProject,
  range: string,
  staff: ChatInsightsStaff,
): Promise<ChatReport> {
  const data = await loadChatData(projectId, range);
  const { conversations, stats } = data;
  if (conversations.length < MIN_CONVERSATIONS_FOR_AI) {
    throw new ChatInsightsError(
      `ช่วงเวลานี้มีแชทที่มีข้อความเพียง ${conversations.length} แชท น้อยเกินไปที่จะวิเคราะห์ (ต้องมีอย่างน้อย ${MIN_CONVERSATIONS_FOR_AI}) ลองเลือกช่วงเวลาที่ยาวขึ้น`,
    );
  }

  const periodLabel = chatPeriodLabel(data.range, data.fromDay, data.toDay);
  // The counted trend goes along, so the AI describes the direction from all chats and not
  // from the sample it reads.
  const { granularity } = resolveGranularity(null, data.toDay - data.fromDay + 1);
  const trend = outcomeTrend(conversations, buildBuckets(data.fromDay, data.toDay, granularity), granularity);
  const { prompt, included, sources: askedSources, pages: askedPages } = buildReportPrompt(sampleConversations(conversations), {
    projectName: project.name,
    businessType: project.businessType || null,
    periodLabel,
    stats,
    trend,
    trendUnit: GRANULARITY_UNIT[granularity],
    channels: channelStats(conversations),
    sources: SOURCE_KINDS.flatMap((kind) => sourceStats(conversations, kind)),
    pages: pageStats(conversations),
  });

  const answer = await askForReport(prompt, project, staff, {
    periodLabel,
    conversations: conversations.length,
    read: included.length,
  });

  // Every quote is checked against the real messages here; what does not match is dropped.
  const report = buildReport(answer, included, conversations, {
    generatedAt: new Date().toISOString(),
    generatedBy: staff.label,
    range: data.range,
    periodLabel,
    fromDay: data.fromDay,
    toDay: data.toDay,
  }, askedSources, askedPages);
  // Written without the run mark, which ends the lock.
  const configJson = JSON.stringify(report);
  await prisma.projectConnection.upsert({
    where: { projectId_type: { projectId, type: CHAT_INSIGHTS_TYPE } },
    create: { projectId, type: CHAT_INSIGHTS_TYPE, status: "NOT_CONNECTED", configJson },
    update: { configJson },
  });
  return report;
}
