import test from "node:test";
import assert from "node:assert/strict";
import { MAX_HEALTH_HISTORY, MAX_RULE_URLS, type AuditMessageRule, type AuditWeekReport } from "./audit-model";
import {
  BAR_WIDTH,
  LEVEL_NAME,
  PART_EMPTY,
  PART_SHORT,
  PART_TAB,
  WEEK_PARTS,
  freshCountOf,
  goneLine,
  healthHistoryPoints,
  healthScoreText,
  isHealthy,
  levelShares,
  openRules,
  partEmptyText,
  partTotals,
  reportUrl,
  ruleLines,
  seoFiguresOf,
  sinceLine,
  textBars,
  watchRules,
  weekTotals,
} from "./audit-report";
import type { BrokenLinksReport, MessageTarget } from "./message";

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
  assert.equal(sinceLine(week({ since: new Date("2026-12-06T18:30:00Z") })), "ปัญหาใหม่ / ปัญหาเดิม / แก้แล้ว = เทียบกับการสแกนวันที่ 2026-12-07");
  assert.equal(sinceLine(week({ since: new Date("2026-12-06T16:59:00Z") })), "ปัญหาใหม่ / ปัญหาเดิม / แก้แล้ว = เทียบกับการสแกนวันที่ 2026-12-06");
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

// ---------- the parts and their tabs ----------

test("WEEK_PARTS: the new problems first, then the ones already there, then the fixed ones", () => {
  assert.deepEqual(WEEK_PARTS, ["fresh", "open", "fixed"]);
});

test("PART_TAB: the tab of the issues card of each part", () => {
  assert.deepEqual(PART_TAB, { fresh: "new", open: "existing", fixed: "fixed" });
  for (const part of WEEK_PARTS) assert.ok(PART_TAB[part].length > 0);
});

// ---------- reportUrl ----------

test("reportUrl: null without an app URL, or with one that has no host", () => {
  assert.equal(reportUrl(null, "m1"), null);
  assert.equal(reportUrl("", "m1"), null);
  assert.equal(reportUrl("https://", "m1"), null);
  assert.equal(reportUrl("/", "m1"), null);
  assert.equal(reportUrl("https:///", "m1", "new"), null);
});

test("reportUrl: a bare host gets https; the scheme is not doubled and trailing slashes are dropped", () => {
  const want = "https://mars.example.com/website-monitor/links/m1";
  assert.equal(reportUrl("mars.example.com", "m1"), want);
  assert.equal(reportUrl("mars.example.com/", "m1"), want);
  assert.equal(reportUrl("https://mars.example.com", "m1"), want);
  assert.equal(reportUrl("https://mars.example.com///", "m1"), want);
  assert.equal(reportUrl("http://mars.example.com/", "m1"), want);
  assert.equal(reportUrl("https://mars.example.com/app/", "m1"), "https://mars.example.com/app/website-monitor/links/m1");
});

test("reportUrl: ?issues= for each tab, no query without a tab", () => {
  const base = "https://mars.example.com/website-monitor/links/m1";
  assert.equal(reportUrl("https://mars.example.com", "m1"), base);
  assert.equal(reportUrl("https://mars.example.com", "m1", "all"), `${base}?issues=all`);
  assert.equal(reportUrl("https://mars.example.com", "m1", "new"), `${base}?issues=new`);
  assert.equal(reportUrl("https://mars.example.com", "m1", "existing"), `${base}?issues=existing`);
  assert.equal(reportUrl("https://mars.example.com", "m1", "fixed"), `${base}?issues=fixed`);
  for (const part of WEEK_PARTS) assert.equal(reportUrl("mars.example.com", "m1", PART_TAB[part]), `${base}?issues=${PART_TAB[part]}`);
});

test("reportUrl: the monitor id is encoded", () => {
  assert.equal(reportUrl("https://mars.example.com", "a b/c?d#e", "all"), "https://mars.example.com/website-monitor/links/a%20b%2Fc%3Fd%23e?issues=all");
});

// ---------- openRules ----------

test("openRules: one row per rule, the new and the already-there counts added, the fixed part left out", () => {
  const rows = openRules(
    week({
      open: [rule({ count: 4, urls: ["https://example.com/old-1", "https://example.com/old-2"] })],
      fresh: [rule({ count: 2, urls: ["https://example.com/new-1"] })],
      fixed: [rule({ count: 50, urls: ["https://example.com/fixed-1"] }), rule({ rule: "page_404", count: 9 })],
    }),
  );
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    rule: "title_missing",
    level: "error",
    count: 6,
    urls: ["https://example.com/new-1", "https://example.com/old-1", "https://example.com/old-2"],
  });
  assert.deepEqual(openRules(week()), []);
  assert.deepEqual(openRules(week({ fixed: [rule()] })), []);
});

test("openRules: the new URLs come first and a URL of both parts is listed once", () => {
  const rows = openRules(
    week({
      open: [rule({ count: 3, urls: ["https://example.com/a", "https://example.com/b", "https://example.com/c"] })],
      fresh: [rule({ count: 2, urls: ["https://example.com/c", "https://example.com/d"] })],
    }),
  );
  assert.deepEqual(rows[0].urls, ["https://example.com/c", "https://example.com/d", "https://example.com/a", "https://example.com/b"]);
  assert.equal(rows[0].count, 5);
});

test("openRules: at most MAX_RULE_URLS URLs in a row, the count is not capped, the input is not changed", () => {
  assert.equal(MAX_RULE_URLS, 100);
  const urls = (name: string, n: number) => Array.from({ length: n }, (_, i) => `https://example.com/${name}/${i}`);
  const fresh = rule({ count: 80, urls: urls("new", 80) });
  const open = rule({ count: 5000, urls: urls("old", 80) });
  const w = week({ open: [open], fresh: [fresh] });
  const [row] = openRules(w);
  assert.equal(row.count, 5080);
  assert.equal(row.urls.length, MAX_RULE_URLS);
  assert.deepEqual(row.urls.slice(0, 80), urls("new", 80));
  assert.deepEqual(row.urls.slice(80), urls("old", 20));
  assert.equal(fresh.urls.length, 80);
  assert.equal(open.urls.length, 80);
  // One part alone with more URLs than the cap.
  const [single] = openRules(week({ open: [rule({ count: 150, urls: urls("x", 150) })] }));
  assert.equal(single.urls.length, MAX_RULE_URLS);
  assert.deepEqual(single.urls, urls("x", 100));
});

test("openRules: errors, then warnings, then notices, then the most URLs, then the rule id", () => {
  const rows = openRules(
    week({
      open: [
        rule({ rule: "redirect_3xx", level: "notice", count: 99 }),
        rule({ rule: "h1_missing", level: "warning", count: 5 }),
        rule({ rule: "description_missing", level: "warning", count: 8 }),
        rule({ rule: "page_5xx", level: "error", count: 5 }),
        rule({ rule: "title_missing", level: "error", count: 2 }),
      ],
      fresh: [rule({ rule: "page_404", level: "error", count: 5 }), rule({ rule: "title_missing", level: "error", count: 1 })],
    }),
  );
  assert.deepEqual(
    rows.map((r) => [r.rule, r.count]),
    [["page_404", 5], ["page_5xx", 5], ["title_missing", 3], ["description_missing", 8], ["h1_missing", 5], ["redirect_3xx", 99]],
  );
});

test("openRules: the level of a known rule comes from the rule list, of an unknown rule from the row", () => {
  const rows = openRules(
    week({
      // Stored with the wrong level on purpose.
      open: [rule({ rule: "page_404", level: "notice" }), rule({ rule: "h1_missing", level: "error" }), rule({ rule: "retired_rule", level: "warning" })],
    }),
  );
  const level = (id: string) => rows.find((r) => r.rule === id)!.level;
  assert.equal(level("page_404"), "error");
  assert.equal(level("h1_missing"), "warning");
  assert.equal(level("retired_rule"), "warning");
});

// ---------- isHealthy, watchRules, freshCountOf ----------

const monitor = { id: "m1", name: "Shop", url: "https://example.com" };

function target(over: Partial<MessageTarget> = {}): MessageTarget {
  return {
    url: "https://example.com/gone",
    httpStatus: 404,
    error: null,
    inlinkCount: 1,
    isNew: false,
    lastOkAt: null,
    sources: [{ url: "https://example.com/blog/post-1", anchor: "Read more", area: "content" }],
    ...over,
  };
}

function broken(targets: MessageTarget[]): BrokenLinksReport {
  return { monitor, targets, pagesAffected: targets.length, newCount: 0, fixedCount: 0, pagesScanned: 100 };
}

const warningsOnly = (): AuditWeekReport =>
  week({
    open: [rule({ rule: "h1_missing", level: "warning", count: 4 }), rule({ rule: "redirect_3xx", level: "notice", count: 2 })],
    fresh: [rule({ rule: "description_missing", level: "warning", count: 5 })],
    fixed: [rule({ rule: "title_missing", level: "error", count: 9 })],
  });

test("isHealthy: an error count above zero is not healthy", () => {
  assert.equal(isHealthy({ errors: 1, week: week(), broken: null }), false);
  assert.equal(isHealthy({ errors: 12, week: warningsOnly(), broken: null }), false);
});

test("isHealthy: a broken link is not healthy; no report or an empty list is", () => {
  assert.equal(isHealthy({ errors: 0, week: week(), broken: broken([target()]) }), false);
  assert.equal(isHealthy({ errors: 0, week: week(), broken: broken([]) }), true);
  assert.equal(isHealthy({ errors: 0, week: week(), broken: null }), true);
});

test("isHealthy: an open rule of the Error level is not healthy, in the new part or in the one already there", () => {
  assert.equal(isHealthy({ errors: 0, week: week({ open: [rule()] }), broken: null }), false);
  assert.equal(isHealthy({ errors: 0, week: week({ fresh: [rule()] }), broken: null }), false);
  // The level of the rule list counts, not the stored one.
  assert.equal(isHealthy({ errors: 0, week: week({ open: [rule({ rule: "page_404", level: "notice" })] }), broken: null }), false);
  assert.equal(isHealthy({ errors: 0, week: week({ open: [rule({ rule: "h1_missing", level: "error" })] }), broken: null }), true);
  // A rule this code does not know keeps its stored level.
  assert.equal(isHealthy({ errors: 0, week: week({ open: [rule({ rule: "retired_rule", level: "error" })] }), broken: null }), false);
  assert.equal(isHealthy({ errors: 0, week: week({ open: [rule({ rule: "retired_rule", level: "warning" })] }), broken: null }), true);
});

test("isHealthy: an Error rule with no URL, or one that is fixed, does not make the site unhealthy", () => {
  assert.equal(isHealthy({ errors: 0, week: week({ open: [rule({ count: 0 })] }), broken: null }), true);
  assert.equal(isHealthy({ errors: 0, week: week({ fixed: [rule({ count: 9 })] }), broken: null }), true);
});

test("isHealthy: warnings and notices only is healthy", () => {
  assert.equal(isHealthy({ errors: 0, week: warningsOnly(), broken: null }), true);
  assert.equal(isHealthy({ errors: 0, week: warningsOnly(), broken: broken([]) }), true);
});

test("watchRules: the open rules below the Error level, warnings first, then notices, then the most URLs", () => {
  const rows = watchRules(
    week({
      open: [
        rule({ rule: "redirect_3xx", level: "notice", count: 99 }),
        rule({ rule: "h1_missing", level: "warning", count: 4 }),
        rule({ rule: "title_missing", level: "error", count: 7 }),
        rule({ rule: "og_tags_missing", level: "notice", count: 0 }),
      ],
      fresh: [rule({ rule: "description_missing", level: "warning", count: 5 }), rule({ rule: "h1_missing", level: "warning", count: 2 })],
      fixed: [rule({ rule: "image_no_alt", level: "warning", count: 30 })],
    }),
  );
  assert.deepEqual(
    rows.map((r) => [r.rule, r.level, r.count]),
    [["h1_missing", "warning", 6], ["description_missing", "warning", 5], ["redirect_3xx", "notice", 99]],
  );
  assert.deepEqual(watchRules(week({ open: [rule()], fresh: [rule({ rule: "page_404" })] })), []);
  assert.deepEqual(watchRules(week()), []);
});

test("freshCountOf: the URLs of a rule in the new part, 0 for a rule that is not new", () => {
  const w = week({
    open: [rule({ rule: "h1_missing", level: "warning", count: 4 })],
    fresh: [rule({ rule: "description_missing", level: "warning", count: 5 }), rule({ rule: "description_missing", level: "warning", count: 2 }), rule({ count: 1 })],
    fixed: [rule({ rule: "page_404", count: 8 })],
  });
  assert.equal(freshCountOf(w, "description_missing"), 7);
  assert.equal(freshCountOf(w, "title_missing"), 1);
  assert.equal(freshCountOf(w, "h1_missing"), 0);
  assert.equal(freshCountOf(w, "page_404"), 0);
  assert.equal(freshCountOf(w, "no_such_rule"), 0);
});

// ---------- SEO Health ----------

test("healthScoreText: the score out of 100 with its band; the bands change at 30/31, 70/71 and 90/91", () => {
  assert.equal(healthScoreText(82), "82 / 100 · Good");
  assert.equal(healthScoreText(0), "0 / 100 · Weak");
  assert.equal(healthScoreText(30), "30 / 100 · Weak");
  assert.equal(healthScoreText(31), "31 / 100 · Fair");
  assert.equal(healthScoreText(70), "70 / 100 · Fair");
  assert.equal(healthScoreText(71), "71 / 100 · Good");
  assert.equal(healthScoreText(90), "90 / 100 · Good");
  assert.equal(healthScoreText(91), "91 / 100 · Excellent");
  assert.equal(healthScoreText(100), "100 / 100 · Excellent");
});

test("seoFiguresOf: a summary without the figures gives nulls", () => {
  const none = { pages: null, pagesAdded: null, pagesRemoved: null, maxDepth: null, avgTtfbMs: null };
  for (const summary of [null, undefined, "text", 5, [], {}, { seo: null }, { seo: "x" }, { seo: 7 }, { other: { pages: 3 } }]) {
    assert.deepEqual(seoFiguresOf(summary), none, JSON.stringify(summary));
  }
});

test("seoFiguresOf: a value that is not a number, not finite or below zero is null, the others are kept", () => {
  assert.deepEqual(
    seoFiguresOf({ seo: { pages: "120", pagesAdded: Number.NaN, pagesRemoved: -1, maxDepth: Number.POSITIVE_INFINITY, avgTtfbMs: 420 } }),
    { pages: null, pagesAdded: null, pagesRemoved: null, maxDepth: null, avgTtfbMs: 420 },
  );
  assert.deepEqual(seoFiguresOf({ seo: { pages: null, pagesAdded: true, pagesRemoved: {}, maxDepth: [3] } }), {
    pages: null,
    pagesAdded: null,
    pagesRemoved: null,
    maxDepth: null,
    avgTtfbMs: null,
  });
});

test("seoFiguresOf: valid figures are whole numbers, zero stays zero, nothing else is returned", () => {
  const f = seoFiguresOf({ seo: { pages: 120, pagesAdded: 0, pagesRemoved: 3, maxDepth: 4, avgTtfbMs: 419.6, extra: 9 }, health: 80 });
  assert.deepEqual(f, { pages: 120, pagesAdded: 0, pagesRemoved: 3, maxDepth: 4, avgTtfbMs: 420 });
  assert.ok(!("history" in f));
});

const round = (iso: string, score: number) => ({ at: new Date(iso), score });

test("healthHistoryPoints: fewer than two rounds give no point", () => {
  assert.deepEqual(healthHistoryPoints([]), []);
  assert.deepEqual(healthHistoryPoints([round("2026-12-14T03:00:00Z", 80)]), []);
});

test("healthHistoryPoints: oldest first, the label is the Bangkok month and day, the value is the score", () => {
  const points = healthHistoryPoints([
    round("2026-12-06T16:59:00Z", 70),
    // 00:30 of the next day in Bangkok.
    round("2026-12-06T17:30:00Z", 75),
    round("2026-12-14T03:00:00Z", 82),
  ]);
  assert.deepEqual(points, [
    { label: "12-06", value: 70 },
    { label: "12-07", value: 75 },
    { label: "12-14", value: 82 },
  ]);
});

test("healthHistoryPoints: a second and a third round of the same day get #2 and #3", () => {
  const points = healthHistoryPoints([
    round("2026-12-14T01:00:00Z", 60),
    round("2026-12-14T05:00:00Z", 65),
    round("2026-12-14T09:00:00Z", 70),
    round("2026-12-15T01:00:00Z", 75),
  ]);
  assert.deepEqual(points.map((p) => p.label), ["12-14", "12-14 #2", "12-14 #3", "12-15"]);
  assert.deepEqual(points.map((p) => p.value), [60, 65, 70, 75]);
});

test("healthHistoryPoints: at most MAX_HEALTH_HISTORY rounds, the latest ones", () => {
  assert.equal(MAX_HEALTH_HISTORY, 8);
  const history = Array.from({ length: 12 }, (_, i) => round(`2026-12-${String(i + 1).padStart(2, "0")}T03:00:00Z`, 50 + i));
  const points = healthHistoryPoints(history);
  assert.equal(points.length, MAX_HEALTH_HISTORY);
  assert.deepEqual(points.map((p) => p.label), ["12-05", "12-06", "12-07", "12-08", "12-09", "12-10", "12-11", "12-12"]);
  assert.deepEqual(points.map((p) => p.value), [54, 55, 56, 57, 58, 59, 60, 61]);
  assert.equal(healthHistoryPoints(history.slice(0, MAX_HEALTH_HISTORY)).length, MAX_HEALTH_HISTORY);
});

test("healthHistoryPoints: the labels are unique and at most 20 characters, also with every round on one day", () => {
  const sameDay = Array.from({ length: 12 }, (_, i) => round(`2026-12-14T${String(i + 1).padStart(2, "0")}:00:00Z`, 40 + i));
  const mixed = [round("2026-12-13T03:00:00Z", 1), round("2026-12-13T04:00:00Z", 2), round("2026-12-14T03:00:00Z", 3), round("2026-12-14T04:00:00Z", 4)];
  for (const history of [sameDay, mixed]) {
    const labels = healthHistoryPoints(history).map((p) => p.label);
    assert.equal(new Set(labels).size, labels.length);
    for (const l of labels) assert.ok(l.length > 0 && l.length <= 20, l);
  }
  // The numbering starts again inside the rounds that are kept: the first kept round of a day has no number.
  assert.deepEqual(healthHistoryPoints(sameDay).map((p) => p.label), ["12-14", "12-14 #2", "12-14 #3", "12-14 #4", "12-14 #5", "12-14 #6", "12-14 #7", "12-14 #8"]);
});
