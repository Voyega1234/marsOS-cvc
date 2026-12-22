"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { History, SquarePen } from "lucide-react";
import { toast } from "sonner";
import { fmtThb } from "@/lib/ai-cost-format";
import { askAboutReport, fetchAnalysis, fetchModels, fetchOutside, fetchPlan, fetchSource, fetchTargets } from "@/lib/mars-report/client";
import { deleteThread, listThreads, loadThread, saveThread } from "@/lib/mars-report/history";
import { readIntent, type Intent } from "@/lib/mars-report/intent";
import { DEFAULT_LANGUAGE, languageById, type LanguageId } from "@/lib/mars-report/language";
import { subjectOf } from "@/lib/mars-report/match";
import { projectOptions, withProject, type ReportPlan, type ReportTask } from "@/lib/mars-report/plan";
import { outlineOf, outputById, ruleProposal, type OutputId } from "@/lib/mars-report/skills";
import { SOURCES } from "@/lib/mars-report/sources";
import { changePlan, lastReport, newId, openPlan, planChoice, settle, turnsSince, type ChooseMsg, type Msg, type PlanChange, type ReportMsg, type TextMsg, type Thread, type ThreadMeta } from "@/lib/mars-report/thread";
import { DEFAULT_REPORT_MODEL, SOURCE_IDS, type MarsReport, type ReportModelsResponse, type SourceId, type SourceResult, type SourceTarget, type SourceTargets } from "@/lib/mars-report/types";
import { cn } from "@/lib/utils";
import { ProjectChooser, SourceChooser } from "./ChooseCard";
import { Composer, type ComposerHandle } from "./Composer";
import { HistoryPanel } from "./HistoryPanel";
import { ReportCard } from "./ReportCard";
import { ReportFiles } from "./ReportFiles";
import { preloadSections } from "./ReportView";
import { SourceIcon } from "./SourceIcon";

const MODEL_KEY = "mars-report-model";
const EXAMPLES: { text: string; sources: SourceId[] }[] = [
  { text: "ทำรายงานเดือนที่แล้ว", sources: ["brand-radar"] },
  { text: "ทำรายงานเดือนที่แล้ว", sources: ["gsc", "articles"] },
  { text: "ทำรายงาน 3 เดือนล่าสุด", sources: ["backlinks"] },
  { text: "ทำรายงาน 30 วันล่าสุด", sources: ["website-monitor"] },
];

/** How long a finished analysis waits for the web search and the code of the charts, so that everything appears at once */
const WAIT_MS = 45_000;
const within = <T,>(job: Promise<T>, ms: number): Promise<T | null> => Promise.race([job.catch(() => null), new Promise<null>((done) => setTimeout(() => done(null), ms))]);

const isAbort = (e: unknown) => (e as { name?: string } | null)?.name === "AbortError";
const errorText = (e: unknown) => (e instanceof Error ? e.message : "เกิดข้อผิดพลาด ลองใหม่อีกครั้ง");
const emptyThread = (): Thread => ({ id: newId(), title: "", updatedAt: "", sources: [], messages: [] });

/** The answer of the AI: paragraphs and "- " lists only */
function Answer({ text }: { text: string }) {
  const blocks = text.replace(/\*\*/g, "").split(/\n{2,}/).map((b) => b.split("\n").filter((l) => l.trim()));
  return (
    <div className="space-y-3 text-[15px] leading-8 text-gray-700">
      {blocks.filter((b) => b.length).map((lines, i) => {
        const items: { list: boolean; lines: string[] }[] = [];
        for (const l of lines) {
          const list = /^\s*[-•]\s+/.test(l);
          const last = items[items.length - 1];
          if (last?.list === list) last.lines.push(l);
          else items.push({ list, lines: [l] });
        }
        return items.map((x, j) => x.list
          ? <ul key={`${i}-${j}`} className="list-disc space-y-1 pl-6">{x.lines.map((l, k) => <li key={k}>{l.replace(/^\s*[-•]\s+/, "")}</li>)}</ul>
          : <p key={`${i}-${j}`} className="whitespace-pre-line">{x.lines.join("\n")}</p>);
      })}
    </div>
  );
}

export function MarsReportClient({ userId }: { userId: string }) {
  const [lists, setLists] = useState<SourceTargets[] | null>(null);
  const [listError, setListError] = useState("");
  const [models, setModels] = useState<ReportModelsResponse | null>(null);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [model, setModel] = useState(DEFAULT_REPORT_MODEL);
  const [thread, setThread] = useState<Thread>(emptyThread);
  const [text, setText] = useState("");
  const [sources, setSources] = useState<SourceId[]>([]);
  const [outputs, setOutputs] = useState<OutputId[]>([]);
  const [language, setLanguage] = useState<LanguageId | null>(null);
  const [busy, setBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [threads, setThreads] = useState<ThreadMeta[]>([]);
  const job = useRef<AbortController | null>(null);
  const saved = useRef<Thread | null>(null);
  const latest = useRef(thread);
  latest.current = thread;
  const composer = useRef<ComposerHandle>(null);
  const messages = thread.messages;
  // What the Report button and the next message are about: the plan that waits, else the latest report
  const waiting = openPlan(messages);
  const above = waiting ?? lastReport(messages)?.msg ?? null;
  const current = above ? above.language ?? above.report?.language ?? DEFAULT_LANGUAGE : undefined;

  const loadLists = useCallback(() => {
    setListError("");
    fetchTargets().then(setLists, (e) => setListError(errorText(e)));
  }, []);
  useEffect(() => {
    loadLists();
    const mine = localStorage.getItem(MODEL_KEY);
    if (mine) setModel(mine);
    fetchModels().then((m) => {
      setModels(m);
      const known = m.providers?.some((p) => p.models.some((x) => x.id === mine));
      if (!mine || (m.providers && !known)) setModel(m.defaultModel);
    }, () => setModels({ providers: null, defaultModel: DEFAULT_REPORT_MODEL })).finally(() => setModelsLoading(false));
    return () => job.current?.abort();
  }, [loadLists]);
  useEffect(() => { listThreads(userId).then(setThreads); }, [userId]);

  // Saved when nothing is running: a report in progress is not worth keeping
  useEffect(() => {
    if (busy || !thread.messages.length || saved.current === thread) return;
    const timer = setTimeout(() => {
      saved.current = thread;
      saveThread(userId, thread).then((ok) => { if (ok) listThreads(userId).then(setThreads); });
    }, 600);
    return () => clearTimeout(timer);
  }, [thread, busy, userId]);

  const patch = useCallback(<K extends Msg["kind"]>(kind: K, id: string, fn: (m: Extract<Msg, { kind: K }>) => Msg) => {
    setThread((t) => ({ ...t, updatedAt: new Date().toISOString(), messages: t.messages.map((m) => (m.id === id && m.kind === kind ? fn(m as Extract<Msg, { kind: K }>) : m)) }));
  }, []);
  const add = useCallback((...more: Msg[]) => {
    setThread((t) => {
      const first = more.find((m) => m.kind === "user");
      return { ...t, title: t.title || (first?.kind === "user" ? first.text.slice(0, 80) : ""), updatedAt: new Date().toISOString(), messages: [...t.messages, ...more] };
    });
  }, []);
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (last) document.getElementById(`msg-${last.id}`)?.scrollIntoView({ block: "start", behavior: "smooth" });
    // Only when a message is added, not while one is being written
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length, thread.id]);

  /** One job at a time; `run` only ends its own */
  const run = useCallback(async (work: (signal: AbortSignal) => Promise<void>) => {
    job.current?.abort();
    const mine = new AbortController();
    job.current = mine;
    setBusy(true);
    try {
      await work(mine.signal);
    } finally {
      if (job.current === mine) {
        job.current = null;
        setBusy(false);
      }
    }
  }, []);

  const analyze = useCallback(async (id: string, before: MarsReport, signal: AbortSignal, web: boolean) => {
    let report = before;
    if (report.results.every((r) => r.empty)) {
      patch("report", id, (m) => ({ ...m, phase: "done", report: { ...report, analysisError: "ไม่มีข้อมูลในช่วงนี้ จึงไม่เรียก AI" } }));
      return;
    }
    patch("report", id, (m) => ({ ...m, phase: "analyze", report }));
    // What the web says is extra: the report does not fail or wait long because of it
    const charts = preloadSections(report);
    const outside = web && !report.outside ? fetchOutside(report, model, signal) : null;
    outside?.catch(() => {});
    try {
      const { analysis, usage } = await fetchAnalysis(report, model, signal);
      const [found] = await Promise.all([outside && within(outside, WAIT_MS), within(charts, WAIT_MS)]);
      if (found) report = { ...report, outside: found.notes };
      const cost = found ? { ...usage, costUsd: usage.costUsd + found.costUsd } : usage;
      patch("report", id, (m) => ({ ...m, phase: "done", report: { ...report, analysis, usage: cost, analysisError: undefined } }));
    } catch (e) {
      // An analysis that was there before stays
      patch("report", id, (m) => ({ ...m, phase: "done", report: { ...report, analysisError: isAbort(e) ? "หยุดการเขียนบทวิเคราะห์แล้ว" : `เขียนบทวิเคราะห์ไม่สำเร็จ: ${errorText(e)}` } }));
      if (report.analysis && !isAbort(e)) toast.error("เขียนบทวิเคราะห์ใหม่ไม่สำเร็จ", { description: errorText(e) });
    }
  }, [model, patch]);

  const collect = useCallback((msg: ReportMsg) => run(async (signal) => {
    const results: Partial<Record<SourceId, SourceResult>> = {};
    await Promise.all(msg.tasks.map(async (t) => {
      try {
        results[t.source] = await fetchSource(t, msg.period, signal);
        patch("report", msg.id, (m) => ({ ...m, states: { ...m.states, [t.source]: { state: "done" } } }));
      } catch (e) {
        if (!isAbort(e)) patch("report", msg.id, (m) => ({ ...m, states: { ...m.states, [t.source]: { state: "error", error: errorText(e) } } }));
      }
    }));
    if (signal.aborted) {
      patch("report", msg.id, (m) => ({ ...m, phase: "stopped" }));
      return;
    }
    const ordered = SOURCE_IDS.flatMap((s) => results[s] ?? []);
    if (!ordered.length) {
      patch("report", msg.id, (m) => ({ ...m, phase: "failed" }));
      return;
    }
    const report: MarsReport = { id: newId(), createdAt: new Date().toISOString(), request: msg.request, period: msg.period, subject: subjectOf(msg.tasks.map((t) => t.target)), results: ordered, analysis: null, language: msg.language };
    if (ordered.every((r) => r.empty)) {
      await analyze(msg.id, report, signal, false);
      return;
    }
    // The plan can be used at once; the AI's own proposal replaces it when it arrives
    patch("report", msg.id, (m) => ({ ...m, phase: "plan", report, proposal: { ...ruleProposal(msg.request), loading: true } }));
    const better = await fetchPlan(report, model, signal).catch(() => null);
    patch("report", msg.id, (m) => (m.phase === "plan" && m.proposal ? { ...m, proposal: { ...(better ?? m.proposal), loading: false } } : m));
  }), [analyze, model, patch, run]);

  function start(plan: ReportPlan, request: string, tasks: ReportTask[], before: Msg[] = [], wanted: OutputId[] = [], lang?: LanguageId) {
    if (!tasks.length) {
      const why = plan.skipped.map((s) => `${SOURCES[s.source].label}: ${s.reason}`).join("\n");
      add(...before, { kind: "text", id: newId(), state: "error", text: why || "ไม่มีข้อมูลที่ตรงกับคำสั่งนี้ ลองระบุชื่อโปรเจกต์ หรือเลือกแหล่งข้อมูลด้วย @" });
      return;
    }
    const msg: ReportMsg = {
      kind: "report", id: newId(), request, period: plan.period, tasks, states: {}, phase: "collect", report: null, outputs: wanted, language: lang,
      notes: [
        ...(plan.explicitPeriod ? [] : [`ไม่ได้ระบุช่วงเวลา จึงใช้ ${plan.period.label}`]),
        ...plan.skipped.map((s) => `ไม่รวม ${SOURCES[s.source].label}: ${s.reason}`),
      ],
    };
    add(...before, msg);
    void collect(msg);
  }

  /** Ask for what is missing, otherwise make the report */
  function proceed(plan: ReportPlan, request: string, before: Msg[] = [], wanted: OutputId[] = [], lang?: LanguageId) {
    if (plan.needProject || plan.open.length) add(...before, { kind: "choose", id: newId(), request, plan, choice: {}, done: false, outputs: wanted, language: lang });
    else start(plan, request, plan.tasks, before, wanted, lang);
  }

  async function answer(ask: Msg[], before: Msg[]) {
    // The data of a plan that has not started can be asked about too
    const waiting = openPlan(before);
    const last = waiting?.report ? { index: before.indexOf(waiting), report: waiting.report } : lastReport(before);
    if (!last) return;
    const reply: TextMsg = { kind: "text", id: newId(), text: "", state: "streaming" };
    add(...ask, reply);
    await run(async (signal) => {
      try {
        const r = await askAboutReport({ report: last.report, messages: turnsSince([...before, ...ask], last.index), model, signal, onText: (t) => patch("text", reply.id, (m) => ({ ...m, text: t })), onSearch: (q) => patch("text", reply.id, (m) => ({ ...m, text: "", searching: q.site ? `${q.query} (${q.site})` : q.query })) });
        patch("text", reply.id, (m) => ({ ...m, text: r.text, state: "done", usage: r.usage, cut: r.cut, citations: r.citations }));
      } catch (e) {
        patch("text", reply.id, (m) => (isAbort(e) ? { ...m, state: "stopped" } : { ...m, state: "error", text: m.text ? `${m.text}\n\n${errorText(e)}` : errorText(e) }));
      }
    });
  }

  /** Everything that needs no more questions: an accepted plan, files, another language */
  function act(intent: Intent, said: Msg, request: string) {
    if (intent.do === "report") return proceed(intent.plan, request, [said], outputs, intent.language);
    if (intent.do === "answer") return void answer([said], messages);
    if (intent.do === "start") {
      // The plan moves below the message that accepted it, so that the report appears where the user is reading
      const plan = changePlan(intent.on, { ...(intent.outputs && { outputs: intent.outputs }), language: intent.language });
      moveDown(plan, said);
      return begin(plan);
    }
    if (intent.do === "language") {
      return moveDown(changePlan(intent.on, { language: intent.language }), said, { kind: "text", id: newId(), state: "done", text: `ตั้งภาษาของรายงานเป็น ${languageById(intent.language).label} แล้ว กดเริ่มทำรายงานได้เลย` });
    }
    if (intent.do === "rewrite") {
      const from = intent.on;
      const report: MarsReport = { ...from.report!, id: newId(), createdAt: new Date().toISOString(), language: intent.language, analysis: null, analysisError: undefined, usage: undefined, outside: undefined };
      const copy: ReportMsg = { ...from, id: newId(), report, phase: "analyze", language: intent.language, outputs: intent.outputs, make: intent.outputs.length ? { id: newId(), outputs: intent.outputs } : undefined };
      add(said, copy);
      return void run((signal) => analyze(copy.id, report, signal, copy.web !== false));
    }
    const files: Msg = { kind: "files", id: newId(), reportId: intent.on.id, outputs: intent.outputs, run: true };
    if (intent.answer) void answer([said, files], messages);
    else add(said, files);
  }
  function moveDown(plan: ReportMsg, ...above: Msg[]) {
    setThread((t) => ({ ...t, updatedAt: new Date().toISOString(), messages: [...t.messages.filter((m) => m.id !== plan.id), ...above, plan] }));
  }
  function clear() {
    setText("");
    setSources([]);
    setOutputs([]);
    setLanguage(null);
  }

  function send() {
    const request = text.trim();
    if (!request || !lists || busy) return;
    const intent = readIntent({ text: request, sources, outputs, language, messages, lists });
    act(intent, { kind: "user", id: newId(), text: request, sources }, request);
    clear();
  }

  /** "สร้างเลย" on the Report button: no text is needed */
  function make() {
    if (busy || !above) return;
    const lang = language && language !== current ? language : null;
    const said: Msg = { kind: "user", id: newId(), sources: [], text: `สร้างรายงาน${outputs.length ? `เป็น ${outputs.map((id) => outputById(id).label).join(", ")}` : ""}${lang ? ` ภาษา ${languageById(lang).label}` : ""}` };
    const intent: Intent = waiting ? { do: "start", on: waiting, outputs: outputs.length ? outputs : undefined, language: lang ?? undefined }
      : lang ? { do: "rewrite", on: above, outputs: outputs.length ? outputs : above.outputs ?? [], language: lang }
      : { do: "files", on: above, outputs, answer: false };
    act(intent, said, said.text);
    setOutputs([]);
    setLanguage(null);
  }

  function pickProject(m: ChooseMsg, project: SourceTarget) {
    if (busy || !lists) return;
    const plan = withProject(m.plan, project, lists);
    patch("choose", m.id, (x) => ({ ...x, done: true }));
    proceed(plan, m.request, [{ kind: "user", id: newId(), text: project.name, sources: [] }], m.outputs, m.language);
  }
  function pickSources(m: ChooseMsg, choice: ChooseMsg["choice"]) {
    if (busy) return;
    const chosen = m.plan.open.flatMap((o) => { const target = choice[o.source]; return target ? [{ source: o.source, target }] : []; });
    patch("choose", m.id, (x) => ({ ...x, choice, done: true }));
    const tasks = [...m.plan.tasks, ...chosen].sort((a, b) => SOURCE_IDS.indexOf(a.source) - SOURCE_IDS.indexOf(b.source));
    start(m.plan, m.request, tasks, [], m.outputs, m.language);
  }

  const onAnalyze = useCallback((id: string) => {
    const m = latest.current.messages.find((x) => x.id === id);
    if (m?.kind === "report" && m.report) void run((signal) => analyze(id, m.report!, signal, m.web !== false));
  }, [analyze, run]);
  const begin = useCallback((m: ReportMsg) => {
    if (!m.report || m.phase !== "plan") return;
    const choice = planChoice(m);
    // A source with every slide unticked is not part of the report, so the AI does not read it either
    const groups = outlineOf(m.report);
    const results = m.report.results.filter((r, i) => r.empty || groups[i].items.some((x) => !choice.hidden.includes(x.id)));
    const report: MarsReport = { ...m.report, results, hidden: choice.hidden, focus: choice.focus.trim() || undefined, language: m.language };
    patch("report", m.id, (x) => ({ ...x, outputs: choice.outputs, make: { id: newId(), outputs: choice.outputs } }));
    void run((signal) => analyze(m.id, report, signal, m.web !== false));
  }, [analyze, patch, run]);
  const onStart = useCallback((id: string) => {
    const m = latest.current.messages.find((x) => x.id === id);
    if (m?.kind === "report") begin(m);
  }, [begin]);
  const onDraft = useCallback((id: string, change: PlanChange) => patch("report", id, (m) => changePlan(m, change)), [patch]);
  const onRerun = useCallback((id: string) => {
    const m = latest.current.messages.find((x) => x.id === id);
    if (m?.kind !== "report") return;
    const again: ReportMsg = { ...m, states: {}, phase: "collect", report: null, proposal: undefined, make: undefined };
    patch("report", id, () => again);
    void collect(again);
  }, [collect, patch]);

  function show(t: Thread) {
    job.current?.abort();
    job.current = null;
    setBusy(false);
    saved.current = t;
    setThread(t);
    setText("");
    setSources([]);
    setOutputs([]);
    setLanguage(null);
    setHistoryOpen(false);
    requestAnimationFrame(() => composer.current?.focus());
  }
  async function openThread(id: string) {
    const t = await loadThread(userId, id);
    if (t) show(settle(t));
    else toast.error("เปิดรายงานนี้ไม่ได้");
  }
  async function removeThread(id: string) {
    if (id === thread.id) show(emptyThread());
    await deleteThread(userId, id);
    setThreads(await listThreads(userId));
  }

  const projects = useMemo(() => new Map<string, SourceTarget[]>(), [lists]); // eslint-disable-line react-hooks/exhaustive-deps
  function optionsFor(picked: SourceId[]) {
    const key = picked.join();
    const known = projects.get(key) ?? projectOptions(lists ?? [], picked);
    projects.set(key, known);
    return known;
  }

  const price = useMemo(() => models?.providers?.flatMap((p) => p.models).find((x) => x.id === model) ?? null, [models, model]);

  const box = (menuBelow: boolean) => (
    <>
      {listError && <p role="alert" className="mb-2 px-3 text-sm text-red-700">{listError} <button type="button" className="font-medium underline" onClick={loadLists}>ลองใหม่</button></p>}
      <Composer
        ref={composer} text={text} onText={setText} sources={sources} onSources={setSources} outputs={outputs} onOutputs={setOutputs}
        language={language} onLanguage={setLanguage} current={current} onMake={above ? make : null} lists={lists}
        providers={models?.providers ?? null} modelsLoading={modelsLoading} model={model}
        onModel={(id) => { setModel(id); localStorage.setItem(MODEL_KEY, id); }}
        busy={busy} onSend={send} onStop={() => job.current?.abort()} menuBelow={menuBelow}
        placeholder={waiting ? "ถามจากข้อมูลนี้ หรือพิมพ์ เริ่มเลย" : above ? "ถามต่อ หรือพิมพ์ ทำเป็น PDF" : "พิมพ์ @ แล้วบอกรายงานที่ต้องการ"}
      />
    </>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-end gap-1 px-3 pt-3 sm:px-4 md:px-6">
        {messages.length > 0 && <button type="button" onClick={() => show(emptyThread())} className="flex h-9 items-center gap-2 rounded-full px-3 text-sm text-gray-600 hover:bg-accent hover:text-accent-foreground"><SquarePen aria-hidden className="size-4" />แชตใหม่</button>}
        <button type="button" onClick={() => setHistoryOpen(true)} className="flex h-9 items-center gap-2 rounded-full px-3 text-sm text-gray-600 hover:bg-accent hover:text-accent-foreground"><History aria-hidden className="size-4" />ประวัติ</button>
      </div>

      {messages.length === 0 ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-10 sm:px-4">
          <div className="mx-auto my-auto w-full max-w-3xl pb-[12svh]">
            <h1 className="mb-7 text-center text-3xl font-semibold text-brand-navy md:text-4xl">Mars Report</h1>
            {box(true)}
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {EXAMPLES.map((x) => (
                <button key={x.sources.join()} type="button" onClick={() => { setSources(x.sources); setText(`${x.text}ของ `); composer.current?.focus(); }} className="glass flex items-center gap-2 rounded-full px-3.5 py-2 text-sm text-gray-700 hover:text-brand-navy">
                  <SourceIcon source={x.sources[0]} className="size-4 text-brand-blue" />{x.sources.map((s) => SOURCES[s].label).join(" + ")}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 sm:px-4 md:px-6">
            <div className="mx-auto w-full max-w-6xl space-y-7 pb-16 pt-4">
              {messages.map((m, i) => (
                // The room below the newest answer lets its question scroll to the top, so the whole answer stays above the chat bar
                <div key={m.id} id={`msg-${m.id}`} className={cn("scroll-mt-4", (m.kind === "text" || m.kind === "files") && i === messages.length - 1 && "min-h-[calc(100dvh-26rem)]")}>
                  {m.kind === "user" && (
                    <div className="mx-auto flex max-w-3xl flex-col items-end gap-1.5">
                      {m.sources.length > 0 && <p className="flex flex-wrap justify-end gap-x-3 gap-y-1 text-xs text-gray-500">{m.sources.map((s) => <span key={s} className="flex items-center gap-1"><SourceIcon source={s} className="size-3.5" />{SOURCES[s].label}</span>)}</p>}
                      <p className="max-w-[85%] whitespace-pre-wrap break-words rounded-3xl rounded-br-lg bg-accent px-4 py-2.5 text-[15px] leading-7 text-brand-navy">{m.text}</p>
                    </div>
                  )}
                  {m.kind === "text" && (
                    <div className="mx-auto max-w-3xl">
                      {m.state === "error" ? <p role="alert" className="whitespace-pre-line text-[15px] leading-7 text-red-700">{m.text}</p> : m.text ? <Answer text={m.text} /> : m.state === "streaming" ? <p className="animate-pulse text-[15px] text-gray-500 motion-reduce:animate-none">{m.searching ? `กำลังค้นข้อมูลภายนอก: ${m.searching}` : "กำลังอ่านรายงาน"}</p> : null}
                      {m.state === "stopped" && <p className="mt-2 text-sm text-gray-500">หยุดแล้ว</p>}
                      {!!m.citations?.length && (
                        <div className="mt-4 text-sm">
                          <p className="font-medium text-brand-navy">ที่มาจากภายนอก</p>
                          <ul className="mt-1 space-y-1">{m.citations.map((c) => <li key={c.url} className="truncate"><a href={c.url} target="_blank" rel="noopener noreferrer" className="text-brand-blue hover:underline">{c.title || c.url}</a></li>)}</ul>
                        </div>
                      )}
                      {m.cut && <p className="mt-2 text-sm text-amber-700">คำตอบยาวเกินกำหนด จึงถูกตัดตอนท้าย</p>}
                      {m.usage && <p className="mt-2 text-xs text-gray-500">{m.usage.model} ค่า AI {fmtThb(m.usage.costUsd)}</p>}
                    </div>
                  )}
                  {m.kind === "choose" && (
                    <div className="mx-auto max-w-3xl">
                      {m.done ? <p className="text-sm text-gray-500">{m.plan.needProject ? "เลือกโปรเจกต์แล้ว" : m.plan.open.map((o) => `${SOURCES[o.source].label}: ${m.choice[o.source]?.name ?? "ข้าม"}`).join(", ")}</p>
                        : <fieldset disabled={busy} className={cn(busy && "opacity-60")}>{m.plan.needProject ? <ProjectChooser options={optionsFor(m.plan.picked)} onPick={(t) => pickProject(m, t)} /> : <SourceChooser open={m.plan.open} onDone={(c) => pickSources(m, c)} />}</fieldset>}
                    </div>
                  )}
                  {m.kind === "report" && <div className={cn((!m.report || m.phase === "plan" || (m.phase === "analyze" && !m.report.analysis)) && "mx-auto max-w-3xl")}><ReportCard msg={m} busy={busy} model={price} onDraft={onDraft} onStart={onStart} onAnalyze={onAnalyze} onRerun={onRerun} /></div>}
                  {m.kind === "files" && (() => {
                    const from = messages.find((x): x is ReportMsg => x.kind === "report" && x.id === m.reportId);
                    return from && <div className="mx-auto max-w-3xl"><ReportFiles msg={from} outputs={m.outputs} run={m.run ? m.id : undefined} busy={busy} onAnalyze={onAnalyze} /></div>;
                  })()}
                </div>
              ))}
            </div>
          </div>
          <div className="mx-auto w-full max-w-3xl shrink-0 px-3 pb-3 pt-2 sm:px-4 md:pb-5">{box(false)}</div>
        </>
      )}
      <HistoryPanel open={historyOpen} onOpenChange={setHistoryOpen} threads={threads} currentId={thread.id} onOpen={openThread} onDelete={removeThread} />
    </div>
  );
}
