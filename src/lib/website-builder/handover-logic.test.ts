import test from "node:test";
import assert from "node:assert/strict";
import { HANDOVER_STEPS } from "./deploy-types";
import {
  applyStepResult, checkDeploymentForHandover, confirmWordFor, deriveStatus, initialChecklist, isUuidLike, leaseActive,
  needsConfirmOf, nextStepIndex, parseChecklist, parseReport, toHandoverDto, type DeploymentFacts,
} from "./handover-logic";

const AT = "2026-01-01T00:00:00.000Z";
const UUID = "6f1c2d3e-aaaa-4bbb-8ccc-0123456789ab";

function done(upTo: number) {
  let s = initialChecklist();
  for (let i = 0; i < upTo; i++) s = applyStepResult(s, HANDOVER_STEPS[i], "done", null, AT);
  return s;
}

test("initial checklist has the seven steps in order, all todo", () => {
  const s = initialChecklist();
  assert.deepEqual(s.map((x) => x.key), Array.from(HANDOVER_STEPS));
  assert.ok(s.every((x) => x.state === "todo" && x.at === null && x.message === null && x.label.length > 0));
});

test("parseChecklist repairs broken input and keeps stored states", () => {
  assert.equal(parseChecklist("not json").length, 7);
  assert.equal(parseChecklist(null).length, 7);
  const stored = JSON.stringify([{ key: "disconnect", state: "done", at: AT, message: "x" }, { key: "nope", state: "done" }]);
  const s = parseChecklist(stored);
  assert.equal(s.length, 7);
  assert.equal(s[2].state, "done");
  assert.equal(s[2].message, "x");
  assert.equal(s[0].state, "todo");
});

test("nextStepIndex skips done and skipped, stops at todo and failed", () => {
  assert.equal(nextStepIndex(initialChecklist()), 0);
  let s = done(2);
  assert.equal(nextStepIndex(s), 2);
  s = applyStepResult(s, "disconnect", "failed", "m", AT);
  assert.equal(nextStepIndex(s), 2);
  s = applyStepResult(done(3), "remove-plugin", "skipped", "m", AT);
  assert.equal(nextStepIndex(s), 4);
  assert.equal(nextStepIndex(done(7)), -1);
});

test("applyStepResult changes one step and does not mutate the input", () => {
  const s = initialChecklist();
  const t = applyStepResult(s, "precheck", "done", "ok", AT);
  assert.equal(s[0].state, "todo");
  assert.equal(t[0].state, "done");
  assert.equal(t[0].at, AT);
  assert.equal(t[1].state, "todo");
});

test("deriveStatus", () => {
  assert.equal(deriveStatus(initialChecklist(), false), "OPEN");
  assert.equal(deriveStatus(done(2), false), "RUNNING");
  assert.equal(deriveStatus(done(2), true), "NEEDS_CONFIRMATION");
  assert.equal(deriveStatus(applyStepResult(done(0), "precheck", "failed", "m", AT), false), "INCOMPLETE");
  assert.equal(deriveStatus(done(7), false), "DONE");
  const withSkips = applyStepResult(applyStepResult(done(7), "revoke", "skipped", "m", AT), "remove-plugin", "skipped", "m", AT);
  assert.equal(deriveStatus(withSkips, false), "DONE");
});

test("needsConfirmOf names the word of the next step, only while waiting", () => {
  assert.equal(needsConfirmOf("NEEDS_CONFIRMATION", done(2)), "DISCONNECT");
  assert.equal(needsConfirmOf("NEEDS_CONFIRMATION", done(5)), "REVOKE");
  assert.equal(needsConfirmOf("RUNNING", done(2)), null);
  assert.equal(needsConfirmOf("NEEDS_CONFIRMATION", done(7)), null);
  assert.equal(confirmWordFor("verify"), null);
});

test("uuid check and lease", () => {
  assert.equal(isUuidLike(UUID), true);
  assert.equal(isUuidLike("../x"), false);
  assert.equal(isUuidLike(123), false);
  assert.deepEqual(parseReport(JSON.stringify({ appPasswordUuid: "a/b" })), {});
  assert.equal(parseReport(JSON.stringify({ appPasswordUuid: UUID })).appPasswordUuid, UUID);
  assert.equal(leaseActive({ leaseUntil: new Date(2000).toISOString() }, 1000), true);
  assert.equal(leaseActive({ leaseUntil: new Date(2000).toISOString() }, 3000), false);
  assert.equal(leaseActive({}, 1000), false);
});

test("DTO mapping never carries the password UUID or the report", () => {
  const row = {
    id: "h1", projectId: "p1", deploymentId: "d1", status: "NEEDS_CONFIRMATION",
    checklist: JSON.stringify(done(2)), notes: "n",
    bridgeRemovedAt: null, credentialsRevokedAt: null, verifiedAt: null,
    createdAt: new Date(0), updatedAt: new Date(1000),
    report: JSON.stringify({ appPasswordUuid: UUID }),
  };
  const dto = toHandoverDto(row, { projectName: "P", customerName: "C", siteUrl: "https://x.test" });
  assert.equal(dto.needsConfirm, "DISCONNECT");
  assert.equal(dto.status, "NEEDS_CONFIRMATION");
  assert.equal(dto.steps.length, 7);
  assert.equal(dto.createdAt, "1970-01-01T00:00:00.000Z");
  assert.equal(JSON.stringify(dto).includes(UUID), false);
  assert.equal("report" in dto, false);
});

const FINAL_OK: DeploymentFacts = {
  id: "d1", projectId: "p1", kind: "FINAL", status: "DONE",
  qa: JSON.stringify({ structural: null, visual: null, approval: { by: "u" } }), result: "{}",
};

test("checkDeploymentForHandover gives one clear message per failure", () => {
  assert.equal(checkDeploymentForHandover(FINAL_OK, "p1", "d1"), null);
  assert.equal(checkDeploymentForHandover(FINAL_OK, "p1", null), null);
  assert.match(checkDeploymentForHandover(FINAL_OK, "p2", "d1") ?? "", /ไม่ใช่ของโปรเจกต์/);
  assert.match(checkDeploymentForHandover({ ...FINAL_OK, kind: "PREVIEW" }, "p1", "d1") ?? "", /FINAL/);
  assert.match(checkDeploymentForHandover({ ...FINAL_OK, status: "FAILED" }, "p1", "d1") ?? "", /ยังไม่สำเร็จ/);
  assert.match(checkDeploymentForHandover({ ...FINAL_OK, result: JSON.stringify({ revertedById: "r1" }) }, "p1", "d1") ?? "", /ย้อนกลับ/);
  assert.match(checkDeploymentForHandover(FINAL_OK, "p1", "d2") ?? "", /ใหม่กว่า/);
  assert.match(checkDeploymentForHandover({ ...FINAL_OK, qa: JSON.stringify({ approval: null }) }, "p1", "d1") ?? "", /QA/);
  assert.match(checkDeploymentForHandover({ ...FINAL_OK, qa: "{}" }, "p1", "d1") ?? "", /QA/);
});
