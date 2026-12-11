import test from "node:test";
import assert from "node:assert/strict";
import { AUDIT_GUIDE, auditGuideOf } from "./audit-guide";
import { AUDIT_RULES } from "./audit-types";

test("every audit rule has a guide", () => {
  for (const r of AUDIT_RULES) assert.ok(AUDIT_GUIDE[r.id], `missing guide for ${r.id}`);
});

test("no guide for an id that is not a rule", () => {
  const ids = new Set(AUDIT_RULES.map((r) => r.id));
  for (const id of Object.keys(AUDIT_GUIDE)) assert.ok(ids.has(id), `guide for unknown rule ${id}`);
});

test("why is one non-empty sentence and there are 2 to 4 non-empty steps", () => {
  for (const r of AUDIT_RULES) {
    const g = AUDIT_GUIDE[r.id];
    assert.ok(g.why.trim().length > 0, `empty why for ${r.id}`);
    assert.ok(g.why.length <= 140, `why too long for ${r.id}: ${g.why.length}`);
    assert.ok(g.steps.length >= 2 && g.steps.length <= 4, `${r.id} has ${g.steps.length} steps`);
    for (const s of g.steps) {
      assert.ok(s.trim().length > 0, `empty step for ${r.id}`);
      assert.ok(s.length <= 130, `step too long for ${r.id}: ${s.length}`);
    }
  }
});

test("guide text has no emoji and no long dash", () => {
  for (const r of AUDIT_RULES) {
    const g = AUDIT_GUIDE[r.id];
    for (const s of [g.why, ...g.steps]) {
      assert.ok(!/[–—]/.test(s), `long dash in ${r.id}`);
      assert.ok(!/[\uD83C-\uD83E][\uDC00-\uDFFF]|[\u2600-\u27BF]/.test(s), `emoji in ${r.id}`);
    }
  }
});

test("auditGuideOf returns the guide or null", () => {
  assert.equal(auditGuideOf("page_404"), AUDIT_GUIDE.page_404);
  assert.equal(auditGuideOf("nope"), null);
  assert.equal(auditGuideOf("toString"), null);
});
