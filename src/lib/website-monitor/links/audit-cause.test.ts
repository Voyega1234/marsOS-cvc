import test from "node:test";
import assert from "node:assert/strict";
import { AUDIT_CAUSE, auditCauseOf } from "./audit-cause";
import { AUDIT_RULES } from "./audit-types";
import { brokenCause } from "./labels";

test("every audit rule has a cause, and there is no cause for an id that is not a rule", () => {
  for (const r of AUDIT_RULES) assert.ok(AUDIT_CAUSE[r.id], `missing cause for ${r.id}`);
  const ids = new Set(AUDIT_RULES.map((r) => r.id));
  for (const id of Object.keys(AUDIT_CAUSE)) assert.ok(ids.has(id), `cause for unknown rule ${id}`);
});

test("a cause is one short line with no emoji and no long dash", () => {
  for (const r of AUDIT_RULES) {
    const c = AUDIT_CAUSE[r.id];
    assert.ok(c.trim().length > 0 && c === c.trim(), `empty or padded cause for ${r.id}`);
    assert.ok(c.length <= 140, `cause too long for ${r.id}: ${c.length}`);
    assert.ok(!c.includes("\n"), `line break in ${r.id}`);
    assert.ok(!/[–—]/.test(c), `long dash in ${r.id}`);
    assert.ok(!/[\uD83C-\uD83E][\uDC00-\uDFFF]|[☀-➿]/.test(c), `emoji in ${r.id}`);
  }
});

test("auditCauseOf returns the cause or null", () => {
  assert.equal(auditCauseOf("page_404"), AUDIT_CAUSE.page_404);
  assert.equal(auditCauseOf("nope"), null);
  assert.equal(auditCauseOf("toString"), null);
});

test("brokenCause names the cause of a broken link by its answer", () => {
  assert.match(brokenCause(404, null), /ถูกลบ/);
  assert.match(brokenCause(410, null), /ถูกลบถาวร/);
  assert.match(brokenCause(403, null), /ปฏิเสธ/);
  assert.match(brokenCause(401, null), /login/);
  assert.match(brokenCause(429, null), /จำกัดจำนวนคำขอ/);
  assert.match(brokenCause(503, null), /เซิร์ฟเวอร์ปลายทาง/);
  assert.match(brokenCause(null, "dns"), /โดเมน/);
  assert.match(brokenCause(null, "timeout"), /ตอบช้า/);
  assert.match(brokenCause(null, "tls"), /SSL/);
  assert.match(brokenCause(null, "too_many_redirects"), /redirect/);
  // An answer this code has no wording for still gets a cause.
  for (const c of [brokenCause(418, null), brokenCause(null, "something_new"), brokenCause(null, null)]) {
    assert.ok(c.length > 0 && c.length <= 140);
  }
});
