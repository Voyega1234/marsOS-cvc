/** Run: npx tsx --test src/components/website-builder/ai/command-bar-logic.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import type { PageChatEditPreviewResponse, PageRedesignPreviewResponse } from "@/lib/website-builder/ai/api-types";
import type { WbDocument } from "@/lib/website-builder/tree/types";
import {
  SAVING_MESSAGE, STALE_MESSAGE, canSendEdit, canSendRedesign, checkApply, editSummary, failureOutcome, gateReason, previewDocOf, scopeNodeId, withView,
  type BarState,
} from "./command-bar-logic";

const ok = { locked: false, queueIdle: true, busy: false };

test("gateReason: locked, busy and unsaved edits block, in that order", () => {
  assert.equal(gateReason(ok), null);
  assert.match(gateReason({ ...ok, locked: true }) ?? "", /ล็อก/);
  assert.match(gateReason({ ...ok, busy: true }) ?? "", /กำลังทำงาน/);
  assert.equal(gateReason({ ...ok, queueIdle: false }), SAVING_MESSAGE);
});

test("canSendEdit / canSendRedesign", () => {
  assert.equal(canSendEdit(ok, "ทำหัวข้อให้สั้นลง"), null);
  assert.match(canSendEdit(ok, "   ") ?? "", /พิมพ์คำสั่ง/);
  assert.match(canSendEdit(ok, "a".repeat(1501)) ?? "", /1,500/);
  assert.equal(canSendEdit({ ...ok, queueIdle: false }, "x"), SAVING_MESSAGE);
  assert.equal(canSendRedesign(ok, ""), null);
  assert.match(canSendRedesign(ok, "a".repeat(1501)) ?? "", /1,500/);
  assert.notEqual(canSendRedesign({ ...ok, locked: true }, ""), null);
});

test("checkApply: stale revision drops the preview, gate problems keep it", () => {
  assert.deepEqual(checkApply(ok, 3, 3), { ok: true });
  assert.deepEqual(checkApply(ok, 3, 4), { ok: false, message: STALE_MESSAGE, dropPreview: true });
  const g = checkApply({ ...ok, queueIdle: false }, 3, 3);
  assert.equal(g.ok, false);
  if (!g.ok) assert.equal(g.dropPreview, false);
});

test("failureOutcome: 409 is stale, other errors keep the preview", () => {
  assert.deepEqual(failureOutcome({ status: 409, code: "E-CONFLICT" }), { message: STALE_MESSAGE, dropPreview: true });
  assert.equal(failureOutcome({ status: 409 }).dropPreview, true);
  const e = failureOutcome({ status: 422, code: "invalid_answer" });
  assert.equal(e.dropPreview, false);
  assert.match(e.message, /รูปแบบที่ใช้ไม่ได้/);
});

const doc = { revision: 1 } as unknown as WbDocument;
const redesign = { applied: false, jobId: "j", baseRevision: 2, doc, dropped: [] } as unknown as PageRedesignPreviewResponse;

test("previewDocOf / withView: ก่อน shows the real page, หลัง shows the AI document", () => {
  const after: BarState = { kind: "redesignPreview", preview: redesign, view: "after" };
  assert.equal(previewDocOf(after), doc);
  const before = withView(after, "before");
  assert.equal(previewDocOf(before), null);
  assert.equal(previewDocOf(withView(before, "after")), doc);
  assert.equal(previewDocOf({ kind: "idle" }), null);
  assert.deepEqual(withView({ kind: "idle" }, "after"), { kind: "idle" });
});

test("editSummary: counts, refusal and empty patch", () => {
  const base = { applied: false, jobId: "j", baseRevision: 1, summary: "ok", refused: null, dropped: ["d"], patch: { ops: [{}] }, changed: ["a", "b"], removed: ["c"] } as unknown as PageChatEditPreviewResponse;
  const s = editSummary(base);
  assert.equal(s.counts, "แก้ 2 ส่วน · ลบ 1 ส่วน");
  assert.equal(s.nothing, false);
  assert.deepEqual(s.dropped, ["d"]);
  assert.equal(editSummary({ ...base, refused: "no" }).nothing, true);
  assert.equal(editSummary({ ...base, patch: { ops: [] } } as unknown as PageChatEditPreviewResponse).nothing, true);
});

test("scopeNodeId", () => {
  assert.equal(scopeNodeId("n1", false), "n1");
  assert.equal(scopeNodeId("n1", true), undefined);
  assert.equal(scopeNodeId(null, false), undefined);
});
