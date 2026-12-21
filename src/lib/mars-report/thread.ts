/** Mars Report: one conversation, as it is shown and as it is kept in the browser. */
import type { OutputId, Proposal } from "./skills";
import type { ReportPlan, ReportTask, PreviousReport } from "./plan";
import type { ChatTurn, MarsReport, ReportPeriod, SourceId, SourceTarget, UsageInfo } from "./types";

export interface UserMsg { kind: "user"; id: string; text: string; sources: SourceId[] }
export interface TextMsg { kind: "text"; id: string; text: string; state: "streaming" | "done" | "error" | "stopped"; usage?: UsageInfo; cut?: boolean }
export interface ChooseMsg {
  kind: "choose";
  id: string;
  request: string;
  plan: ReportPlan;
  /** null = the user left this source out */
  choice: Partial<Record<SourceId, SourceTarget | null>>;
  done: boolean;
  outputs?: OutputId[];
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
}
export type Msg = UserMsg | TextMsg | ChooseMsg | ReportMsg;

export interface Thread { id: string; title: string; updatedAt: string; sources: SourceId[]; messages: Msg[] }
export interface ThreadMeta { id: string; title: string; updatedAt: string }

export function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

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
      if (m.kind === "report") {
        const phase = m.phase === "collect" || m.phase === "analyze" ? ("stopped" as const) : m.phase;
        return { ...m, phase, make: undefined, proposal: m.proposal && { ...m.proposal, loading: false } };
      }
      return m;
    }),
  };
}
