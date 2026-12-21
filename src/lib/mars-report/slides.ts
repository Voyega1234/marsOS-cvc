/**
 * Mars Report — the deck. The screen and every download read the same list, so slide order and slide numbers cannot
 * drift apart between the HTML, the Doc, the Sheet and the Slides file. Safe to import from the browser.
 */
import { blocksOf, type BlockDef } from "./blocks";
import type { AnalysisAction, AnalysisHighlight, MarsReport, OutsideNote, SourceId, SourceResult } from "./types";

/** What is written on a block slide */
export interface SlideText {
  headline: string;
  /** one sentence each */
  lines: string[];
  /** "สิ่งที่ต้องติดตาม" of a report made before slides existed */
  watch: string[];
}

export type Slide =
  | { kind: "cover"; n: number }
  | { kind: "summary"; n: number; paragraphs: string[] }
  | { kind: "highlights"; n: number; items: AnalysisHighlight[] }
  | { kind: "block"; n: number; first: boolean; source: SourceId; result: SourceResult; block: BlockDef; text: SlideText | null; notes: string[] }
  | { kind: "outside"; n: number; items: OutsideNote[] }
  | { kind: "actions"; n: number; items: AnalysisAction[] };

/** The text of one block slide. Reports made before slides existed keep their per-source text on the first slide of the source. */
export function blockText(report: MarsReport, source: SourceId, block: BlockDef, first: boolean): SlideText | null {
  if (block.written === false) return null;
  const section = report.analysis?.sections[source];
  if (!section) return null;
  const own = section.blocks?.[block.id];
  if (own) return { headline: own.headline, lines: own.points, watch: [] };
  if (section.blocks || !first) return null;
  if (!section.headline && section.paragraphs.length === 0 && section.watch.length === 0) return null;
  return { headline: section.headline, lines: section.paragraphs, watch: section.watch };
}

/** Cover, summary, highlights, the slides of every source, what was found outside, actions. Numbers start at 1 and have no gaps. */
export function buildSlides(report: MarsReport): Slide[] {
  const a = report.analysis;
  const out: Slide[] = [{ kind: "cover", n: 1 }];
  type Bare = Slide extends infer S ? (S extends Slide ? Omit<S, "n"> : never) : never;
  const push = (s: Bare) => out.push({ ...s, n: out.length + 1 } as Slide);
  if (a && a.summary.length > 0) push({ kind: "summary", paragraphs: a.summary });
  if (a && a.highlights.length > 0) push({ kind: "highlights", items: a.highlights });
  for (const result of report.results) {
    blocksOf(result).filter((b) => !report.hidden?.includes(b.id)).forEach((block, i) => {
      push({ kind: "block", first: i === 0, source: result.source, result, block, text: blockText(report, result.source, block, i === 0), notes: i === 0 ? result.notes : [] });
    });
  }
  if (report.outside?.length) push({ kind: "outside", items: report.outside });
  if (a && a.actions.length > 0) push({ kind: "actions", items: a.actions });
  return out;
}
