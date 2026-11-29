import test from "node:test";
import assert from "node:assert/strict";
import type { DeploymentDto } from "@/lib/website-builder/deploy-types";
import {
  failureDelayMs, nextDelayMs, phaseStates, pickCurrent, progressPercent, safeHref, shouldGiveUp, shouldPoll, typedMatches, warningText,
} from "./push-logic";

const dep = (id: string, status: string): DeploymentDto => ({ id, status } as unknown as DeploymentDto);

test("pickCurrent prefers the newest non-final, else the newest", () => {
  assert.equal(pickCurrent([]), null);
  assert.equal(pickCurrent([dep("a", "DONE"), dep("b", "WAITING"), dep("c", "RUNNING")])?.id, "b");
  assert.equal(pickCurrent([dep("a", "DONE"), dep("b", "FAILED")])?.id, "a");
});

test("shouldPoll stops on final and on NEEDS_CONFIRMATION", () => {
  for (const s of ["QUEUED", "RUNNING", "WAITING"]) assert.equal(shouldPoll(s), true);
  for (const s of ["NEEDS_CONFIRMATION", "DONE", "FAILED", "ROLLED_BACK", "CANCELLED"]) assert.equal(shouldPoll(s), false);
});

test("nextDelayMs respects the minimum and the busy delay", () => {
  assert.equal(nextDelayMs({ retryAfterMs: 0, busy: false }), 800);
  assert.equal(nextDelayMs({ retryAfterMs: 300, busy: false }), 800);
  assert.equal(nextDelayMs({ retryAfterMs: 1500, busy: false }), 1500);
  assert.equal(nextDelayMs({ retryAfterMs: 0, busy: true }), 2000);
  assert.equal(nextDelayMs({ retryAfterMs: 5000, busy: true }), 5000);
  assert.equal(nextDelayMs({ retryAfterMs: NaN, busy: false }), 800);
});

test("failure handling gives up after 5 and backs off", () => {
  assert.equal(shouldGiveUp(4), false);
  assert.equal(shouldGiveUp(5), true);
  assert.equal(failureDelayMs(1), 2000);
  assert.equal(failureDelayMs(10), 8000);
});

test("phaseStates marks done / current / waiting", () => {
  const s = phaseStates({ kind: "PREVIEW", status: "RUNNING", phase: "caps" });
  assert.equal(s[0].state, "done");
  assert.equal(s[1].state, "current");
  assert.equal(s[2].state, "waiting");
  assert.ok(s.every((x) => x.phase !== "rollback"));
  assert.ok(phaseStates({ kind: "FINAL", status: "DONE", phase: "finalize" }).every((x) => x.state === "done"));
  assert.ok(phaseStates({ kind: "FINAL", status: "QUEUED", phase: null }).every((x) => x.state === "waiting"));
  const r = phaseStates({ kind: "ROLLBACK", status: "RUNNING", phase: "rollback" });
  assert.equal(r.length, 1);
  assert.equal(r[0].state, "current");
});

test("progressPercent, typedMatches, safeHref", () => {
  assert.equal(progressPercent(null), null);
  assert.equal(progressPercent({ done: 1, total: 0 }), null);
  assert.equal(progressPercent({ done: 1, total: 4 }), 25);
  assert.equal(progressPercent({ done: 9, total: 4 }), 100);
  assert.equal(typedMatches(" FORCE ", "FORCE"), true);
  assert.equal(typedMatches("force", "FORCE"), false);
  assert.equal(typedMatches("", ""), false);
  assert.equal(safeHref("https://a.com/x"), "https://a.com/x");
  assert.equal(safeHref("javascript:alert(1)"), null);
});

test("warningText gives Thai text for known codes and keeps an unknown warning as it is", () => {
  assert.match(warningText("W_P1_SKIPPED", "navigation.json is not applied by this bridge version"), /^เมนูของเว็บ \(navigation\.json\)/);
  assert.equal(warningText("W_P1_SKIPPED", "templates/header.json is not applied by this bridge version"), "templates/header.json ยังไม่ถูกนำไปใช้ใน Bridge เวอร์ชันนี้");
  // A name with anything but plain name characters is not repeated.
  assert.equal(warningText("W_P1_SKIPPED", "<b>x</b> is not applied"), "บางส่วนของแพ็กเกจ ยังไม่ถูกนำไปใช้ใน Bridge เวอร์ชันนี้");
  assert.match(warningText("W_CACHE_PLUGIN", "wp-rocket is active; purge its cache."), /cache \(wp-rocket\) ทำงานอยู่/);
  assert.match(warningText("W_CACHE_PLUGIN", "?? is active"), /ปลั๊กอิน cache ทำงานอยู่/);
  assert.match(warningText("W_CAP_YOAST", "Yoast SEO is not active."), /Yoast SEO/);
  assert.equal(warningText("W_NEW", "something else"), "something else");
});
