/** Run: npx tsx src/lib/mars-report/intent.test.ts */
import assert from "node:assert/strict";
import { fixtureReport } from "./fixture";
import { readIntent, type Intent } from "./intent";
import type { LanguageId } from "./language";
import type { OutputId } from "./skills";
import { changePlan, lastReport, openPlan, planChoice, settle, turnsSince, type Msg, type ReportMsg } from "./thread";
import type { SourceId, SourceTargets } from "./types";

const report = fixtureReport("th");
const lists: SourceTargets[] = report.results.map((r) => ({ source: r.source, targets: [r.target] }));
const base: ReportMsg = {
  kind: "report", id: "r1", request: "ทำรายงาน", period: report.period, states: {}, phase: "done", report, notes: [],
  tasks: report.results.map((r) => ({ source: r.source, target: r.target })),
};
const finished: Msg[] = [{ kind: "user", id: "u1", text: "ทำรายงาน", sources: [] }, base];
const planned: ReportMsg = { ...base, phase: "plan", report: { ...report, analysis: null }, proposal: { by: "rule", outputs: ["pdf"], reason: "", hidden: ["x"], focus: "" } };
const waiting: Msg[] = [planned];

const read = (messages: Msg[], text: string, more: { outputs?: OutputId[]; language?: LanguageId | null; sources?: SourceId[] } = {}): Intent =>
  readIntent({ text, sources: more.sources ?? [], outputs: more.outputs ?? [], language: more.language ?? null, messages, lists, today: "2026-12-21" });
const is = <K extends Intent["do"]>(i: Intent, kind: K, note?: string): Extract<Intent, { do: K }> => {
  assert.equal(i.do, kind, note);
  return i as Extract<Intent, { do: K }>;
};

// Nothing above: always a new report, with the language that was typed or picked
is(read([], "ทำรายงานเดือนที่แล้ว"), "report");
assert.equal(is(read([], "ทำรายงานเดือนที่แล้ว เป็นภาษาอังกฤษ"), "report").language, "en");
assert.equal(is(read([], "ทำรายงานเดือนที่แล้ว เป็นภาษาอังกฤษ", { language: "ja" }), "report").language, "ja", "the button wins");

// The bug that was reported: a format in the text or on the button after a finished report must create the file
for (const text of ["ทำรายงานเป็น pdf slide", "ทำเป็น PDF", "ขอ pdf หน่อย", "ช่วยทำเป็น PDF ให้หน่อยได้ไหม"]) {
  const i = is(read(finished, text), "files", text);
  assert.deepEqual([i.outputs, i.on.id, i.answer], [["pdf"], "r1", false], text);
}
assert.deepEqual(is(read(finished, "ทำให้หน่อย", { outputs: ["pdf", "sheet"] }), "files").outputs, ["pdf", "sheet"]);
assert.deepEqual(is(read(finished, "สร้างรายงาน"), "files").outputs, ["pdf"], "no format named: PDF");
assert.equal(is(read(finished, "ทำไมคลิกถึงลดลง", { outputs: ["pdf"] }), "files").answer, true, "the question is answered too");

// Questions stay questions
for (const text of ["ทำไมคลิกถึงลดลง", "คำค้นหาไหนโตสุด", "สรุปให้ฟังหน่อย", "ทำไม PDF ถึงมีแต่กราฟ"]) is(read(finished, text), "answer", text);

// Another report
is(read(finished, "ทำรายงานเดือนมกราคม 2026"), "report");
is(read(finished, "ทำรายงานใหม่อีกฉบับ"), "report");

// Language of a finished report: written once more, in the formats it had
const twice = is(read([{ ...base, outputs: ["pdf"] }], "ทำเป็นภาษาอังกฤษ"), "rewrite");
assert.deepEqual([twice.language, twice.outputs], ["en", ["pdf"]]);
assert.deepEqual(is(read(finished, "ทำเป็น PDF ภาษาอังกฤษ"), "rewrite").outputs, ["pdf"]);
is(read(finished, "ทำเป็น PDF ภาษาไทย"), "files", "already in Thai");
is(read(finished, "ตอบเป็นภาษาอังกฤษ"), "answer", "the answer, not the report");

// The plan on the screen
is(read(waiting, "เริ่มเลย"), "start");
assert.equal(is(read(waiting, "โอเค"), "start").outputs, undefined, "keeps what the card shows");
const go = is(read(waiting, "ทำเป็น PDF ภาษาอังกฤษ"), "start");
assert.deepEqual([go.outputs, go.language], [["pdf"], "en"]);
assert.equal(is(read(waiting, "ขอเป็นภาษาอังกฤษ"), "language").language, "en");
is(read(waiting, "คำค้นหาไหนโตสุด"), "answer");

// Thread helpers
assert.equal(openPlan(waiting)?.id, "r1");
assert.equal(openPlan(finished), null);
assert.equal(lastReport(waiting), null, "a plan is not a report yet");
assert.deepEqual(planChoice({ ...planned, outputs: [] }).outputs, ["pdf"], "no pick: the proposal");
assert.deepEqual(planChoice({ ...planned, outputs: ["html"] }).outputs, ["html"]);
const changed = changePlan(changePlan(planned, { outputs: ["slides"] }), { language: "en" });
assert.deepEqual([planChoice(changed).outputs, planChoice(changed).hidden, changed.language], [["slides"], ["x"], "en"]);
assert.equal(changePlan(changed, { web: false }).language, "en");
const reopened = settle({ id: "t", title: "", updatedAt: "", sources: [], messages: [{ ...base, make: { id: "m", outputs: ["pdf"] } }, { kind: "files", id: "f", reportId: "r1", outputs: ["pdf"], run: true }] }).messages;
assert.ok(reopened.every((m) => !("run" in m && m.run) && !("make" in m && m.make)), "opening an old thread downloads nothing");
assert.deepEqual(turnsSince([...finished, { kind: "user", id: "a", text: "1", sources: [] }, { kind: "files", id: "b", reportId: "r1", outputs: ["pdf"] }, { kind: "user", id: "c", text: "2", sources: [] }], 1), [{ role: "user", content: "2" }]);

console.log("mars-report intent: ok");
