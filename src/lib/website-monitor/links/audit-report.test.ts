import test from "node:test";
import assert from "node:assert/strict";
import type { AuditMessageRule, AuditWeekReport } from "./audit-model";
import {
  BAR_WIDTH,
  LEVEL_NAME,
  PART_EMPTY,
  PART_SHORT,
  goneLine,
  levelShares,
  partEmptyText,
  partTotals,
  ruleLines,
  sinceLine,
  textBars,
  weekTotals,
} from "./audit-report";

function rule(over: Partial<AuditMessageRule> = {}): AuditMessageRule {
  return { rule: "title_missing", level: "error", count: 3, urls: ["https://example.com/a"], ...over };
}

function week(over: Partial<AuditWeekReport> = {}): AuditWeekReport {
  return { since: new Date("2026-12-01T00:00:00Z"), open: [], fixed: [], fresh: [], gone: 0, ...over };
}

test("partTotals sums by level and in total", () => {
  const t = partTotals([
    rule({ level: "error", count: 4 }),
    rule({ rule: "page_404", level: "error", count: 1 }),
    rule({ rule: "h1_missing", level: "warning", count: 7 }),
    rule({ rule: "redirect_3xx", level: "notice", count: 2 }),
  ]);
  assert.deepEqual(t, { total: 14, error: 5, warning: 7, notice: 2 });
  assert.deepEqual(partTotals([]), { total: 0, error: 0, warning: 0, notice: 0 });
});

test("weekTotals gives the totals of the three parts", () => {
  const t = weekTotals(
    week({
      open: [rule({ count: 2 })],
      fixed: [rule({ rule: "h1_missing", level: "warning", count: 5 })],
      fresh: [rule({ rule: "redirect_3xx", level: "notice", count: 1 }), rule({ count: 3 })],
    }),
  );
  assert.deepEqual(t.open, { total: 2, error: 2, warning: 0, notice: 0 });
  assert.deepEqual(t.fixed, { total: 5, error: 0, warning: 5, notice: 0 });
  assert.deepEqual(t.fresh, { total: 4, error: 3, warning: 0, notice: 1 });
});

test("ruleLines: one line per rule across the parts; now = open + fresh and does not include fixed", () => {
  const lines = ruleLines(
    week({
      open: [rule({ count: 4 })],
      fixed: [rule({ count: 10 })],
      fresh: [rule({ count: 2 })],
    }),
  );
  assert.equal(lines.length, 1);
  assert.deepEqual(lines[0], { rule: "title_missing", level: "error", now: 6, open: 4, fresh: 2, fixed: 10 });
});

test("ruleLines: a rule only fixed has now 0", () => {
  const lines = ruleLines(week({ fixed: [rule({ rule: "page_404", count: 3 })] }));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].now, 0);
  assert.equal(lines[0].fixed, 3);
});

test("ruleLines: errors, then warnings, then notices, then larger now, then more fixed, then rule id", () => {
  const lines = ruleLines(
    week({
      open: [
        rule({ rule: "redirect_3xx", level: "notice", count: 99 }),
        rule({ rule: "h1_missing", level: "warning", count: 5 }),
        rule({ rule: "description_missing", level: "warning", count: 8 }),
        rule({ rule: "page_404", level: "error", count: 1 }),
        rule({ rule: "title_missing", level: "error", count: 2 }),
      ],
      fresh: [rule({ rule: "page_404", level: "error", count: 4 })],
    }),
  );
  assert.deepEqual(
    lines.map((l) => l.rule),
    ["page_404", "title_missing", "description_missing", "h1_missing", "redirect_3xx"],
  );
});

test("ruleLines: ties on now go to the rule with more fixed, then to the rule id", () => {
  const lines = ruleLines(
    week({
      open: [rule({ rule: "title_missing", count: 2 }), rule({ rule: "page_404", count: 2 }), rule({ rule: "page_5xx", count: 2 })],
      fixed: [rule({ rule: "title_missing", count: 9 })],
    }),
  );
  assert.deepEqual(lines.map((l) => l.rule), ["title_missing", "page_404", "page_5xx"]);
});

test("ruleLines: the level of a known rule comes from the rule list, of an unknown rule from the row", () => {
  const lines = ruleLines(
    week({
      // Stored with the wrong level on purpose.
      open: [rule({ rule: "page_404", level: "notice" }), rule({ rule: "h1_missing", level: "error" }), rule({ rule: "retired_rule", level: "warning" })],
    }),
  );
  const level = (id: string) => lines.find((l) => l.rule === id)!.level;
  assert.equal(level("page_404"), "error");
  assert.equal(level("h1_missing"), "warning");
  assert.equal(level("retired_rule"), "warning");
});

test("textBars: the longest value gets BAR_WIDTH blocks, any value above zero at least one, zero a thin mark", () => {
  const lines = textBars([
    { label: "A", value: 1000 },
    { label: "B", value: 1 },
    { label: "C", value: 500 },
    { label: "D", value: 0 },
  ]);
  assert.equal(lines[0], `${"█".repeat(BAR_WIDTH)} A 1,000`);
  assert.equal(lines[1], "█ B 1");
  assert.equal(lines[2], `${"█".repeat(BAR_WIDTH / 2)} C 500`);
  assert.equal(lines[3], "▏ D 0");
});

test("textBars: all zero gives the thin mark on every line; a custom width is respected", () => {
  assert.deepEqual(
    textBars([
      { label: "A", value: 0 },
      { label: "B", value: 0 },
    ]),
    ["▏ A 0", "▏ B 0"],
  );
  assert.equal(textBars([{ label: "A", value: 4 }], 5)[0], "█████ A 4");
  assert.deepEqual(textBars([]), []);
});

test("levelShares: percents, a level above zero is never 0%, all zero gives 0", () => {
  const s = levelShares(50, 50, 0);
  assert.deepEqual(s.map((x) => [x.level, x.value, x.percent]), [["error", 50, 50], ["warning", 50, 50], ["notice", 0, 0]]);
  const tiny = levelShares(1, 0, 100000);
  assert.equal(tiny.find((x) => x.level === "error")!.percent, 1);
  assert.equal(tiny.find((x) => x.level === "warning")!.percent, 0);
  assert.ok(tiny.every((x) => x.percent <= 100));
  assert.deepEqual(levelShares(0, 0, 0).map((x) => x.percent), [0, 0, 0]);
  assert.deepEqual(levelShares(-5, 0, 0).map((x) => [x.value, x.percent]), [[0, 0], [0, 0], [0, 0]]);
});

test("sinceLine: the Bangkok date of the compared scan, or the first-scan sentence", () => {
  assert.equal(sinceLine(week({ since: new Date("2026-12-06T18:30:00Z") })), "สัปดาห์นี้ = เทียบกับการสแกนวันที่ 2026-12-07");
  assert.equal(sinceLine(week({ since: new Date("2026-12-06T16:59:00Z") })), "สัปดาห์นี้ = เทียบกับการสแกนวันที่ 2026-12-06");
  assert.equal(sinceLine(week({ since: null })), "สแกนครั้งแรกของเว็บนี้ ทุกปัญหานับเป็นปัญหาใหม่");
});

test("partEmptyText: the first scan changes the text of the open and fixed parts only", () => {
  const first = week({ since: null });
  const later = week();
  assert.notEqual(partEmptyText("open", first), PART_EMPTY.open);
  assert.notEqual(partEmptyText("fixed", first), PART_EMPTY.fixed);
  assert.equal(partEmptyText("fresh", first), PART_EMPTY.fresh);
  assert.equal(partEmptyText("fresh", later), PART_EMPTY.fresh);
  assert.equal(partEmptyText("open", later), PART_EMPTY.open);
  assert.equal(partEmptyText("fixed", later), PART_EMPTY.fixed);
});

test("goneLine: empty for 0, the number otherwise", () => {
  assert.equal(goneLine(week({ gone: 0 })), "");
  assert.ok(goneLine(week({ gone: 7 })).includes("7"));
  assert.ok(goneLine(week({ gone: 1234 })).includes("1,234"));
});

test("names that go into charts and table headers are at most 20 characters", () => {
  for (const v of Object.values(PART_SHORT)) assert.ok(v.length <= 20, v);
  for (const v of Object.values(LEVEL_NAME)) assert.ok(v.length <= 20, v);
});
