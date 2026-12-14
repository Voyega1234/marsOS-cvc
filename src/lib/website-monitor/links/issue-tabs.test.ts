import test from "node:test";
import assert from "node:assert/strict";
import type { AuditRuleRow } from "./audit-types";
import type { BrokenTargetDto } from "./types";
import {
  ISSUE_TABS, ISSUE_TAB_LABEL, brokenOfTab, brokenRoundStart, issueOnlyOf, issueTabOf, missingTotal, rowsOfTab, tabCount,
} from "./issue-tabs";

function rule(over: Partial<AuditRuleRow> & { rule: string }): AuditRuleRow {
  return { level: "error", crawled: 0, change: 0, added: 0, fresh: 0, removed: 0, missing: 0, ...over };
}

function target(over: Partial<BrokenTargetDto> & { targetUrl: string }): BrokenTargetDto {
  return {
    httpStatus: 404, error: null, internal: true, inlinkCount: 1, firstSeenAt: "2026-12-01T00:00:00.000Z", lastSeenAt: "2026-12-10T00:00:00.000Z",
    lastOkAt: null, resolvedAt: null, isNew: false, sources: [], ...over,
  };
}

test("the four tabs keep their ids, order and labels", () => {
  assert.deepEqual([...ISSUE_TABS], ["all", "new", "existing", "fixed"]);
  assert.equal(ISSUE_TAB_LABEL.all, "ปัญหาทั้งหมด");
  assert.equal(ISSUE_TAB_LABEL.new, "ปัญหาใหม่");
  assert.equal(ISSUE_TAB_LABEL.existing, "ปัญหาเดิม");
  assert.equal(ISSUE_TAB_LABEL.fixed, "ปัญหาที่ได้รับการแก้ไขแล้ว");
});

test("issueTabOf and issueOnlyOf ignore every value that is not theirs", () => {
  for (const t of ISSUE_TABS) assert.equal(issueTabOf(t), t);
  for (const v of [null, undefined, "", "ALL", "open", "resolved", "new ", "constructor", "toString"]) assert.equal(issueTabOf(v), null);
  assert.equal(issueOnlyOf("new"), "new");
  assert.equal(issueOnlyOf("existing"), "existing");
  assert.equal(issueOnlyOf("fixed"), "fixed");
  for (const v of [null, undefined, "", "all", "open", "resolved", "Fixed", "constructor"]) assert.equal(issueOnlyOf(v), null);
});

test("tabCount: new and existing add up to all, fixed counts removed only", () => {
  const r = rule({ rule: "a", crawled: 10, added: 2, fresh: 3, removed: 4, missing: 6 });
  assert.equal(tabCount(r, "all"), 10);
  assert.equal(tabCount(r, "new"), 5);
  assert.equal(tabCount(r, "existing"), 5);
  assert.equal(tabCount(r, "fixed"), 4);
  assert.equal(tabCount(r, "new") + tabCount(r, "existing"), tabCount(r, "all"));
  // Never below zero, whatever a stored summary holds.
  assert.equal(tabCount(rule({ rule: "b", crawled: 1, added: 2, fresh: 2 }), "existing"), 0);
});

test("rowsOfTab keeps only rules with URLs in the tab, errors first, larger count first", () => {
  const rules = [
    rule({ rule: "n1", level: "notice", crawled: 50, added: 50 }),
    rule({ rule: "e1", level: "error", crawled: 2, added: 1 }),
    rule({ rule: "e2", level: "error", crawled: 9 }),
    rule({ rule: "w1", level: "warning", crawled: 0, removed: 3, missing: 2 }),
    rule({ rule: "w2", level: "warning", crawled: 0, missing: 7 }),
  ];
  assert.deepEqual(rowsOfTab(rules, "all").map((r) => r.rule), ["e2", "e1", "n1"]);
  assert.deepEqual(rowsOfTab(rules, "new").map((r) => r.rule), ["e1", "n1"]);
  assert.deepEqual(rowsOfTab(rules, "existing").map((r) => r.rule), ["e2", "e1"]);
  assert.deepEqual(rowsOfTab(rules, "fixed").map((r) => r.rule), ["w1"]);
  assert.equal(missingTotal(rules), 9);
  // The input is not reordered.
  assert.equal(rules[0].rule, "n1");
});

test("brokenRoundStart: the newest finished scan on the live state, the viewed scan on an earlier round", () => {
  const scan = (id: string, startedAt: string) => ({ id, startedAt }) as never;
  assert.equal(brokenRoundStart(null), null);
  assert.equal(brokenRoundStart({ isLatest: true, viewScan: null, scans: [] }), null);
  assert.equal(brokenRoundStart({ isLatest: true, viewScan: null, scans: [scan("b", "2026-12-10T02:00:00.000Z"), scan("a", "2026-12-03T02:00:00.000Z")] }), "2026-12-10T02:00:00.000Z");
  assert.equal(brokenRoundStart({ isLatest: false, viewScan: scan("a", "2026-12-03T02:00:00.000Z"), scans: [scan("b", "2026-12-10T02:00:00.000Z")] }), "2026-12-03T02:00:00.000Z");
  // An earlier round whose scan row is gone: the start is unknown, never the start of another round.
  assert.equal(brokenRoundStart({ isLatest: false, viewScan: null, scans: [scan("b", "2026-12-10T02:00:00.000Z")] }), null);
});

test("brokenOfTab splits the open list by isNew and limits the fixed list to the round", () => {
  const open = [target({ targetUrl: "https://example.com/a", isNew: true }), target({ targetUrl: "https://example.com/b" }), target({ targetUrl: "https://example.com/c" })];
  const fixed = [
    target({ targetUrl: "https://example.com/x", resolvedAt: "2026-12-10T03:00:00.000Z" }),
    target({ targetUrl: "https://example.com/y", resolvedAt: "2026-12-03T03:00:00.000Z" }),
    target({ targetUrl: "https://example.com/z", resolvedAt: null }),
  ];
  const start = "2026-12-10T02:00:00.000Z";
  assert.deepEqual(brokenOfTab("all", open, fixed, start).items.map((t) => t.targetUrl), ["https://example.com/a", "https://example.com/b", "https://example.com/c"]);
  assert.deepEqual(brokenOfTab("new", open, fixed, start).items.map((t) => t.targetUrl), ["https://example.com/a"]);
  assert.deepEqual(brokenOfTab("existing", open, fixed, start).items.map((t) => t.targetUrl), ["https://example.com/b", "https://example.com/c"]);
  const inRound = brokenOfTab("fixed", open, fixed, start);
  assert.equal(inRound.inRound, true);
  assert.deepEqual(inRound.items.map((t) => t.targetUrl), ["https://example.com/x"]);
  // Start of the round unknown: the whole fixed list, flagged so the screen names its real window.
  for (const unknown of [null, "", "not a date"]) {
    const whole = brokenOfTab("fixed", open, fixed, unknown);
    assert.equal(whole.inRound, false);
    assert.equal(whole.items.length, 3);
  }
});
