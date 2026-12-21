import assert from "node:assert/strict";
import { buildAnalysisMessages, cleanText, findJson, parseAnalysis, readAiInput, type AiInput } from "./ai";
import { unverifiedNumbers } from "./numbers";
import { groupByProvider, resolveModel } from "./models";
import { DEFAULT_REPORT_MODEL } from "./types";

// ── numbers ──
const data = { clicks: 12345, change: -18.46, ctr: 3.274, day: "2026-11-01", kw: "iphone 15 pro" };
assert.deepEqual(unverifiedNumbers(["คลิก 12,345 ลดลง 18.5% CTR 3.27%"], data), []);
assert.deepEqual(unverifiedNumbers(["ประมาณ 12.3K หรือ 1.2 หมื่น"], data), []);
assert.deepEqual(unverifiedNumbers(["คลิก 12,400 เพิ่ม 25%"], data), ["12,400", "25"]);
assert.deepEqual(unverifiedNumbers(["ทำ 3 ข้อ ในปี 2569 และ 2026 คำว่า iphone 15"], data), []);
assert.deepEqual(unverifiedNumbers(["คลิก ๑๒,๓๔๕"], data), []);
assert.deepEqual(unverifiedNumbers(["CTR 3.4%"], data), ["3.4"]);

// ── JSON out of prose ──
assert.deepEqual(findJson('ได้เลย ```json\n{"a":"}{","b":{"c":1}}\n``` จบ'), { a: "}{", b: { c: 1 } });
assert.deepEqual(findJson('{bad} {"a":1}'), { a: 1 });
assert.equal(findJson('{"a": 1'), null);

// ── text ──
assert.equal(cleanText("**คลิก** เพิ่ม — ดี 🚀", 100), "คลิก เพิ่ม ดี");
assert.equal(cleanText("ช่วง 10–20", 100), "ช่วง 10–20");

// ── analysis ──
const input: AiInput = {
  request: "ทำรายงาน", subject: "Example",
  period: { from: "2026-11-01", to: "2026-11-30", label: "พฤศจิกายน 2026", compareFrom: "2026-10-01", compareTo: "2026-10-31", compareLabel: "ตุลาคม 2026" },
  sources: [{ source: "gsc", target: "example.com", empty: false, facts: { clicks: 1200 }, notes: [], blocks: ["gsc.kpi-trend", "gsc.queries"] }],
};
const a = parseAnalysis(JSON.stringify({
  title: "รายงาน", summary: ["คลิก 1,200 จาก 999"], highlights: [{ tone: "x", title: "คลิก", detail: "" }, { title: "" }],
  slides: {
    "gsc.kpi-trend": { headline: "คลิก **1,200** ดี", points: "ประเด็นเดียว" },
    "gsc.queries": { headline: "", points: ["คำค้นหลักโต", "", "ทำ 3 ข้อ"] },
    "gsc.pages": { headline: "ไม่ได้ขอสไลด์นี้" },
    "articles.kpi": { headline: "ไม่ใช่แหล่งนี้" },
    nope: { headline: "x" },
  },
  actions: [{ priority: "urgent", title: "แก้", reason: "", source: "articles" }],
}), input);
assert.ok(a);
assert.deepEqual(a.unverified, ["999"]);
assert.deepEqual(Object.keys(a.sections), ["gsc"]);
assert.deepEqual(a.sections.gsc?.blocks, {
  "gsc.kpi-trend": { headline: "คลิก 1,200 ดี", points: ["ประเด็นเดียว"] },
  "gsc.queries": { headline: "", points: ["คำค้นหลักโต", "ทำ 3 ข้อ"] },
});
assert.equal(a.sections.gsc?.paragraphs.length, 0);
assert.equal(a.highlights.length, 1);
assert.equal(a.highlights[0].tone, "neutral");
assert.deepEqual(a.actions[0], { priority: "medium", title: "แก้", reason: "", source: "" });
assert.equal(parseAnalysis('{"title":"x"}', input), null);
assert.equal(parseAnalysis("ขออภัย", input), null);

// ── request body ──
assert.equal(typeof readAiInput(null), "string");
assert.equal(typeof readAiInput({ ...input, sources: [] }), "string");
assert.equal(typeof readAiInput({ ...input, sources: [{ source: "hack" }] }), "string");
assert.equal(typeof readAiInput({ ...input, sources: [{ source: "gsc", facts: { x: "a".repeat(70_000) } }] }), "string");
assert.equal(typeof readAiInput(input), "object");
// unknown or foreign slide ids never reach the prompt
const read = readAiInput({ ...input, sources: [{ source: "gsc", facts: {}, blocks: ["gsc.queries", "articles.kpi", "gsc.nope", 5] }] });
assert.ok(typeof read === "object" && read.sources[0].blocks.join() === "gsc.queries");
// the prompt lists the slides the AI has to write
assert.ok(buildAnalysisMessages(input)[1].content.includes('"id":"gsc.kpi-trend"'));

// ── models ──
const list = [
  { id: "openai/gpt-oss-120b", name: "OpenAI: gpt-oss-120b", contextLength: 131_072 },
  { id: "openai/gpt-6.2-sol", name: "OpenAI: GPT-6.2 Sol", contextLength: 400_000 },
  { id: DEFAULT_REPORT_MODEL, name: "OpenAI: GPT-6.3 Astra", contextLength: 400_000, promptPerM: 8, completionPerM: 40, jsonMode: true as const, efforts: ["high", "medium", "low"] },
  { id: "openai/gpt-6.2-sol:batch", name: "batch" },
  { id: "aaa/tiny", name: "Tiny", contextLength: 4_000 },
  { id: "openrouter/auto", name: "Auto" },
  { id: "aaa/big", name: "Big", contextLength: 100_000 },
  { id: "anthropic/claude-sonnet-5.5", name: "Anthropic: Claude Sonnet 5.5" },
];
const g = groupByProvider(list);
assert.deepEqual(g.map((p) => p.id), ["openai", "anthropic", "aaa"]);
assert.deepEqual(g[0].models.map((m) => m.name), ["GPT-6.3 Astra", "GPT-6.2 Sol", "gpt-oss-120b"]);
assert.deepEqual(resolveModel(undefined, list), { id: DEFAULT_REPORT_MODEL, jsonMode: true, effort: "medium" });
assert.deepEqual(resolveModel("anthropic/claude-sonnet-5.5", list), { id: "anthropic/claude-sonnet-5.5", jsonMode: false });
assert.equal(resolveModel("openai/gone", list), null);
assert.equal(resolveModel("../../etc", null), null);
assert.deepEqual(resolveModel("openai/gone", null), { id: "openai/gone", jsonMode: false });

console.log("mars-report ai: ok");
