/** Mars Report: what one message in the chat asks for. Rules only, no AI, so a file or a plan starts at once. */
import { languageInText, DEFAULT_LANGUAGE, type LanguageId } from "./language";
import { MAKE_REPORT, buildPlan, wantsReport, type PreviousReport, type ReportPlan } from "./plan";
import { asksWhy, fileRequest, isGo, isQuestion, type OutputId } from "./skills";
import { SOURCES } from "./sources";
import { lastReport, openPlan, previousOf, type Msg, type ReportMsg } from "./thread";
import type { SourceId, SourceTargets } from "./types";

export type Intent =
  /** collect data for a new report */
  | { do: "report"; plan: ReportPlan; language?: LanguageId }
  /** the plan on the screen is accepted */
  | { do: "start"; on: ReportMsg; outputs?: OutputId[]; language?: LanguageId }
  /** only the language of the plan on the screen changes */
  | { do: "language"; on: ReportMsg; language: LanguageId }
  /** the same report once more, in another language */
  | { do: "rewrite"; on: ReportMsg; outputs: OutputId[]; language: LanguageId }
  /** files from the report above; `answer` = the message also asks something */
  | { do: "files"; on: ReportMsg; outputs: OutputId[]; answer: boolean }
  /** a question about the data above */
  | { do: "answer" };

const union = (a: OutputId[], b: OutputId[]) => Array.from(new Set([...a, ...b]));
const ANOTHER = /ใหม่|อีก(?:ฉบับ|เล่ม|อัน)|\b(?:new|another)\b/i;

/** Same project, sources and period as the report above it */
function sameScope(plan: ReportPlan, previous: PreviousReport): boolean {
  return !plan.open.length && plan.tasks.length === previous.tasks.length
    && plan.period.from === previous.period.from && plan.period.to === previous.period.to
    && plan.tasks.every((t) => previous.tasks.some((p) => p.source === t.source && p.target.id === t.target.id));
}

/** `outputs` and `language` are what was picked with the Report button. */
export function readIntent({ text, sources, outputs, language, messages, lists, today }: {
  text: string; sources: SourceId[]; outputs: OutputId[]; language: LanguageId | null; messages: Msg[]; lists: SourceTargets[]; today?: string;
}): Intent {
  const waiting = openPlan(messages);
  const last = waiting ?? lastReport(messages)?.msg ?? null;
  const previous: PreviousReport | null = waiting?.report
    ? { tasks: waiting.tasks.map((t) => ({ source: t.source, target: t.target })), period: waiting.period, subject: waiting.report.subject }
    : previousOf(messages);
  const plan = buildPlan({ text, chips: sources, lists, previous, today });
  const named = asksWhy(text) ? null : languageInText(text);
  const lang = language ?? named;
  const current = last?.language ?? last?.report?.language ?? DEFAULT_LANGUAGE;
  const asked = union(outputs, fileRequest(text));
  const orders = MAKE_REPORT.test(text) && !asksWhy(text);

  if (!last || !previous) return { do: "report", plan, language: lang ?? undefined };

  // A chip is a source chosen on purpose, the same as "@" in the text
  const spoken = [...sources.map((s) => `@${SOURCES[s].label}`), text].join(" ");
  const again = orders && ANOTHER.test(text);
  const settled = sameScope(plan, previous) && !again && (!!waiting || asked.length > 0);
  if (!settled && (again || wantsReport(spoken, plan, previous))) return { do: "report", plan, language: lang ?? current };

  if (waiting) {
    if (asked.length || isGo(text) || orders) return { do: "start", on: waiting, outputs: asked.length ? asked : undefined, language: lang ?? undefined };
    if (lang) return { do: "language", on: waiting, language: lang };
    return { do: "answer" };
  }
  // "ทำเป็นภาษาอังกฤษ" without a format: the formats the report was made in before
  if (lang && lang !== current) return { do: "rewrite", on: last, outputs: asked.length ? asked : last.outputs ?? [], language: lang };
  const files = asked.length ? asked : orders ? (["pdf"] as OutputId[]) : [];
  if (files.length) return { do: "files", on: last, outputs: files, answer: outputs.length > 0 && !fileRequest(text).length && isQuestion(text) };
  return { do: "answer" };
}
