/**
 * Mars Report: turns a typed sentence and the chosen sources into "what to read": which target of each source, which
 * days, and what the user still has to pick. No AI and no network, runs in the browser.
 */
import { hostKey, matchAll, normName } from "./match";
import { parsePeriod } from "./period";
import { extractMentions } from "./sources";
import { SOURCE_IDS, type ReportPeriod, type SourceId, type SourceTarget, type SourceTargets } from "./types";

export interface ReportTask { source: SourceId; target: SourceTarget }
export interface OpenSource { source: SourceId; options: SourceTarget[] }

export interface ReportPlan {
  /** the request without "@source" */
  rest: string;
  period: ReportPeriod;
  /** false = no period in the sentence, last month is used */
  explicitPeriod: boolean;
  /** sources the user chose (chips and "@" in the text); empty = the system decides */
  picked: SourceId[];
  tasks: ReportTask[];
  /** sources with several possible targets, the user chooses */
  open: OpenSource[];
  /** chosen sources that have nothing to report on */
  skipped: { source: SourceId; reason: string }[];
  /** no project named and none to continue with: ask for the project first */
  needProject: boolean;
}

/** What the previous report of the thread was made from */
export interface PreviousReport { tasks: ReportTask[]; period: ReportPeriod; subject: string }

export interface PlanInput {
  text: string;
  chips: SourceId[];
  lists: SourceTargets[];
  previous?: PreviousReport | null;
  today?: string;
}

const inOrder = (ids: SourceId[]): SourceId[] => SOURCE_IDS.filter((id) => ids.includes(id));

function resolve(text: string, picked: SourceId[], lists: SourceTargets[]): { tasks: ReportTask[]; open: OpenSource[]; found: boolean } {
  // Matched over every source, because a website found in one source also finds the same customer in the others.
  const all = matchAll(text, lists);
  const scoped = picked.length ? all.filter((m) => picked.includes(m.source)) : all;
  const tasks: ReportTask[] = [];
  const open: OpenSource[] = [];
  for (const m of scoped) {
    if (m.matches.length === 1) tasks.push({ source: m.source, target: m.matches[0] });
    else if (m.matches.length > 1) open.push({ source: m.source, options: m.matches });
    else if (picked.length) {
      const targets = lists.find((l) => l.source === m.source)?.targets ?? [];
      if (targets.length) open.push({ source: m.source, options: targets });
    }
  }
  return { tasks, open, found: all.some((m) => m.matches.length > 0) };
}

export function buildPlan({ text, chips, lists, previous, today }: PlanInput): ReportPlan {
  const { sources: mentioned, rest } = extractMentions(text);
  const picked = inOrder([...chips, ...mentioned]);
  const { period, explicit } = parsePeriod(rest, today);
  const skipped = picked.flatMap((source) => {
    const l = lists.find((x) => x.source === source);
    if (l?.error) return [{ source, reason: l.error }];
    return l && l.targets.length ? [] : [{ source, reason: "ยังไม่มีรายการให้ทำรายงาน" }];
  });
  const base = { rest, period, explicitPeriod: explicit, picked, skipped };

  let { tasks, open, found } = resolve(rest, picked, lists);
  if (!found && previous) {
    // "ขอเดือนตุลาคมด้วย": same project as the report above it
    const scope = picked.length ? picked : previous.tasks.map((t) => t.source);
    const kept = previous.tasks.filter((t) => scope.includes(t.source));
    const added = scope.filter((s) => !kept.some((t) => t.source === s));
    const seed = [previous.subject, ...previous.tasks.map((t) => hostKey(t.target.domain))].filter(Boolean).join(" ");
    const more = added.length ? resolve(seed, added, lists) : { tasks: [], open: [] };
    tasks = [...kept, ...more.tasks];
    open = more.open;
    found = true;
  }
  const readable = !picked.length || skipped.length < picked.length;
  if (!found) return { ...base, tasks: [], open: [], needProject: readable };
  const order = (a: { source: SourceId }, b: { source: SourceId }) => SOURCE_IDS.indexOf(a.source) - SOURCE_IDS.indexOf(b.source);
  return { ...base, tasks: [...tasks].sort(order), open: [...open].sort(order), needProject: false };
}

/** After the user picked a project by name: the same request, for that project. */
export function withProject(plan: ReportPlan, project: SourceTarget, lists: SourceTargets[]): ReportPlan {
  const { tasks, open } = resolve([project.name, hostKey(project.domain)].filter(Boolean).join(" "), plan.picked, lists);
  return { ...plan, tasks, open, needProject: false };
}

/** Every project of the chosen sources once, for the "which project" question. */
export function projectOptions(lists: SourceTargets[], picked: SourceId[]): SourceTarget[] {
  const seen = new Map<string, SourceTarget>();
  for (const l of lists) {
    if (picked.length && !picked.includes(l.source)) continue;
    for (const t of l.targets) {
      const key = normName(t.name) || t.id;
      const old = seen.get(key);
      if (!old) seen.set(key, { id: key, name: t.name, domain: t.domain, sub: hostKey(t.domain) || t.sub });
      else if (!old.domain && t.domain) seen.set(key, { ...old, domain: t.domain, sub: hostKey(t.domain) });
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name, "th", { sensitivity: "base" }));
}

const REPORT_WORD = /รายงาน|รีพอร์ต|สรุปผล|สรุป|report|summary/i;
export const MAKE_REPORT = /(?:ทำ|สร้าง|จัดทำ|ออก|ขอ)\s*(?:รายงาน|รีพอร์ต)|(?:make|create|build|generate|new)\s+(?:an?\s+|the\s+)?(?:\w+\s+)?report/i;

/**
 * In a thread that already has a report: is this message a request for another report, or a question about that one?
 * A new source, period or project together with a word for "report" means another report.
 */
export function wantsReport(text: string, plan: ReportPlan, previous: PreviousReport | null | undefined): boolean {
  if (!previous) return true;
  const had = previous.tasks.map((t) => t.source);
  const newSource = extractMentions(text).sources.some((s) => !had.includes(s));
  if (newSource) return true;
  if (!REPORT_WORD.test(plan.rest)) return false;
  const newPeriod = plan.explicitPeriod && (plan.period.from !== previous.period.from || plan.period.to !== previous.period.to);
  const newTarget = plan.tasks.some((t) => had.includes(t.source) && !previous.tasks.some((p) => p.source === t.source && p.target.id === t.target.id));
  return newPeriod || newTarget || (MAKE_REPORT.test(plan.rest) && plan.explicitPeriod);
}
