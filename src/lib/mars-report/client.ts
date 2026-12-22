/** Mars Report: calls to the module's own API, for the browser. Every failure is an Error with a Thai message. */
import { writtenBlocksOf } from "./blocks";
import type { ReportTask } from "./plan";
import { outlineIds, outlineOf, parseProposal, type Proposal } from "./skills";
import type { ChatTurn, MarsReport, OutsideNote, ReportAnalysis, ReportModelsResponse, ReportPeriod, SourceResult, SourceTargets, UsageInfo } from "./types";

async function failure(res: Response): Promise<Error> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  if (typeof body?.error === "string") return new Error(body.error);
  return new Error(res.status === 413 ? "ข้อมูลมากเกินไป ลองเลือกแหล่งข้อมูลให้น้อยลง" : `ระบบตอบกลับผิดพลาด (${res.status})`);
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/mars-report/${path}`, init).catch((e: Error) => {
    if (e.name === "AbortError") throw e;
    throw new Error("เชื่อมต่อระบบไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่");
  });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as T;
}

const post = (body: unknown, signal?: AbortSignal): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });

export const fetchTargets = () => call<{ sources: SourceTargets[] }>("targets", { cache: "no-store" }).then((r) => r.sources);
export const fetchModels = () => call<ReportModelsResponse>("models");
export const fetchSource = (t: ReportTask, period: ReportPeriod, signal: AbortSignal) =>
  call<SourceResult>("source", post({ source: t.source, targetId: t.target.id, period }, signal));

/** What the AI is given: the digest of each source, never the full tables */
function aiInput(r: Pick<MarsReport, "request" | "subject" | "period" | "results" | "hidden" | "focus" | "language">) {
  return {
    request: r.request,
    focus: r.focus || undefined,
    subject: r.subject,
    period: r.period,
    language: r.language,
    sources: r.results.map((x) => ({ source: x.source, target: x.target.name, domain: x.target.domain, empty: x.empty, emptyReason: x.emptyReason, facts: x.facts, notes: x.notes, blocks: writtenBlocksOf(x).map((b) => b.id).filter((id) => !r.hidden?.includes(id)) })),
  };
}

export const fetchAnalysis = (r: MarsReport, model: string, signal: AbortSignal) =>
  call<{ analysis: ReportAnalysis; usage: UsageInfo }>("analyze", post({ ...aiInput(r), model }, signal));

/** Context from the web for the same report. */
export const fetchOutside = (r: MarsReport, model: string, signal: AbortSignal) =>
  call<{ notes: OutsideNote[]; costUsd: number }>("outside", post({ ...aiInput(r), model }, signal));

/** The AI's plan for a report whose data is ready. Only the request and the slide names are sent. null = keep the rule plan. */
export async function fetchPlan(r: MarsReport, model: string, signal: AbortSignal): Promise<Proposal | null> {
  const outline = outlineOf(r).map((g) => ({ source: g.source, items: g.items }));
  const { text } = await call<{ text: string }>("plan", post({ request: r.request, subject: r.subject, period: r.period.label, language: r.language, outline, model }, signal));
  return parseProposal(text, r.request, outlineIds(r));
}

interface ChatEnd { usage?: UsageInfo; cut: boolean; citations?: { url: string; title: string }[] }
/** The AI decided to search the web for this question */
export interface ChatSearch { query: string; site?: string }

/** A question about a finished report; `onText` receives the answer so far. */
export async function askAboutReport(
  o: { report: MarsReport; messages: ChatTurn[]; model: string; signal: AbortSignal; onText: (text: string) => void; onSearch?: (search: ChatSearch) => void },
): Promise<{ text: string } & ChatEnd> {
  const res = await fetch("/api/mars-report/chat", post({ report: aiInput(o.report), analysis: o.report.analysis, messages: o.messages, model: o.model }, o.signal));
  if (!res.ok || !res.body) throw await failure(res);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let end: ChatEnd | null = null;
  const line = (raw: string) => {
    if (!raw.trim()) return;
    const m = JSON.parse(raw) as { d?: string; search?: ChatSearch; done?: UsageInfo; cut?: boolean; citations?: ChatEnd["citations"]; error?: string };
    if (m.error) throw new Error(m.error);
    // The answer starts again after the search: what came before it was not the answer
    if (m.search) {
      text = "";
      o.onSearch?.(m.search);
    }
    if (m.d) o.onText((text += m.d));
    if (m.done) end = { usage: m.done, cut: m.cut === true, citations: m.citations?.length ? m.citations : undefined };
  };
  for (;;) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split("\n");
    buffer = done ? "" : lines.pop() ?? "";
    lines.forEach(line);
    if (done) break;
  }
  const finished = end as ChatEnd | null;
  if (!finished) throw new Error("การเชื่อมต่อขาดก่อนตอบจบ ลองถามใหม่");
  return { text, ...finished };
}
