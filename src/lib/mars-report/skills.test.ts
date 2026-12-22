import assert from "node:assert/strict";
import { languageInText } from "./language";
import { buildPlanMessages, estimateCost, fileRequest, isGo, isQuestion, outlineIds, outlineOf, outputsInText, parseProposal, readPlanInput, ruleProposal, wantsOutside } from "./skills";
import type { MarsReport, SourceResult } from "./types";

// formats named in a request
assert.deepEqual(outputsInText("ทำรายงาน GSC เดือนที่แล้ว"), []);
assert.deepEqual(outputsInText("ทำสไลด์กับ PDF ให้หน่อย"), ["slides", "pdf"]);
assert.deepEqual(outputsInText("ขอเป็น google doc"), ["doc"]);
assert.deepEqual(outputsInText("สร้างโปสเตอร์สรุปผล"), ["poster"]);
assert.deepEqual(outputsInText("ส่งเป็นรูปภาพ"), ["images"]);
assert.deepEqual(ruleProposal("ทำรายงาน").outputs, ["pdf"]);
assert.deepEqual(ruleProposal("ทำรายงานเป็น excel").outputs, ["sheet"]);

// "PDF slide" is one PDF; a deck next to it only when it is named
assert.deepEqual(outputsInText("ทำรายงานเป็น pdf slide"), ["pdf"]);
assert.deepEqual(outputsInText("สไลด์ PDF"), ["pdf"]);
assert.deepEqual(outputsInText("ขอสไลด์เป็น pdf"), ["pdf"]);
assert.deepEqual(outputsInText("google slides และ pdf"), ["slides", "pdf"]);

// a file asked for in the chat
assert.deepEqual(fileRequest("ทำรายงานเป็น pdf slide"), ["pdf"]);
assert.deepEqual(fileRequest("pdf"), ["pdf"]);
assert.deepEqual(fileRequest("ขอไฟล์ PDF หน่อยได้ไหม"), ["pdf"]);
assert.deepEqual(fileRequest("export excel"), ["sheet"]);
assert.deepEqual(fileRequest("ทำไมยังไม่สร้าง pdf ให้"), ["pdf"]);
assert.deepEqual(fileRequest("PDF ต่างจากสไลด์อย่างไร"), []);
assert.deepEqual(fileRequest("สรุปสั้น ๆ ให้ผู้บริหารนำเสนอ"), []);
assert.deepEqual(fileRequest("ขอเป็นภาพรวมทั้งเดือน"), []);
assert.deepEqual(fileRequest("ทำไมคลิกลดลง"), []);

assert.ok(isGo("เริ่มเลย") && isGo("โอเค") && isGo("OK") && !isGo("ทำไมคลิกลดลง") && !isGo("google ลดเพราะอะไร"));
assert.ok(isQuestion("คลิกลดลงเพราะอะไร") && isQuestion("ดีไหม") && !isQuestion("สร้างไฟล์ให้หน่อย"));
assert.ok(wantsOutside("เทียบกับตลาดเป็นยังไง") && wantsOutside("มีข่าว Google core update ไหม") && !wantsOutside("สรุปการตลาดเดือนนี้"));
assert.ok(wantsOutside("ไปดึงมาจาก source นอก") && wantsOutside("ดึงชื่อบทความจากเว็บมาให้หน่อย") && wantsOutside("หาจากแหล่งข้อมูลนอก"));
assert.ok(!wantsOutside("ควรแก้บทความไหนก่อน") && !wantsOutside("คลิกจาก Search Console ลดลงเพราะอะไร"));

// the language asked for
assert.equal(languageInText("ทำรายงาน GSC ภาษาอังกฤษ"), "en");
assert.equal(languageInText("ขอเป็นอังกฤษ"), "en");
assert.equal(languageInText("make it in English please"), "en");
assert.equal(languageInText("แปลจากภาษาไทยเป็นภาษาอังกฤษ"), "en");
assert.equal(languageInText("เปลี่ยนกลับเป็นภาษาไทย"), "th");
assert.equal(languageInText("รายงานภาษาญี่ปุ่น"), "ja");
assert.equal(languageInText("ทำไม keyword ภาษาอังกฤษ ลดลง"), null);
assert.equal(languageInText("ตอบเป็นภาษาอังกฤษ"), null);
assert.equal(languageInText("ทำรายงานเดือนที่แล้ว"), null);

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
