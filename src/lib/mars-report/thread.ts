/** Mars Report: one conversation, as it is shown and as it is kept in the browser. */
import type { LanguageId } from "./language";
import type { OutputId, Proposal } from "./skills";
import type { ReportPlan, ReportTask, PreviousReport } from "./plan";
import type { ChatTurn, MarsReport, ReportPeriod, SourceId, SourceTarget, UsageInfo } from "./types";

export interface UserMsg { kind: "user"; id: string; text: string; sources: SourceId[] }
export interface TextMsg { kind: "text"; id: string; text: string; state: "streaming" | "done" | "error" | "stopped"; usage?: UsageInfo; cut?: boolean; citations?: { url: string; title: string }[];
  /** what the AI is searching the web for, while the answer has not started */
  searching?: string;
}
export interface ChooseMsg {
  kind: "choose";
  id: string;
  request: string;
  plan: ReportPlan;
  /** null = the user left this source out */
  choice: Partial<Record<SourceId, SourceTarget | null>>;
  done: boolean;
  outputs?: OutputId[];
  language?: LanguageId;
}
/** Files asked for in the chat, made from a finished report above it. No AI. */
export interface FilesMsg {
  kind: "files";
  id: string;
  /** the report message the files are made from */
  reportId: string;
  outputs: OutputId[];
  /** create them now; never kept after the page is closed */
  run?: boolean;
}
export type TaskState = { state: "loading" | "done" } | { state: "error"; error: string };
export interface ReportMsg {
  kind: "report";
  id: string;
  request: string;
  period: ReportPeriod;
  tasks: ReportTask[];
  states: Partial<Record<SourceId, TaskState>>;
  phase: "collect" | "plan" | "analyze" | "done" | "stopped" | "failed";
  report: MarsReport | null;
  /** things decided for the user: default period, sources left out */
  notes: string[];
  /** formats the user picked: before the plan in the chat bar, then on the plan card */
  outputs?: OutputId[];
  /** the plan shown before the analysis is written */
  proposal?: Proposal & { loading?: boolean };
  /** files to create now. A new id = create once; never kept after the page is closed */
  make?: { id: string; outputs: OutputId[] };
  /** what the user changed on the plan card; missing = the proposal as it is */
  draft?: { outputs?: OutputId[]; hidden?: string[]; focus?: string };
  language?: LanguageId;
  /** look for context on the web. Missing = yes */
  web?: boolean;
}
export type Msg = UserMsg | TextMsg | ChooseMsg | ReportMsg | FilesMsg;

export interface Thread { id: string; title: string; updatedAt: string; sources: SourceId[]; messages: Msg[] }
export interface ThreadMeta { id: string; title: string; updatedAt: string }

export function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** The plan that is waiting for the user, when no later report was made. */
export function openPlan(messages: Msg[]): ReportMsg | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.kind === "report") return m.phase === "plan" ? m : null;
  }
  return null;
}

/** One change on the plan card */
export type PlanChange = NonNullable<ReportMsg["draft"]> & Pick<ReportMsg, "language" | "web">;

export function changePlan(m: ReportMsg, { language, web, ...draft }: PlanChange): ReportMsg {
  return { ...m, draft: { ...m.draft, ...draft }, language: language ?? m.language, web: web ?? m.web };
}

/** What the plan card would start with: the user's changes over the proposal. */
export const planChoice = (m: ReportMsg) => ({
  outputs: m.draft?.outputs ?? (m.outputs?.length ? m.outputs : m.proposal?.outputs) ?? [],
  hidden: m.draft?.hidden ?? m.proposal?.hidden ?? [],
  focus: m.draft?.focus ?? m.proposal?.focus ?? "",
});

/** The latest finished report of the thread: follow-up questions are about this one. */
export function lastReport(messages: Msg[]): { index: number; msg: ReportMsg; report: MarsReport } | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.kind === "report" && m.report && m.phase !== "plan") return { index: i, msg: m, report: m.report };
  }
  return null;
}

export function previousOf(messages: Msg[]): PreviousReport | null {
  const last = lastReport(messages);
  if (!last) return null;
  return { tasks: last.report.results.map((r) => ({ source: r.source, target: r.target })), period: last.report.period, subject: last.report.subject };
}

/** Questions and answers since the latest report, the new question last. */
export function turnsSince(messages: Msg[], index: number): ChatTurn[] {
  const turns: ChatTurn[] = [];
  for (const m of messages.slice(index + 1)) {
    if (m.kind === "user") {
      // A question that got no answer is dropped, so that the roles keep alternating
      if (turns.length && turns[turns.length - 1].role === "user") turns.pop();
      turns.push({ role: "user", content: m.text });
    } else if (m.kind === "text" && m.text && m.state !== "error" && turns.length && turns[turns.length - 1].role === "user") {
      turns.push({ role: "assistant", content: m.text });
    }
  }
  // The server keeps the last 12: start on a question
  const cut = turns.slice(-11);
  return cut[0]?.role === "assistant" ? cut.slice(1) : cut;
}

/** What was running when the page was closed cannot continue after it is opened again. */
export function settle(t: Thread): Thread {
  return {
    ...t,
    messages: t.messages.map((m) => {
      if (m.kind === "text" && m.state === "streaming") return { ...m, state: "stopped" as const };
      if (m.kind === "files") return { ...m, run: undefined };
      if (m.kind === "report") {
        const phase = m.phase === "collect" || m.phase === "analyze" ? ("stopped" as const) : m.phase;
        return { ...m, phase, make: undefined, proposal: m.proposal && { ...m.proposal, loading: false } };
      }
      return m;
    }),
  };
}
