import test from "node:test";
import assert from "node:assert/strict";
import type { CompanyProfileDto } from "@/lib/website-builder/types";
import type { VariantDto } from "@/lib/website-builder/ai/api-types";
import {
  analysisRows, aiErrorMessage, canApply, counterText, defaultTicked, directionCards, hasOps, hasReplaceableDirections,
  isConflict, jobCostText, jobStatusTone, mergeAnalysisIntoProfile, operationLabel, previewCounters,
} from "./ai-logic";

const profile: CompanyProfileDto = {
  customerId: "c1", businessSummary: "เดิม", services: ["a"], targetAudience: "คนเดิม", toneOfVoice: "สุภาพ",
  sellingPoints: ["p1"], brandColors: [{ name: "Main", value: "#112233" }], brandFonts: ["Kanit"], logoAssetId: "logo1",
  sourceNotes: "โน้ต", sourceUrls: ["https://example.com"], analyzedAt: null, updatedAt: null,
};

function variant(over: Partial<VariantDto>): VariantDto {
  return {
    id: "v", kind: "AI_DIRECTION", name: "n", libraryId: "l", reason: "r", overrides: {} as VariantDto["overrides"], preview: null,
    score: null, hasCritique: false, selected: false, active: false, createdAt: "2026-01-01T00:00:00.000Z", ...over,
  };
}

test("aiErrorMessage: every code has a Thai message", () => {
  const codes = ["E-CONFLICT", "invalid_answer", "unparseable_answer", "no_valid_updates", "patch_rejected", "patch_not_allowed", "patch_removes_all", "model_call_failed"];
  for (const code of codes) {
    const m = aiErrorMessage({ status: 422, code, message: "english" });
    assert.match(m, /[฀-๿]/, code);
    assert.notEqual(m, "english");
  }
});

test("aiErrorMessage: statuses, server sentence for 400/404/409, fallback", () => {
  assert.equal(aiErrorMessage({ status: 409, message: "คลังดีไซน์ว่าง" }), "คลังดีไซน์ว่าง");
  assert.equal(aiErrorMessage({ status: 404, message: "ไม่พบหน้า" }), "ไม่พบหน้า");
  assert.match(aiErrorMessage({ status: 502 }), /AI/);
  assert.match(aiErrorMessage({ status: 422, code: "ai_failed" }), /AI/);
  assert.match(aiErrorMessage({ status: 400 }), /ไม่ถูกต้อง/);
  assert.match(aiErrorMessage({ status: 409 }), /ล็อก/);
  assert.equal(aiErrorMessage({ status: 500, message: "boom" }), "boom");
  assert.match(aiErrorMessage({}), /ผิดพลาด/);
  assert.equal(isConflict({ status: 409, code: "E-CONFLICT" }), true);
  assert.equal(isConflict({ status: 409 }), false);
});

test("analysisRows: only filled fields, with current and suggested text", () => {
  const rows = analysisRows({ unknown: [], businessSummary: "ใหม่ ใหม่ ใหม่", services: ["a"], brandColors: [{ name: "Red", value: "#FF0000" }] }, profile);
  assert.deepEqual(rows.map((r) => r.key), ["businessSummary", "services", "brandColors"]);
  assert.equal(rows[0].current, "เดิม");
  assert.equal(rows[1].same, true);
  assert.equal(rows[2].suggested, "Red #FF0000");
  assert.deepEqual(defaultTicked(rows), ["businessSummary", "brandColors"]);
  assert.deepEqual(analysisRows({ unknown: ["x"] }, profile), []);
  assert.equal(analysisRows({ unknown: [], toneOfVoice: "ใหม่" }, null)[0].current, "");
});

test("mergeAnalysisIntoProfile: only ticked fields change, the rest of the profile is kept", () => {
  const analysis = { unknown: [], businessSummary: "สรุปใหม่ยาว", services: ["x", "y"], brandColors: [{ name: "Red", value: "#FF0000" }] };
  const body = mergeAnalysisIntoProfile(profile, analysis, ["businessSummary", "brandColors"]);
  assert.equal(body.businessSummary, "สรุปใหม่ยาว");
  assert.deepEqual(body.brandColors, [{ name: "Red", value: "#FF0000" }]);
  assert.deepEqual(body.services, ["a"]);
  assert.equal(body.logoAssetId, "logo1");
  assert.equal(body.sourceNotes, "โน้ต");
  assert.deepEqual(body.sourceUrls, ["https://example.com"]);
  assert.deepEqual(body.brandFonts, ["Kanit"]);
  const none = mergeAnalysisIntoProfile(profile, analysis, []);
  assert.equal(none.businessSummary, "เดิม");
  // a ticked key the model did not fill is ignored
  assert.deepEqual(mergeAnalysisIntoProfile(profile, analysis, ["sellingPoints"]).sellingPoints, ["p1"]);
  // the input is not mutated
  (body.services as string[]).push("z");
  assert.deepEqual(profile.services, ["a"]);
});

test("directionCards: AI_DIRECTION only, active/selected first, then score, then newest", () => {
  const list = [
    variant({ id: "holder", kind: "CRITIQUE", active: true }),
    variant({ id: "low", score: 50 }),
    variant({ id: "high", score: 90 }),
    variant({ id: "none", score: null }),
    variant({ id: "chosen", selected: true, score: 10 }),
    variant({ id: "act", active: true, selected: true, score: 5 }),
    variant({ id: "newer", score: 50, createdAt: "2026-02-01T00:00:00.000Z" }),
  ];
  assert.deepEqual(directionCards(list).map((v) => v.id), ["act", "chosen", "high", "newer", "low", "none"]);
  assert.equal(hasReplaceableDirections(list), true);
  assert.equal(hasReplaceableDirections([variant({ selected: true }), variant({ kind: "CRITIQUE" })]), false);
  assert.equal(hasReplaceableDirections([]), false);
});

test("canApply: locked, no preview, unsaved edits, moved revision", () => {
  const ok = { queueIdle: true, locked: false, previewBaseRevision: 4, currentRevision: 4 };
  assert.equal(canApply(ok), null);
  assert.match(canApply({ ...ok, locked: true }) ?? "", /ล็อก/);
  assert.match(canApply({ ...ok, queueIdle: false }) ?? "", /ยังไม่ได้บันทึก/);
  assert.match(canApply({ ...ok, currentRevision: 5 }) ?? "", /เสนอใหม่/);
  assert.match(canApply({ ...ok, previewBaseRevision: null }) ?? "", /ยังไม่มี/);
});

test("previewCounters / counterText / hasOps", () => {
  const c = previewCounters({ updated: 3, dropped: ["a", "b"] });
  assert.deepEqual(c, { updated: 3, dropped: 2, changed: 0, removed: 0 });
  assert.equal(counterText("copy", c), "แก้ข้อความ 3 จุด · ข้ามที่ใช้ไม่ได้ 2 รายการ");
  const e = previewCounters({ changed: ["n1", "n2"], removed: ["n3"], dropped: [] });
  assert.equal(counterText("edit", e), "แก้ 2 ส่วน · ลบ 1 ส่วน");
  assert.deepEqual(previewCounters({}), { updated: 0, dropped: 0, changed: 0, removed: 0 });
  assert.equal(hasOps({ ops: [] }), false);
  assert.equal(hasOps({ ops: [1] }), true);
  assert.equal(hasOps(null), false);
});

test("jobs list helpers", () => {
  assert.equal(operationLabel("website_builder.critique"), "ตรวจดีไซน์");
  assert.equal(operationLabel("other.op"), "other.op");
  assert.equal(jobStatusTone("SUCCESS"), "ok");
  assert.equal(jobStatusTone("failed"), "bad");
  assert.equal(jobStatusTone("RUNNING"), "muted");
  assert.equal(jobCostText(1234, 0.0123), "1,234 โทเคน · ฿0.41");
  assert.equal(jobCostText(10, 0.00001), "10 โทเคน · <฿0.01");
  assert.equal(jobCostText(0, 0), "0 โทเคน · ฿0");
  assert.equal(jobCostText(500, null), "500 โทเคน");
});
