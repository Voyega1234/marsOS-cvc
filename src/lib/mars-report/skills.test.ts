import assert from "node:assert/strict";
import { buildPlanMessages, estimateCost, outlineIds, outlineOf, outputsInText, parseProposal, readPlanInput, ruleProposal } from "./skills";
import type { MarsReport, SourceResult } from "./types";

// formats named in a request
assert.deepEqual(outputsInText("ทำรายงาน GSC เดือนที่แล้ว"), []);
assert.deepEqual(outputsInText("ทำสไลด์กับ PDF ให้หน่อย"), ["slides", "pdf"]);
assert.deepEqual(outputsInText("ขอเป็น google doc"), ["doc"]);
assert.deepEqual(outputsInText("สร้างโปสเตอร์สรุปผล"), ["poster"]);
assert.deepEqual(outputsInText("ส่งเป็นรูปภาพ"), ["images"]);
assert.deepEqual(ruleProposal("ทำรายงาน").outputs, ["slides"]);
assert.deepEqual(ruleProposal("ทำรายงานเป็น excel").outputs, ["sheet"]);

const gsc = {
  source: "gsc", target: { id: "p", name: "P" }, empty: false, data: {
    overview: {}, daily: [], dailyPrev: [], queries: [{ query: "a" }], pages: [], positionBuckets: { current: [{ bucket: "1-3", count: 2 }], previous: [] },
    strikingDistance: [], lowCtr: [], cannibalization: [], devices: [], countries: [], uploadedArticles: [],
  }, facts: { totals: { clicks: 10 } }, tables: [], notes: [],
} as unknown as SourceResult;
const none = { source: "articles", target: { id: "p", name: "P" }, empty: true, emptyReason: "", data: null, facts: {}, tables: [], notes: [] } as unknown as SourceResult;
const report = { request: "x", results: [gsc, none] } as unknown as MarsReport;
const ids = outlineIds(report);
assert.deepEqual(ids, ["gsc.kpi-trend", "gsc.buckets", "gsc.queries"]);
assert.equal(outlineOf(report)[0].empty, null);
assert.equal(outlineOf(report)[1].empty, "ไม่มีข้อมูลในช่วงนี้");

// cost: no price = no estimate; leaving slides out never costs more
assert.equal(estimateCost(report, [], null), null);
const cost = estimateCost(report, [], { inPerM: 1, outPerM: 10 } as never)!;
assert.ok(cost.low > 0 && cost.high > cost.low);
assert.ok(estimateCost(report, ["gsc.queries"], { inPerM: 1, outPerM: 10 } as never)!.high <= cost.high);

// the model's answer: unknown formats and ids are dropped, a named format is kept
const p = parseProposal('```json\n{"outputs":["pdf","video"],"reason":"ส่งต่อง่าย","hide":["gsc.buckets","nope"],"focus":"คลิก"}\n```', "ขอสไลด์", ids)!;
assert.deepEqual(p, { outputs: ["slides", "pdf"], reason: "ส่งต่อง่าย", hidden: ["gsc.buckets"], focus: "คลิก", by: "ai" });
assert.equal(parseProposal("ไม่ใช่ JSON", "x", ids), null);
assert.equal(parseProposal('{"outputs":["video"]}', "x", ids), null);
assert.deepEqual(parseProposal(JSON.stringify({ outputs: ["pdf"], hide: ids }), "x", ids)!.hidden, []); // never an empty report

// request body
assert.equal(typeof readPlanInput(null), "string");
assert.equal(typeof readPlanInput({ request: "x", outline: [{ source: "g", items: [] }] }), "string");
const input = readPlanInput({ request: "x", subject: "S", period: "P", outline: [{ source: "GSC", items: [{ id: "gsc.queries", title: "คำค้นหา" }, {}] }] });
assert.ok(typeof input !== "string" && input.outline[0].items.length === 1);
assert.match(buildPlanMessages(input as never)[1].content, /gsc\.queries: คำค้นหา/);
console.log("mars-report skills: ok");
