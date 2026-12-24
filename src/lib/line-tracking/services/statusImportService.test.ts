import assert from "node:assert/strict";
import { test } from "node:test";
import { dealValueOf, matchImportRow, stageOf, type ImportIndex } from "./statusImportService";

test("plain install and survey words are read", () => {
  for (const t of ["ติดตั้ง", "ติดตั้งแล้ว", "ติดตั้งเสร็จ", "installed", "สำรวจแล้ว ติดตั้งแล้ว"]) {
    assert.equal(stageOf(t, "survey").kind, "install", t);
  }
  for (const t of ["สำรวจ", "นัดสำรวจ", "พิจารณา", "รอพิจรณา"]) assert.equal(stageOf(t, "install").kind, "survey", t);
});

test("an install that is only booked or awaited is survey-level", () => {
  for (const t of ["รอติดตั้ง", "นัดติดตั้ง", "pending install", "รอติดตั้งเสร็จ"]) {
    assert.equal(stageOf(t, "install").kind, "survey", t);
  }
});

test("negative, postponed or unknown text gives no stage and says why", () => {
  for (const t of [
    "ยังไม่ติดตั้ง", "ไม่ติดตั้ง", "ยกเลิกติดตั้ง", "เลื่อนติดตั้ง", "ติดตั้งไม่ได้", "not installed", "uninstall", "โทรไม่รับ", "abc",
  ]) {
    const r = stageOf(t, "install");
    assert.equal(r.kind, null, t);
    assert.ok(r.reason, t);
  }
});

test("an empty stage cell takes the stage staff picked", () => {
  assert.deepEqual(stageOf("  ", "install"), { kind: "install", reason: null });
  assert.deepEqual(stageOf("", null), { kind: null, reason: null });
});

test("deposits and balances are not the deal value", () => {
  assert.equal(dealValueOf(["ยอดมัดจำ 5,000 บาท"], "survey"), null);
  assert.equal(dealValueOf(["ยอดคงเหลือ 20,000 บาท"], "survey"), null);
  assert.equal(dealValueOf(["ยอด 45,000 บาท มัดจำ 50% = 22,500"], "install"), 45000);
  assert.equal(dealValueOf(["มัดจำแล้ว ยอด 45,000 บาท"], "install"), 45000);
  assert.equal(dealValueOf(["ยอดมัดจำ 5,000 ยอด 42,056+vat = 45,000บาท"], "install"), 45000);
});

test("an unknown LINE id or phone never falls through to a customer name", () => {
  const index: ImportIndex<string> = {
    byLineId: new Map([["U" + "a".repeat(32), "a"]]),
    byPhone: new Map([["811111111", ["b"]]]),
    byName: new Map([["somchai", ["c"]]]),
    phoneOf: () => "",
  };
  const keys = { lineId: "", lineName: "", phones: [] as string[], name: "Somchai" };
  assert.deepEqual(matchImportRow(keys, index), { matches: ["c"], matchedBy: "name" });
  assert.deepEqual(matchImportRow({ ...keys, phones: ["899999999"] }, index).matches, []);
  assert.deepEqual(matchImportRow({ ...keys, lineId: "U" + "b".repeat(32), lineName: "Somchai" }, index).matches, []);
  assert.deepEqual(matchImportRow({ ...keys, phones: ["811111111"] }, index), { matches: ["b"], matchedBy: "phone" });
});

test("an unknown phone still allows the LINE name, unless that lead has another phone", () => {
  const phones: Record<string, string> = { a: "", b: "822222222" };
  const index: ImportIndex<string> = {
    byLineId: new Map(),
    byPhone: new Map([["822222222", ["b"]]]),
    byName: new Map([["nok", ["a"]], ["lek", ["b"]]]),
    phoneOf: (lead) => phones[lead],
  };
  const keys = { lineId: "", lineName: "Nok", phones: ["899999999"], name: "" };
  assert.deepEqual(matchImportRow(keys, index), { matches: ["a"], matchedBy: "lineName" });
  assert.deepEqual(matchImportRow({ ...keys, lineName: "Lek" }, index), { matches: [], matchedBy: null });
  assert.deepEqual(matchImportRow({ ...keys, lineName: "Lek", phones: [] }, index), { matches: ["b"], matchedBy: "lineName" });
});
