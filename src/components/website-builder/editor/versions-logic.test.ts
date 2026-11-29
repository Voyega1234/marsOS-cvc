/** Run: npx tsx src/components/website-builder/editor/versions-logic.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { versionDateTime, versionReasonLabel, versionTitle } from "./versions-logic";

test("versionReasonLabel: known reasons", () => {
  assert.equal(versionReasonLabel("MANUAL"), "บันทึกเอง");
  assert.equal(versionReasonLabel("AUTO"), "ระบบบันทึกอัตโนมัติ");
  assert.equal(versionReasonLabel("RESTORE"), "ก่อนกู้คืน");
  assert.equal(versionReasonLabel("PREVIEW"), "ส่งให้ลูกค้าตรวจ");
  assert.equal(versionReasonLabel("PUSH"), "ก่อน push ขึ้น WordPress");
});

test("versionReasonLabel: unknown reasons, including object prototype names", () => {
  assert.equal(versionReasonLabel("SOMETHING"), "อื่น ๆ");
  assert.equal(versionReasonLabel(""), "อื่น ๆ");
  assert.equal(versionReasonLabel("manual"), "อื่น ๆ");
  assert.equal(versionReasonLabel("constructor"), "อื่น ๆ");
  assert.equal(versionReasonLabel("toString"), "อื่น ๆ");
});

test("versionTitle: label wins, else reason label", () => {
  assert.equal(versionTitle({ versionNo: 12, label: "ก่อนเปลี่ยนสี", reason: "MANUAL" }), "เวอร์ชัน 12 · ก่อนเปลี่ยนสี");
  assert.equal(versionTitle({ versionNo: 3, label: null, reason: "RESTORE" }), "เวอร์ชัน 3 · ก่อนกู้คืน");
  assert.equal(versionTitle({ versionNo: 4, label: "   ", reason: "PUSH" }), "เวอร์ชัน 4 · ก่อน push ขึ้น WordPress");
  assert.equal(versionTitle({ versionNo: 5, label: "", reason: "ZZZ" }), "เวอร์ชัน 5 · อื่น ๆ");
});

test("versionDateTime: valid and invalid input", () => {
  assert.notEqual(versionDateTime("2026-11-29T10:00:00.000Z"), "-");
  assert.equal(versionDateTime("not a date"), "-");
});
