import test from "node:test";
import assert from "node:assert/strict";
import { auditCauseOf } from "./audit-cause";
import type { AuditMessageInput, AuditMessageRule, AuditWeekReport } from "./audit-model";
import {
  MAX_BROKEN_TARGETS_IN_AUDIT_MESSAGE,
  MAX_RULES_IN_AUDIT_MESSAGE,
  MAX_URLS_PER_RULE,
  MAX_WATCH_RULES_IN_AUDIT_MESSAGE,
  auditMessage,
} from "./audit-message";
import { PART_EMPTY, isHealthy, sinceLine } from "./audit-report";
import { AUDIT_RULES, AUDIT_RULE_BY_ID } from "./audit-types";
import { brokenCause } from "./labels";
import { MAX_MESSAGE_CHARS, type BrokenLinksReport, type MessageTarget } from "./message";

const monitor = { id: "m1", name: "Shop <A&B>", url: "https://example.com" };

const HEADINGS = ["*1. ปัญหาทั้งหมด*", "*2. ปัญหาใหม่*", "*3. ปัญหาเดิม*", "*4. ปัญหาที่ได้รับการแก้ไขแล้ว*"];
const BROKEN_HEADING = "*Broken Links*";
const WATCH_HEADING = "*ข้อควรระวัง*";
const APP = "https://mars.example.com";
const REPORT = "https://mars.example.com/website-monitor/links/m1";
const CUT_NOTE = "… ดูทั้งหมดในรายงาน";
const LEVEL_ICONS = [":red_circle:", ":large_orange_circle:", ":large_blue_circle:"];
const VERDICT_HEALTHY = ":white_check_mark: *เว็บปกติ ไม่มีปัญหาที่ต้องแก้*";
const SINCE = new Date("2026-12-06T18:30:00Z");

function rule(over: Partial<AuditMessageRule> = {}): AuditMessageRule {
  return {
    rule: "title_missing",
    level: "error",
    count: 3,
    urls: ["https://example.com/a", "https://example.com/b?x=1", "https://example.com/c"],
    ...over,
  };
}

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

function brokenReport(targets: MessageTarget[], over: Partial<BrokenLinksReport> = {}): BrokenLinksReport {
  return { monitor, targets, pagesAffected: 2, newCount: 0, fixedCount: 0, pagesScanned: 100, ...over };
}

function week(over: Partial<AuditWeekReport> = {}): AuditWeekReport {
  return {
    since: SINCE,
    open: [rule({ urls: ["https://example.com/only-open"] })],
    fixed: [rule({ rule: "h1_missing", level: "warning", count: 2, urls: ["https://example.com/only-fixed"] })],
    fresh: [rule({ rule: "description_missing", level: "warning", count: 5 })],
    gone: 0,
    ...over,
  };
}

function input(over: Partial<AuditMessageInput> = {}): AuditMessageInput {
  return {
    monitor,
    healthScore: 87,
    previousHealthScore: 85,
    errors: 12,
    previousErrors: 9,
    warnings: 40,
    notices: 8,
    internalUrls: 512,
    week: week(),
    broken: brokenReport([target({ isNew: true })]),
    truncated: false,
    ...over,
  };
}

const emptyWeek = (since: Date | null = SINCE): AuditWeekReport => ({ since, open: [], fixed: [], fresh: [], gone: 0 });

function worstCase(): AuditMessageInput {
  const ids = ["title_missing", "page_404", "broken_image", "h1_missing", "title_duplicate", "redirect_3xx", "description_missing", "links_to_broken"];
  const longUrl = (i: number) => `https://example.com/${"z".repeat(1480)}-${i}`;
  const rules = (base: number) =>
    ids.map((id, i) => rule({ rule: id, level: i < 4 ? "error" : "warning", count: 900 - i, urls: [longUrl(base + i), longUrl(base + i + 1), longUrl(base + i + 2)] }));
  const targets = Array.from({ length: 30 }, (_, i) =>
    target({
      url: longUrl(1000 + i),
      inlinkCount: 5,
      isNew: i % 2 === 0,
      sources: [1, 2, 3].map((n) => ({ url: longUrl(2000 + n * 100 + i), anchor: "a".repeat(80), area: "content" })),
    }),
  );
  return input({
    week: week({ open: rules(0), fixed: rules(100), fresh: rules(200), gone: 12 }),
    broken: brokenReport(targets),
    truncated: true,
  });
}

function indexOfAll(text: string, needles: string[]): number[] {
  return needles.map((n) => text.indexOf(n));
}

function assertInOrder(text: string, needles: string[]): void {
  const at = indexOfAll(text, needles);
  for (let i = 0; i < at.length; i++) {
    assert.ok(at[i] >= 0, `missing: ${needles[i]}`);
    if (i > 0) assert.ok(at[i] > at[i - 1], `out of order: ${needles[i]}`);
  }
}

/** The lines of one section: from the line that starts with `start` up to the next blank line. */
function section(text: string, start: string): string[] {
  const lines = text.split("\n");
  const from = lines.findIndex((l) => l.startsWith(start));
  assert.ok(from >= 0, `missing section: ${start}`);
  const len = lines.slice(from).indexOf("");
  return len < 0 ? lines.slice(from) : lines.slice(from, from + len);
}

const isRuleLine = (l: string) => LEVEL_ICONS.some((icon) => l.startsWith(`${icon} `)) || l.startsWith(":white_check_mark: ");

/** A site with nothing to fix: no error, no broken link, only warnings and notices open. */
function healthyInput(over: Partial<AuditMessageInput> = {}): AuditMessageInput {
  return input({
    errors: 0,
    previousErrors: 0,
    warnings: 9,
    notices: 2,
    broken: null,
    week: week({
      open: [rule({ rule: "h1_missing", level: "warning", count: 4 }), rule({ rule: "redirect_3xx", level: "notice", count: 2 })],
      fixed: [rule({ count: 2 })],
      fresh: [rule({ rule: "description_missing", level: "warning", count: 5 })],
    }),
    ...over,
  });
}

const WATCH_IDS = AUDIT_RULES.filter((r) => r.level !== "error").map((r) => r.id);

function worstHealthyCase(): AuditMessageInput {
  const longUrl = (i: number) => `https://example.com/${"z".repeat(1480)}-${i}`;
  const rules = (base: number) =>
    WATCH_IDS.map((id, i) => rule({ rule: id, level: AUDIT_RULE_BY_ID[id].level, count: 9000 - i, urls: [longUrl(base + i), longUrl(base + i + 1), longUrl(base + i + 2)] }));
  return healthyInput({
    warnings: 123456,
    notices: 654321,
    internalUrls: 20000,
    week: week({ open: rules(0), fixed: rules(100), fresh: rules(200), gone: 12 }),
    broken: brokenReport([]),
    truncated: true,
  });
}

// ---------- the head ----------

test("head: title, verdict, health score with band and change, errors with change and the compare-date line", () => {
  const lines = auditMessage(input(), APP).split("\n");
  assert.equal(lines[0], ":mag: *SITE AUDIT* Shop &lt;A&amp;B&gt; (https://example.com)");
  assert.equal(lines[1], ":red_circle: *มีปัญหาที่ต้องแก้ 12 รายการ · Broken Links 1 ลิงก์*");
  assert.equal(lines[2], "Health score *87 / 100 · Good* (ขึ้น 2) · Errors 12 (เพิ่ม 3) · Warnings 40 · Notices 8 · ตรวจ 512 URL");
  assert.equal(lines[3], "ปัญหาใหม่ / ปัญหาเดิม / แก้แล้ว = เทียบกับการสแกนวันที่ 2026-12-07");
  assert.equal(lines[3], sinceLine(week()));
  assert.equal(lines[4], "");
});

test("head: the health score is said out of 100 with its band", () => {
  const line = (score: number) => auditMessage(input({ healthScore: score, previousHealthScore: null }), null).split("\n")[2];
  assert.ok(line(82).startsWith("Health score *82 / 100 · Good* · Errors 12"), line(82));
  assert.ok(line(30).startsWith("Health score *30 / 100 · Weak* · "), line(30));
  assert.ok(line(31).startsWith("Health score *31 / 100 · Fair* · "), line(31));
  assert.ok(line(70).startsWith("Health score *70 / 100 · Fair* · "), line(70));
  assert.ok(line(71).startsWith("Health score *71 / 100 · Good* · "), line(71));
  assert.ok(line(90).startsWith("Health score *90 / 100 · Good* · "), line(90));
  assert.ok(line(91).startsWith("Health score *91 / 100 · Excellent* · "), line(91));
});

test("verdict line: how many problems must be fixed and how many broken links, each only when there is one", () => {
  const verdict = (o: Partial<AuditMessageInput>) => auditMessage(input(o), null).split("\n")[1];
  assert.equal(verdict({}), ":red_circle: *มีปัญหาที่ต้องแก้ 12 รายการ · Broken Links 1 ลิงก์*");
  assert.equal(verdict({ broken: null }), ":red_circle: *มีปัญหาที่ต้องแก้ 12 รายการ*");
  assert.equal(verdict({ broken: brokenReport([]) }), ":red_circle: *มีปัญหาที่ต้องแก้ 12 รายการ*");
  assert.equal(verdict({ errors: 1234, broken: null }), ":red_circle: *มีปัญหาที่ต้องแก้ 1,234 รายการ*");
  // Only broken links: no error count in the line.
  assert.equal(verdict({ errors: 0, week: emptyWeek(), broken: brokenReport([target(), target({ url: "https://example.com/gone2" })]) }), ":red_circle: *Broken Links 2 ลิงก์*");
  // The error count of the scan is 0 but an Error rule is open: its URLs are what must be fixed.
  assert.equal(verdict({ errors: 0, broken: null }), ":red_circle: *มีปัญหาที่ต้องแก้ 3 รายการ*");
  // The larger of the two numbers is said.
  assert.equal(verdict({ errors: 2, broken: null }), ":red_circle: *มีปัญหาที่ต้องแก้ 3 รายการ*");
});

test("verdict line: a site with nothing to fix says so, with the check mark", () => {
  for (const o of [healthyInput(), healthyInput({ week: emptyWeek() }), healthyInput({ week: emptyWeek(null), broken: brokenReport([]) })]) {
    assert.equal(isHealthy(o), true);
    const lines = auditMessage(o, APP).split("\n");
    assert.equal(lines[1], VERDICT_HEALTHY);
    assert.ok(!lines[1].includes(":red_circle:"));
    assert.ok(lines[2].startsWith("Health score *87 / 100 · Good* (ขึ้น 2) · Errors 0 · "));
  }
});

test("score and error change texts", () => {
  const line = (o: Partial<AuditMessageInput>) => auditMessage(input({ ...o }), null).split("\n")[2];
  assert.match(line({ healthScore: 80, previousHealthScore: 85 }), /^Health score \*80 \/ 100 · Good\* \(ลง 5\) · /);
  assert.match(line({ healthScore: 85, previousHealthScore: 85 }), /^Health score \*85 \/ 100 · Good\* \(เท่าเดิม\) · /);
  assert.match(line({ healthScore: 90, previousHealthScore: null }), /^Health score \*90 \/ 100 · Good\* · /);
  assert.match(line({ healthScore: 95, previousHealthScore: 60 }), /^Health score \*95 \/ 100 · Excellent\* \(ขึ้น 35\) · /);
  assert.match(line({ errors: 5, previousErrors: 9 }), /Errors 5 \(ลด 4\)/);
  assert.match(line({ errors: 9, previousErrors: 9 }), /Errors 9 · /);
  assert.match(line({ errors: 9, previousErrors: null }), /Errors 9 · /);
});

// ---------- a site with something to fix: the order ----------

test("the four headings are always there, in order: full, empty, first scan and worst case", () => {
  const cases = [
    auditMessage(input(), APP),
    auditMessage(input({ week: emptyWeek(), broken: null }), null),
    auditMessage(input({ week: emptyWeek(null), broken: null }), null),
    auditMessage(input({ week: emptyWeek(), errors: 0, warnings: 0, notices: 0 }), null),
    auditMessage(worstCase(), APP),
  ];
  for (const text of cases) {
    for (const h of HEADINGS) assert.equal(text.split("\n").filter((l) => l.startsWith(h)).length, 1, `heading ${h}`);
    assertInOrder(text, HEADINGS);
    assert.ok(!text.includes(WATCH_HEADING));
  }
});

test("order: 1 all problems, Broken Links without a number right after it, 2 new, 3 already there, 4 fixed", () => {
  for (const text of [auditMessage(input(), APP), auditMessage(input(), null), auditMessage(worstCase(), APP)]) {
    const starts = text
      .split("\n")
      .filter((l) => l.startsWith("*"))
      .map((l) => l.slice(0, l.indexOf("*", 1) + 1));
    assert.deepEqual(starts, ["*1. ปัญหาทั้งหมด*", "*Broken Links*", "*2. ปัญหาใหม่*", "*3. ปัญหาเดิม*", "*4. ปัญหาที่ได้รับการแก้ไขแล้ว*"]);
    // Every section is set apart by one blank line.
    const lines = text.split("\n");
    for (const h of [...HEADINGS, BROKEN_HEADING]) assert.equal(lines[lines.findIndex((l) => l.startsWith(h)) - 1], "", h);
    assert.ok(!text.includes("\n\n\n"));
  }
  // The Broken Links heading has no number in front.
  assert.ok(!/\*\d+\. Broken Links/.test(auditMessage(input(), APP)));
});

test("three text bar lines under the head, new, already there, fixed, with the part totals", () => {
  const lines = auditMessage(input(), null).split("\n");
  const bars = lines.slice(5, 8);
  assert.match(bars[0], /^█+ ใหม่ 5$/);
  assert.match(bars[1], /^█+ เดิม 3$/);
  assert.match(bars[2], /^█+ แก้แล้ว 2$/);
  // The longest part has the full bar.
  assert.equal(bars[0].split(" ")[0].length, 16);
  assert.ok(bars[1].split(" ")[0].length < 16);
  assert.equal(lines[8], "");
  assert.ok(lines[9].startsWith(HEADINGS[0]));
});

// ---------- part 1: all problems ----------

test("part 1: the open total in the heading and the percent per level", () => {
  const text = auditMessage(input({ errors: 50, warnings: 50, notices: 0, broken: null }), null);
  const part = section(text, HEADINGS[0]);
  assert.equal(part[0], "*1. ปัญหาทั้งหมด* · 100 รายการ");
  assert.equal(part[1], "Errors 50 (50%) · Warnings 50 (50%) · Notices 0 (0%)");
  const small = section(auditMessage(input({ errors: 1, warnings: 0, notices: 9999, broken: null }), null), HEADINGS[0]);
  assert.equal(small[0], "*1. ปัญหาทั้งหมด* · 10,000 รายการ");
  assert.ok(small[1].includes("Errors 1 (1%)"));
  assert.ok(small[1].includes("Notices 9,999 (100%)"));
  const normal = section(auditMessage(input(), null), HEADINGS[0]);
  assert.equal(normal[0], "*1. ปัญหาทั้งหมด* · 60 รายการ");
  assert.equal(normal[1], "Errors 12 (20%) · Warnings 40 (67%) · Notices 8 (13%)");
});

test("part 1: no open problem is said in words", () => {
  const text = auditMessage(input({ errors: 0, previousErrors: 0, warnings: 0, notices: 0 }), null);
  const part = section(text, HEADINGS[0]);
  assert.equal(part[0], "*1. ปัญหาทั้งหมด*");
  assert.equal(part[1], "ไม่พบปัญหาที่เปิดอยู่ตอนนี้");
  assert.ok(!text.includes("ปัญหาทั้งหมด* · 0"));
  assert.ok(!text.includes("(0%)"));
});

test("part 1: every rule open now, new and already there added, with the new count and the cause under it", () => {
  const part = section(auditMessage(input(), APP), HEADINGS[0]);
  assert.deepEqual(part.slice(2), [
    ":red_circle: ไม่มี title หรือ title ว่าง: 3 URL",
    `    สาเหตุ: ${auditCauseOf("title_missing")}`,
    ":large_orange_circle: ไม่มี meta description: 5 URL (ใหม่ 5)",
    `    สาเหตุ: ${auditCauseOf("description_missing")}`,
  ]);
  // A fixed rule is not an open problem.
  assert.ok(!part.some((l) => l.includes("ไม่มี H1")));
  // No example URL and no advice in part 1.
  assert.ok(!part.some((l) => l.includes("<https://example.com/")));
  assert.ok(!part.some((l) => l.includes("แนะนำให้ทำ")));

  const merged = section(
    auditMessage(
      input({
        week: week({
          open: [rule({ count: 4 }), rule({ rule: "redirect_3xx", level: "notice", count: 2 })],
          fresh: [rule({ count: 1 }), rule({ rule: "h1_missing", level: "warning", count: 6 })],
          fixed: [],
        }),
      }),
      null,
    ),
    HEADINGS[0],
  );
  assert.deepEqual(
    merged.filter(isRuleLine),
    [":red_circle: ไม่มี title หรือ title ว่าง: 5 URL (ใหม่ 1)", ":large_orange_circle: ไม่มี H1: 6 URL (ใหม่ 6)", ":large_blue_circle: URL ที่ redirect (3XX): 2 URL"],
  );
});

test("part 1: the cause line is one sentence per rule; a rule this code does not know has none", () => {
  for (const id of ["title_missing", "page_404", "h1_missing", "redirect_3xx"]) {
    const cause = auditCauseOf(id);
    assert.ok(cause && cause.length > 0, id);
    const part = section(auditMessage(input({ week: week({ open: [rule({ rule: id, level: AUDIT_RULE_BY_ID[id].level })], fresh: [], fixed: [] }) }), null), HEADINGS[0]);
    const at = part.findIndex(isRuleLine);
    assert.ok(part[at].includes(AUDIT_RULE_BY_ID[id].title), id);
    assert.equal(part[at + 1], `    สาเหตุ: ${cause}`);
    assert.equal(part.filter((l) => l.startsWith("    สาเหตุ: ")).length, 1);
  }
  assert.equal(auditCauseOf("retired_rule"), null);
  const unknown = section(auditMessage(input({ week: week({ open: [rule({ rule: "retired_rule", level: "error", count: 7 })], fresh: [], fixed: [] }) }), null), HEADINGS[0]);
  assert.deepEqual(unknown.slice(2), [":red_circle: retired_rule: 7 URL"]);
});

test("more than MAX_RULES_IN_AUDIT_MESSAGE rules in a part: 5 shown and how many types are left", () => {
  assert.equal(MAX_RULES_IN_AUDIT_MESSAGE, 5);
  const ids = ["title_missing", "page_404", "broken_image", "h1_missing", "title_duplicate", "redirect_3xx", "description_missing", "page_5xx"];
  const many = ids.map((id, i) => rule({ rule: id, count: 20 - i }));
  const text = auditMessage(input({ week: week({ open: many, fixed: [], fresh: [] }), broken: null }), null);
  const open = section(text, HEADINGS[2]);
  assert.equal(open.filter((l) => l.startsWith(":red_circle:")).length, 5);
  assert.equal(open[open.length - 1], "… และอีก 3 ประเภท");
  // The heading still counts every rule.
  assert.ok(open[0].includes(`· ${many.reduce((n, r) => n + r.count, 0)} รายการ`));
  // Part 1 has the same ceiling.
  const all = section(text, HEADINGS[0]);
  assert.equal(all.filter(isRuleLine).length, 5);
  assert.equal(all.filter((l) => l.startsWith("    สาเหตุ: ")).length, 5);
  assert.equal(all[all.length - 1], "… และอีก 3 ประเภท");
  const exactly = auditMessage(input({ week: week({ open: many.slice(0, 5), fixed: [], fresh: [] }), broken: null }), null);
  assert.ok(!exactly.includes("ประเภท"));
  assert.equal(section(exactly, HEADINGS[0]).filter(isRuleLine).length, 5);
});

// ---------- Broken Links ----------

test("Broken Links: its own heading after part 1, where to fix each link and why it is broken, or no broken link", () => {
  const withLinks = auditMessage(input(), null);
  assert.deepEqual(section(withLinks, BROKEN_HEADING), [
    "*Broken Links* · 1 ลิงก์ (ต้องแก้ที่หน้าไหน)",
    "1. `404` <https://example.com/gone>  [ใหม่]",
    '    ต้องแก้ที่: <https://example.com/blog/post-1|/blog/post-1> ข้อความลิงก์ "Read more" (เนื้อหา)',
    `    สาเหตุ: ${brokenCause(404, null)}`,
  ]);
  assert.ok(!withLinks.includes("ไม่พบ Broken Links"));
  assert.ok(withLinks.indexOf(BROKEN_HEADING) > withLinks.indexOf(HEADINGS[0]));
  assert.ok(withLinks.indexOf(BROKEN_HEADING) < withLinks.indexOf(HEADINGS[1]));
  for (const broken of [null, brokenReport([])]) {
    const none = auditMessage(input({ broken }), null);
    assert.ok(section(none, HEADINGS[0]).includes("ไม่พบ Broken Links"));
    assert.ok(!none.includes("ต้องแก้ที่หน้าไหน"));
    assert.ok(!none.split("\n").some((l) => l.startsWith(BROKEN_HEADING)));
  }
});

test("Broken Links: the cause line follows the status of each link", () => {
  const targets = [
    target({ url: "https://example.com/gone" }),
    target({ url: "https://example.com/down", httpStatus: 500 }),
    target({ url: "https://example.com/slow", httpStatus: null, error: "timeout" }),
  ];
  const part = section(auditMessage(input({ broken: brokenReport(targets) }), null), BROKEN_HEADING);
  assert.equal(part[0], "*Broken Links* · 3 ลิงก์ (ต้องแก้ที่หน้าไหน)");
  const causes = part.filter((l) => l.startsWith("    สาเหตุ: "));
  assert.equal(causes.length, 3);
  for (const t of targets) {
    const at = part.findIndex((l) => l.includes(`<${t.url}>`));
    assert.ok(at > 0, t.url);
    const next = part.slice(at + 1).findIndex((l) => /^\d+\. /.test(l));
    const block = next < 0 ? part.slice(at) : part.slice(at, at + 1 + next);
    assert.equal(block[block.length - 1], `    สาเหตุ: ${brokenCause(t.httpStatus, t.error)}`);
    assert.ok(brokenCause(t.httpStatus, t.error).length > 0);
  }
});

test("at most 5 broken targets are listed and the rest is counted", () => {
  assert.equal(MAX_BROKEN_TARGETS_IN_AUDIT_MESSAGE, 5);
  const targets = Array.from({ length: 8 }, (_, i) => target({ url: `https://example.com/gone${i}` }));
  const text = auditMessage(input({ broken: brokenReport(targets) }), null);
  assert.equal((text.match(/`404` <https:\/\/example\.com\/gone/g) ?? []).length, 5);
  assert.ok(text.includes("และอีก 3 ลิงก์"));
  assert.ok(text.includes("*Broken Links* · 8 ลิงก์ (ต้องแก้ที่หน้าไหน)"));
  assert.equal(section(text, BROKEN_HEADING).filter((l) => l.startsWith("    สาเหตุ: ")).length, 5);
  const five = auditMessage(input({ week: emptyWeek(), broken: brokenReport(targets.slice(0, 5)) }), null);
  assert.ok(!five.includes("และอีก"));
});

// ---------- parts 2 to 4 ----------

test("a part with rules: total and level split in the heading, one icon line per rule", () => {
  const text = auditMessage(
    input({
      week: week({
        open: [
          rule({ rule: "title_missing", level: "error", count: 4 }),
          rule({ rule: "h1_missing", level: "warning", count: 6 }),
          rule({ rule: "redirect_3xx", level: "notice", count: 2 }),
        ],
        fixed: [rule({ rule: "page_404", level: "error", count: 1 }), rule({ rule: "h1_missing", level: "warning", count: 1 })],
        fresh: [rule({ rule: "description_missing", level: "warning", count: 5, urls: [] })],
      }),
    }),
    null,
  );
  assert.deepEqual(section(text, HEADINGS[1]), ["*2. ปัญหาใหม่* · 5 รายการ (Errors 0 · Warnings 5 · Notices 0)", ":large_orange_circle: ไม่มี meta description: 5 URL"]);
  assert.deepEqual(section(text, HEADINGS[2]), [
    "*3. ปัญหาเดิม* · 12 รายการ (Errors 4 · Warnings 6 · Notices 2)",
    ":red_circle: ไม่มี title หรือ title ว่าง: 4 URL",
    ":large_orange_circle: ไม่มี H1: 6 URL",
    ":large_blue_circle: URL ที่ redirect (3XX): 2 URL",
  ]);
  assert.deepEqual(section(text, HEADINGS[3]), [
    "*4. ปัญหาที่ได้รับการแก้ไขแล้ว* · 2 รายการ (Errors 1 · Warnings 1 · Notices 0)",
    ":white_check_mark: หน้า 404 (ไม่พบหน้า): 1 URL",
    ":white_check_mark: ไม่มี H1: 1 URL",
  ]);
});

test("every rule of part 4 has the check mark, whatever its level", () => {
  const text = auditMessage(
    input({
      week: week({
        open: [],
        fixed: [rule({ level: "error" }), rule({ rule: "h1_missing", level: "warning" }), rule({ rule: "redirect_3xx", level: "notice" })],
        fresh: [],
      }),
    }),
    null,
  );
  const lines = text.split("\n");
  const fixed = section(text, HEADINGS[3]);
  assert.ok(fixed.includes(":white_check_mark: ไม่มี title หรือ title ว่าง: 3 URL"));
  assert.ok(fixed.includes(":white_check_mark: ไม่มี H1: 3 URL"));
  assert.ok(fixed.includes(":white_check_mark: URL ที่ redirect (3XX): 3 URL"));
  // The verdict (line 1) is the only place with a level icon: no rule is open.
  assert.ok(lines[1].startsWith(":red_circle: "));
  const rest = lines.filter((_, i) => i !== 1).join("\n");
  for (const icon of LEVEL_ICONS) assert.ok(!rest.includes(icon), icon);
});

test("only part 2 lists example URLs: at most MAX_URLS_PER_RULE, then how many are left", () => {
  const text = auditMessage(
    input({
      week: week({
        open: [rule({ urls: ["https://example.com/only-open"] })],
        fixed: [rule({ rule: "h1_missing", level: "warning", urls: ["https://example.com/only-fixed"] })],
        fresh: [rule({ rule: "description_missing", level: "warning", count: 5 })],
      }),
      broken: null,
    }),
    null,
  );
  assert.equal(MAX_URLS_PER_RULE, 2);
  assert.ok(!text.includes("only-open"));
  assert.ok(!text.includes("only-fixed"));
  const lines = text.split("\n");
  const at = lines.indexOf(":large_orange_circle: ไม่มี meta description: 5 URL");
  assert.ok(at >= 0);
  assert.ok(at > lines.findIndex((l) => l.startsWith(HEADINGS[1])));
  assert.ok(at < lines.findIndex((l) => l.startsWith(HEADINGS[2])));
  assert.equal(lines[at + 1], "    <https://example.com/a|/a>");
  assert.equal(lines[at + 2], "    <https://example.com/b?x=1|/b?x=1>");
  assert.equal(lines[at + 3], "    … และอีก 3");
  // The third URL is not listed, and the URLs are listed once: not in part 1.
  assert.ok(!text.includes("<https://example.com/c|"));
  assert.equal(text.split("<https://example.com/a|").length - 1, 1);
});

test("a part with exactly the shown URLs has no 'and more' line", () => {
  const text = auditMessage(input({ week: week({ fresh: [rule({ count: 2, urls: ["https://example.com/a", "https://example.com/b"] })] }), broken: null }), null);
  assert.ok(text.includes("    <https://example.com/b|/b>"));
  assert.ok(!text.includes("… และอีก"));
});

test("empty parts show their empty text", () => {
  const text = auditMessage(input({ week: emptyWeek(), broken: null }), null);
  const lines = text.split("\n");
  for (const t of [PART_EMPTY.open, PART_EMPTY.fixed, PART_EMPTY.fresh]) assert.ok(lines.includes(t), t);
  assert.deepEqual(section(text, HEADINGS[1]), [HEADINGS[1], PART_EMPTY.fresh]);
  assert.deepEqual(section(text, HEADINGS[2]), [HEADINGS[2], PART_EMPTY.open]);
  assert.deepEqual(section(text, HEADINGS[3]), [HEADINGS[3], PART_EMPTY.fixed]);
  // Part 1 still has the counts of the scan and says there is no broken link.
  assert.deepEqual(section(text, HEADINGS[0]), ["*1. ปัญหาทั้งหมด* · 60 รายการ", "Errors 12 (20%) · Warnings 40 (67%) · Notices 8 (13%)", "ไม่พบ Broken Links"]);
});

test("first scan (since null): the already-there and the fixed part say there is nothing to compare, the new part keeps its empty text", () => {
  const text = auditMessage(input({ week: emptyWeek(null), broken: null }), null);
  const lines = text.split("\n");
  assert.equal(lines[3], "สแกนครั้งแรกของเว็บนี้ ทุกปัญหานับเป็นปัญหาใหม่");
  assert.equal(lines[lines.indexOf(HEADINGS[1]) + 1], PART_EMPTY.fresh);
  assert.equal(lines[lines.indexOf(HEADINGS[2]) + 1], "สแกนครั้งแรก ยังไม่มีข้อมูลให้เทียบ");
  assert.equal(lines[lines.indexOf(HEADINGS[3]) + 1], "สแกนครั้งแรก ยังไม่มีข้อมูลให้เทียบ");
  assert.ok(!text.includes(PART_EMPTY.open));
  assert.ok(!text.includes(PART_EMPTY.fixed));
});

test("links_to_broken in part 2 shows no example URLs when broken links are present, and shows them when there are none", () => {
  const linking = rule({ rule: "links_to_broken", count: 2, urls: ["https://example.com/p1", "https://example.com/p2"] });
  const w = week({ open: [], fixed: [], fresh: [linking] });
  const withBroken = auditMessage(input({ week: w, broken: brokenReport([target({ isNew: true })]) }), null);
  assert.deepEqual(section(withBroken, HEADINGS[1]).slice(1), [":red_circle: หน้ามีลิงก์ไปหน้าเสีย: 2 URL"]);
  assert.ok(!withBroken.includes("<https://example.com/p1|"));
  assert.ok(!withBroken.includes("<https://example.com/p2|"));
  const without = auditMessage(input({ week: w, broken: null }), null);
  assert.deepEqual(section(without, HEADINGS[1]).slice(1), [":red_circle: หน้ามีลิงก์ไปหน้าเสีย: 2 URL", "    <https://example.com/p1|/p1>", "    <https://example.com/p2|/p2>"]);
});

// ---------- links to the tabs of the report ----------

test("every numbered heading ends with the link to its tab: all, new, existing, fixed", () => {
  const text = auditMessage(input(), APP);
  const heading = (h: string) => section(text, h)[0];
  assert.equal(heading(HEADINGS[0]), `*1. ปัญหาทั้งหมด* · 60 รายการ · <${REPORT}?issues=all|เปิดดูใน Mars>`);
  assert.equal(heading(HEADINGS[1]), `*2. ปัญหาใหม่* · 5 รายการ (Errors 0 · Warnings 5 · Notices 0) · <${REPORT}?issues=new|เปิดดูใน Mars>`);
  assert.equal(heading(HEADINGS[2]), `*3. ปัญหาเดิม* · 3 รายการ (Errors 3 · Warnings 0 · Notices 0) · <${REPORT}?issues=existing|เปิดดูใน Mars>`);
  assert.equal(heading(HEADINGS[3]), `*4. ปัญหาที่ได้รับการแก้ไขแล้ว* · 2 รายการ (Errors 0 · Warnings 2 · Notices 0) · <${REPORT}?issues=fixed|เปิดดูใน Mars>`);
  // The Broken Links heading has no tab of its own.
  assert.equal(heading(BROKEN_HEADING), "*Broken Links* · 1 ลิงก์ (ต้องแก้ที่หน้าไหน)");
  for (const tab of ["all", "new", "existing", "fixed"]) assert.equal(text.split(`?issues=${tab}|`).length - 1, 1, tab);
  // A bare host gets https in the tab links too.
  assert.ok(auditMessage(input(), "mars.example.com/").includes(`<${REPORT}?issues=existing|เปิดดูใน Mars>`));
});

test("part 1 with no open problem keeps its tab link; an empty part has no link", () => {
  const text = auditMessage(input({ week: emptyWeek(), errors: 0, warnings: 0, notices: 0 }), APP);
  assert.equal(section(text, HEADINGS[0])[0], `*1. ปัญหาทั้งหมด* · <${REPORT}?issues=all|เปิดดูใน Mars>`);
  assert.deepEqual(section(text, HEADINGS[1]), [HEADINGS[1], PART_EMPTY.fresh]);
  assert.deepEqual(section(text, HEADINGS[2]), [HEADINGS[2], PART_EMPTY.open]);
  assert.deepEqual(section(text, HEADINGS[3]), [HEADINGS[3], PART_EMPTY.fixed]);
  for (const tab of ["new", "existing", "fixed"]) assert.ok(!text.includes(`?issues=${tab}`), tab);
});

test("no tab link without appUrl, in either variant", () => {
  for (const o of [input(), worstCase(), healthyInput(), worstHealthyCase()]) {
    const text = auditMessage(o, null);
    assert.ok(!text.includes("?issues="));
    assert.ok(!text.includes("เปิดดูใน Mars"));
    assert.ok(!text.includes("เปิดรายงานใน Mars"));
    assert.ok(!text.includes("/website-monitor/links/"));
  }
  const text = auditMessage(input(), null);
  assert.equal(section(text, HEADINGS[0])[0], "*1. ปัญหาทั้งหมด* · 60 รายการ");
  assert.equal(section(text, HEADINGS[1])[0], "*2. ปัญหาใหม่* · 5 รายการ (Errors 0 · Warnings 5 · Notices 0)");
});

// ---------- the tail ----------

test("tail: gone note, truncation note and the report link, in that order and never cut", () => {
  const text = auditMessage(input({ week: week({ gone: 7 }), truncated: true }), APP);
  const lines = text.split("\n");
  assert.equal(lines[lines.length - 1], "<https://mars.example.com/website-monitor/links/m1|เปิดรายงานใน Mars>");
  assert.equal(lines[lines.length - 2], "สแกนไม่ครบทุกหน้า (ถึงจำนวนสูงสุดของการสแกน 1 รอบ)");
  assert.ok(lines[lines.length - 3].includes("7"));
  assert.ok(lines[lines.length - 3].includes("ไม่นับว่าแก้แล้ว"));
  assert.equal(lines[lines.length - 4], "");
});

test("no gone note without gone issues, no truncation note when the crawl was complete", () => {
  const text = auditMessage(input({ week: week({ gone: 0 }), truncated: false }), APP);
  assert.ok(!text.includes("ไม่นับว่าแก้แล้ว"));
  assert.ok(!text.includes("สแกนไม่ครบ"));
});

test("no report link without appUrl; a bare host gets https", () => {
  assert.ok(!auditMessage(input(), null).includes("เปิดรายงานใน Mars"));
  assert.ok(!auditMessage(input(), null).includes("|เปิดรายงานใน Mars>"));
  assert.ok(auditMessage(input(), "mars.example.com/").endsWith("<https://mars.example.com/website-monitor/links/m1|เปิดรายงานใน Mars>"));
  assert.ok(auditMessage(input(), APP).includes("|เปิดรายงานใน Mars>"));
});

// ---------- the length cap and what is cut first ----------

test("the length is capped for a worst-case input; verdict, headings, part 1 total and report link stay", () => {
  const text = auditMessage(worstCase(), APP);
  assert.ok(text.length <= MAX_MESSAGE_CHARS, `length ${text.length}`);
  for (const h of HEADINGS) assert.ok(text.includes(h), h);
  assertInOrder(text, [HEADINGS[0], BROKEN_HEADING, HEADINGS[1], HEADINGS[2], HEADINGS[3]]);
  const lines = text.split("\n");
  assert.ok(lines[1].startsWith(":red_circle: *มีปัญหาที่ต้องแก้ "));
  assert.ok(lines[1].endsWith(" · Broken Links 30 ลิงก์*"));
  assert.ok(text.includes("*1. ปัญหาทั้งหมด* · 60 รายการ"));
  assert.ok(text.includes("*Broken Links* · 30 ลิงก์ (ต้องแก้ที่หน้าไหน)"));
  for (const tab of ["all", "new", "existing", "fixed"]) assert.ok(text.includes(`<${REPORT}?issues=${tab}|เปิดดูใน Mars>`), tab);
  assert.equal(lines[lines.length - 1], "<https://mars.example.com/website-monitor/links/m1|เปิดรายงานใน Mars>");
  assert.ok(text.includes(CUT_NOTE));
  assert.ok(text.includes("สแกนไม่ครบทุกหน้า"));
  assert.ok(text.includes("12"));
  // No line is cut in the middle: every opened <...| link is closed.
  for (const l of lines) assert.equal((l.match(/</g) ?? []).length, (l.match(/>/g) ?? []).length);
});

test("a list that lost lines still adds up: the entries written out plus the 'and N more' line give the total", () => {
  const rest = (lines: string[], unit: string): number => {
    const hit = lines.map((l) => l.match(new RegExp(`และอีก ([0-9,]+) ${unit}$`))).find((m) => m !== null);
    return hit ? Number(hit![1].replace(/,/g, "")) : 0;
  };
  // Worst case: the Broken Links are the first to lose lines, down to none.
  const worst = section(auditMessage(worstCase(), APP), BROKEN_HEADING);
  const written = worst.filter((l) => /^\d+\. /.test(l)).length;
  assert.ok(written < 5, `written ${written}`);
  assert.equal(written + rest(worst, "ลิงก์"), 30);
  assert.ok(worst.includes(CUT_NOTE));

  // Rule lists: 8 new, 8 already there, 8 fixed, with names long enough that not even 5 of a part fit.
  const longIds = (name: string, n: number) => Array.from({ length: n }, (_, i) => rule({ rule: `${name}_${"x".repeat(700)}_${i}`, level: "error", count: 50 - i, urls: [] }));
  const text = auditMessage(input({ week: week({ fresh: longIds("new", 8), open: longIds("old", 8), fixed: longIds("done", 8) }), broken: null }), null);
  const totals = [16, 8, 8, 8];
  let cut = 0;
  HEADINGS.forEach((h, i) => {
    const part = section(text, h);
    const shown = part.filter(isRuleLine).length;
    assert.equal(shown + rest(part, "ประเภท"), totals[i], `part ${i + 1}: ${shown} shown`);
    if (shown < 5) cut++;
  });
  assert.ok(cut > 0);

  // Nothing cut: the line counts what the cap of the list leaves out, as before.
  const short = section(auditMessage(input({ week: week({ fresh: Array.from({ length: 7 }, (_, i) => rule({ rule: `r${i}`, urls: [] })), open: [], fixed: [] }), broken: null }), null), HEADINGS[1]);
  assert.equal(short.filter(isRuleLine).length, MAX_RULES_IN_AUDIT_MESSAGE);
  assert.equal(rest(short, "ประเภท"), 7 - MAX_RULES_IN_AUDIT_MESSAGE);
  assert.ok(!short.includes(CUT_NOTE));
});

test("the length is capped without appUrl and for long rule names too", () => {
  const longIds = (name: string, n: number) => Array.from({ length: n }, (_, i) => rule({ rule: `${name}_${"x".repeat(700)}_${i}`, level: "error", count: 50 - i }));
  const cases = [
    worstCase(),
    input({ week: week({ open: longIds("old", 8), fresh: longIds("new", 8), fixed: longIds("done", 8), gone: 5 }), truncated: true }),
    input({ week: week({ open: longIds("same", 8), fresh: longIds("same", 8), fixed: longIds("same", 8) }) }),
  ];
  for (const o of cases) {
    for (const app of [APP, null]) {
      const text = auditMessage(o, app);
      assert.ok(text.length <= MAX_MESSAGE_CHARS, `length ${text.length}`);
      assertInOrder(text, [HEADINGS[0], BROKEN_HEADING, HEADINGS[1], HEADINGS[2], HEADINGS[3]]);
      assert.ok(text.includes(CUT_NOTE));
      for (const l of text.split("\n")) assert.equal((l.match(/</g) ?? []).length, (l.match(/>/g) ?? []).length);
    }
  }
});

test("nothing is cut and there is no cut note for a normal input", () => {
  const text = auditMessage(input(), APP);
  assert.ok(text.length <= MAX_MESSAGE_CHARS);
  assert.ok(!text.includes("ดูทั้งหมดในรายงาน"));
});

test("cut order: Broken Links lose lines first; the example URLs of the new problems and the causes of part 1 stay", () => {
  const targetsOf = (len: number) =>
    Array.from({ length: 5 }, (_, i) =>
      target({ url: `https://example.com/${"y".repeat(len)}-${i}`, sources: [{ url: `https://example.com/blog/${"s".repeat(len)}-${i}`, anchor: "Read more", area: "content" }] }),
    );
  const kept: number[] = [];
  let sawShort = false;
  for (let len = 20; len <= 1700; len += 5) {
    const text = auditMessage(input({ broken: brokenReport(targetsOf(len)) }), APP);
    assert.ok(text.length <= MAX_MESSAGE_CHARS, `len ${len}: length ${text.length}`);
    const broken = section(text, BROKEN_HEADING);
    const shown = broken.filter((l) => /^\d+\. `404` </.test(l)).length;
    const causes = broken.filter((l) => l.startsWith("    สาเหตุ: ")).length;
    kept.push(shown);
    assert.ok(causes <= shown);
    if (causes < shown) sawShort = true;
    // The other sections are whole, whatever the Broken Links lost.
    assert.deepEqual(section(text, HEADINGS[0]).slice(2), [
      ":red_circle: ไม่มี title หรือ title ว่าง: 3 URL",
      `    สาเหตุ: ${auditCauseOf("title_missing")}`,
      ":large_orange_circle: ไม่มี meta description: 5 URL (ใหม่ 5)",
      `    สาเหตุ: ${auditCauseOf("description_missing")}`,
    ]);
    assert.deepEqual(section(text, HEADINGS[1]).slice(1), [
      ":large_orange_circle: ไม่มี meta description: 5 URL",
      "    <https://example.com/a|/a>",
      "    <https://example.com/b?x=1|/b?x=1>",
      "    … และอีก 3",
    ]);
    assert.deepEqual(section(text, HEADINGS[2]).slice(1), [":red_circle: ไม่มี title หรือ title ว่าง: 3 URL"]);
    assert.deepEqual(section(text, HEADINGS[3]).slice(1), [":white_check_mark: ไม่มี H1: 2 URL"]);
    // The cut note is there exactly when something was left out, and only under the Broken Links.
    const cut = shown < 5 || causes < shown;
    assert.equal(text.split(CUT_NOTE).length - 1, cut ? 1 : 0, `len ${len}`);
    if (cut) assert.equal(broken[broken.length - 1], CUT_NOTE);
  }
  // Short links are all listed, the longest ones not at all, and a longer link never shows more of them.
  assert.equal(kept[0], 5);
  assert.equal(kept[kept.length - 1], 0);
  for (let i = 1; i < kept.length; i++) assert.ok(kept[i] <= kept[i - 1], `kept ${kept[i - 1]} then ${kept[i]}`);
  // A link with no room for its cause keeps the block without it.
  assert.ok(sawShort);
});

test("cut order: part 1 is filled first, then the new problems, then the ones already there, then the fixed ones", () => {
  const longIds = (name: string, n: number, len: number) => Array.from({ length: n }, (_, i) => rule({ rule: `${name}_${"x".repeat(len)}_${i}`, level: "error", count: 50 - i, urls: [] }));
  const shownIn = (text: string, h: string) => section(text, h).filter(isRuleLine).length;
  const seen = new Set<string>();
  for (let len = 20; len <= 900; len += 10) {
    const text = auditMessage(input({ week: week({ fresh: longIds("new", 3, len), open: longIds("old", 3, len), fixed: longIds("done", 3, len) }), broken: null }), null);
    assert.ok(text.length <= MAX_MESSAGE_CHARS, `len ${len}: length ${text.length}`);
    // Part 1 lists the three new rules and the three old ones: 5 at most.
    const counts = [shownIn(text, HEADINGS[0]), shownIn(text, HEADINGS[1]), shownIn(text, HEADINGS[2]), shownIn(text, HEADINGS[3])];
    const full = [5, 3, 3, 3];
    seen.add(counts.join(","));
    // A part loses lines only when every part after it has none left.
    for (let i = 0; i < 3; i++) {
      if (counts[i] < full[i]) for (let j = i + 1; j < 4; j++) assert.equal(counts[j], 0, `len ${len}: ${counts.join(",")}`);
    }
    for (let i = 0; i < 4; i++) {
      const part = section(text, HEADINGS[i]);
      assert.equal(part.includes(CUT_NOTE), counts[i] < full[i], `len ${len}: part ${i + 1}`);
    }
  }
  assert.ok(seen.has("5,3,3,3"));
  // Part 1 is the last one with lines.
  const kinds = Array.from(seen);
  assert.ok(kinds.some((c) => /^[1-5],0,0,0$/.test(c)), kinds.join(" | "));
  assert.ok(kinds.some((c) => /^5,[0-3],[0-3],[0-2]$/.test(c)), kinds.join(" | "));
});

// ---------- a site with nothing to fix ----------

test("healthy: verdict, no bars, no numbered heading, no Broken Links, the things to watch and the tail", () => {
  const text = auditMessage(healthyInput({ week: { ...healthyInput().week, gone: 3 }, truncated: true }), APP);
  assert.deepEqual(text.split("\n"), [
    ":mag: *SITE AUDIT* Shop &lt;A&amp;B&gt; (https://example.com)",
    VERDICT_HEALTHY,
    "Health score *87 / 100 · Good* (ขึ้น 2) · Errors 0 · Warnings 9 · Notices 2 · ตรวจ 512 URL",
    "ปัญหาใหม่ / ปัญหาเดิม / แก้แล้ว = เทียบกับการสแกนวันที่ 2026-12-07",
    "",
    `*ข้อควรระวัง* · 11 รายการ (Warnings 9 · Notices 2) · <${REPORT}?issues=all|เปิดดูใน Mars>`,
    "ยังไม่ต้องแก้ทันที",
    ":large_orange_circle: ไม่มี meta description: 5 URL (ใหม่ 5)",
    `    สาเหตุ: ${auditCauseOf("description_missing")}`,
    `    แนะนำให้ทำ: ${AUDIT_RULE_BY_ID.description_missing.fix}`,
    ":large_orange_circle: ไม่มี H1: 4 URL",
    `    สาเหตุ: ${auditCauseOf("h1_missing")}`,
    `    แนะนำให้ทำ: ${AUDIT_RULE_BY_ID.h1_missing.fix}`,
    ":large_blue_circle: URL ที่ redirect (3XX): 2 URL",
    `    สาเหตุ: ${auditCauseOf("redirect_3xx")}`,
    `    แนะนำให้ทำ: ${AUDIT_RULE_BY_ID.redirect_3xx.fix}`,
    "",
    `ปัญหาใหม่ 5 รายการ · <${REPORT}?issues=new|เปิดดูใน Mars>`,
    `ปัญหาที่ได้รับการแก้ไขแล้ว 2 รายการ · <${REPORT}?issues=fixed|เปิดดูใน Mars>`,
    "อีก 3 รายการหายไปเพราะ URL ไม่ถูกสแกนอีก (ไม่นับว่าแก้แล้ว)",
    "สแกนไม่ครบทุกหน้า (ถึงจำนวนสูงสุดของการสแกน 1 รอบ)",
    `<${REPORT}|เปิดรายงานใน Mars>`,
  ]);
});

test("healthy: no text bar, no numbered heading, no Broken Links heading and no red icon, with or without things to watch", () => {
  const cases = [healthyInput(), healthyInput({ week: emptyWeek() }), healthyInput({ week: emptyWeek(null) }), healthyInput({ broken: brokenReport([]) }), worstHealthyCase()];
  for (const o of cases) {
    for (const app of [APP, null]) {
      const text = auditMessage(o, app);
      assert.ok(!text.includes("█"));
      assert.ok(!/^\*\d+\. /m.test(text));
      for (const h of HEADINGS) assert.ok(!text.includes(h), h);
      assert.ok(!text.includes("Broken Links"));
      assert.ok(!text.includes(":red_circle:"));
      assert.equal(text.split("\n").filter((l) => l.startsWith(WATCH_HEADING)).length, 1);
      assert.ok(!text.includes("\n\n\n"));
    }
  }
});

test("healthy: nothing to watch is said in words, without a link and without a list", () => {
  for (const w of [emptyWeek(), emptyWeek(null), week({ open: [], fresh: [], fixed: [rule({ count: 4 })] })]) {
    const text = auditMessage(healthyInput({ week: w, warnings: 0, notices: 0 }), APP);
    assert.deepEqual(section(text, WATCH_HEADING), ["*ข้อควรระวัง*", "ไม่มีข้อควรระวัง"]);
    assert.ok(!text.includes("?issues=all"));
    assert.ok(!text.includes("ยังไม่ต้องแก้ทันที"));
    assert.ok(!text.includes("สาเหตุ"));
  }
  const first = auditMessage(healthyInput({ week: emptyWeek(null) }), null).split("\n");
  assert.equal(first[3], "สแกนครั้งแรกของเว็บนี้ ทุกปัญหานับเป็นปัญหาใหม่");
});

test("healthy: every watch item has its level icon, the new count, the cause and what to do; no example URL", () => {
  const text = auditMessage(healthyInput(), null);
  const watch = section(text, WATCH_HEADING);
  assert.equal(watch[0], "*ข้อควรระวัง* · 11 รายการ (Warnings 9 · Notices 2)");
  assert.equal(watch[1], "ยังไม่ต้องแก้ทันที");
  const items = watch.filter(isRuleLine);
  assert.deepEqual(items, [":large_orange_circle: ไม่มี meta description: 5 URL (ใหม่ 5)", ":large_orange_circle: ไม่มี H1: 4 URL", ":large_blue_circle: URL ที่ redirect (3XX): 2 URL"]);
  for (const item of items) {
    const at = watch.indexOf(item);
    assert.ok(watch[at + 1].startsWith("    สาเหตุ: "), item);
    assert.ok(watch[at + 2].startsWith("    แนะนำให้ทำ: "), item);
  }
  assert.ok(!text.includes("<https://example.com/"));
  // A fixed rule is not something to watch.
  assert.ok(!watch.some((l) => l.includes("ไม่มี title")));
  // A rule this code does not know has the line alone.
  const unknown = section(auditMessage(healthyInput({ week: week({ open: [rule({ rule: "retired_rule", level: "notice", count: 7 })], fresh: [], fixed: [] }) }), null), WATCH_HEADING);
  assert.deepEqual(unknown, ["*ข้อควรระวัง* · 7 รายการ (Warnings 0 · Notices 7)", "ยังไม่ต้องแก้ทันที", ":large_blue_circle: retired_rule: 7 URL"]);
});

test("healthy: at most MAX_WATCH_RULES_IN_AUDIT_MESSAGE things to watch, then how many types are left", () => {
  assert.equal(MAX_WATCH_RULES_IN_AUDIT_MESSAGE, 8);
  assert.ok(WATCH_IDS.length >= 12);
  const many = WATCH_IDS.slice(0, 12).map((id, i) => rule({ rule: id, level: AUDIT_RULE_BY_ID[id].level, count: 40 - i, urls: [] }));
  const text = auditMessage(healthyInput({ week: week({ open: many, fresh: [], fixed: [] }) }), APP);
  assert.ok(text.length <= MAX_MESSAGE_CHARS);
  const watch = section(text, WATCH_HEADING);
  assert.equal(watch.filter(isRuleLine).length, MAX_WATCH_RULES_IN_AUDIT_MESSAGE);
  assert.equal(watch.filter((l) => l.startsWith("    สาเหตุ: ")).length, MAX_WATCH_RULES_IN_AUDIT_MESSAGE);
  assert.equal(watch.filter((l) => l.startsWith("    แนะนำให้ทำ: ")).length, MAX_WATCH_RULES_IN_AUDIT_MESSAGE);
  assert.equal(watch[watch.length - 1], "… และอีก 4 ประเภท");
  // The heading still counts every rule.
  assert.ok(watch[0].startsWith(`*ข้อควรระวัง* · ${many.reduce((n, r) => n + r.count, 0)} รายการ (`));
  const exactly = auditMessage(healthyInput({ week: week({ open: many.slice(0, 8), fresh: [], fixed: [] }) }), APP);
  assert.ok(!exactly.includes("ประเภท"));
  assert.equal(section(exactly, WATCH_HEADING).filter(isRuleLine).length, 8);
});

test("healthy: the change lines are in the tail, each with its tab link and only when there is a change", () => {
  const tail = (o: AuditMessageInput, app: string | null) => {
    const lines = auditMessage(o, app).split("\n");
    return lines.slice(lines.lastIndexOf("") + 1);
  };
  assert.deepEqual(tail(healthyInput(), APP), [
    `ปัญหาใหม่ 5 รายการ · <${REPORT}?issues=new|เปิดดูใน Mars>`,
    `ปัญหาที่ได้รับการแก้ไขแล้ว 2 รายการ · <${REPORT}?issues=fixed|เปิดดูใน Mars>`,
    `<${REPORT}|เปิดรายงานใน Mars>`,
  ]);
  assert.deepEqual(tail(healthyInput(), null), ["ปัญหาใหม่ 5 รายการ", "ปัญหาที่ได้รับการแก้ไขแล้ว 2 รายการ"]);
  const onlyFixed = healthyInput({ week: week({ open: [rule({ rule: "h1_missing", level: "warning", count: 4 })], fresh: [], fixed: [rule({ count: 1200 })] }) });
  assert.deepEqual(tail(onlyFixed, APP), [`ปัญหาที่ได้รับการแก้ไขแล้ว 1,200 รายการ · <${REPORT}?issues=fixed|เปิดดูใน Mars>`, `<${REPORT}|เปิดรายงานใน Mars>`]);
  const onlyNew = healthyInput({ week: week({ open: [], fresh: [rule({ rule: "h1_missing", level: "warning", count: 4 })], fixed: [] }) });
  assert.deepEqual(tail(onlyNew, APP), [`ปัญหาใหม่ 4 รายการ · <${REPORT}?issues=new|เปิดดูใน Mars>`, `<${REPORT}|เปิดรายงานใน Mars>`]);
  // No change: only the report link, and nothing at all without an app URL.
  const still = healthyInput({ week: week({ open: [rule({ rule: "h1_missing", level: "warning", count: 4 })], fresh: [], fixed: [] }) });
  assert.deepEqual(tail(still, APP), [`<${REPORT}|เปิดรายงานใน Mars>`]);
  const bare = auditMessage(still, null);
  assert.ok(!/^ปัญหาใหม่ [\d,]+ รายการ/m.test(bare));
  assert.ok(!bare.includes("ปัญหาที่ได้รับการแก้ไขแล้ว"));
  assert.equal(bare.split("\n").pop(), `    แนะนำให้ทำ: ${AUDIT_RULE_BY_ID.h1_missing.fix}`);
  assert.ok(!bare.endsWith("\n"));
});

test("healthy: the length is capped for a worst-case watch list; verdict, heading, change lines and report link stay", () => {
  const longIds = (name: string, n: number) => Array.from({ length: n }, (_, i) => rule({ rule: `${name}_${"x".repeat(700)}_${i}`, level: i % 2 ? "warning" : "notice", count: 50 - i }));
  const cases = [worstHealthyCase(), healthyInput({ week: week({ open: longIds("old", 12), fresh: longIds("new", 12), fixed: longIds("done", 12), gone: 12 }), truncated: true })];
  for (let n = 0; n < cases.length; n++) {
    const o = cases[n];
    assert.equal(isHealthy(o), true);
    for (const app of [APP, null]) {
      const text = auditMessage(o, app);
      assert.ok(text.length <= MAX_MESSAGE_CHARS, `length ${text.length}`);
      const lines = text.split("\n");
      assert.equal(lines[1], VERDICT_HEALTHY);
      const watch = section(text, WATCH_HEADING);
      assert.ok(watch[0].startsWith("*ข้อควรระวัง* · "));
      assert.equal(watch[1], "ยังไม่ต้องแก้ทันที");
      assert.ok(watch.filter(isRuleLine).length <= MAX_WATCH_RULES_IN_AUDIT_MESSAGE);
      assert.ok(watch.some((l) => /^… และอีก [\d,]+ ประเภท$/.test(l)));
      assert.ok(lines.some((l) => l.startsWith("ปัญหาใหม่ ")));
      assert.ok(lines.some((l) => l.startsWith("ปัญหาที่ได้รับการแก้ไขแล้ว ")));
      assert.ok(text.includes("อีก 12 รายการหายไป"));
      assert.ok(text.includes("สแกนไม่ครบทุกหน้า"));
      if (app) {
        assert.equal(lines[lines.length - 1], `<${REPORT}|เปิดรายงานใน Mars>`);
        for (const tab of ["all", "new", "fixed"]) assert.ok(text.includes(`<${REPORT}?issues=${tab}|เปิดดูใน Mars>`), tab);
      }
      // The long rule names do not fit: the list is cut and says so.
      if (n === 1) assert.equal(watch[watch.length - 1], CUT_NOTE);
      for (const l of lines) assert.equal((l.match(/</g) ?? []).length, (l.match(/>/g) ?? []).length);
    }
  }
});

// ---------- every variant ----------

test("the message never tags anyone", () => {
  const texts = [
    auditMessage(input(), APP),
    auditMessage(input({ broken: null }), null),
    auditMessage(input({ week: emptyWeek(null) }), null),
    auditMessage(worstCase(), APP),
    auditMessage(healthyInput(), APP),
    auditMessage(healthyInput({ week: emptyWeek() }), null),
    auditMessage(worstHealthyCase(), APP),
  ];
  for (const t of texts) {
    assert.ok(!t.includes("<@"));
    assert.ok(!t.includes("<!"));
    assert.ok(!t.includes("<!channel"));
    assert.ok(!t.includes("<!here"));
  }
});

test("text from the site is escaped", () => {
  const text = auditMessage(input({ week: week({ fresh: [rule({ urls: ["https://example.com/p?a=1&b=<2>|x"], count: 1 })] }), broken: null }), null);
  assert.ok(text.includes("<https://example.com/p?a=1&amp;b=&lt;2&gt;%7Cx|"));
  assert.ok(text.split("\n")[0].includes("Shop &lt;A&amp;B&gt;"));
  assert.ok(!text.split("\n")[0].includes("<A&B>"));
  const healthy = auditMessage(healthyInput({ week: week({ open: [rule({ rule: "odd<rule>&co", level: "warning", count: 1 })], fresh: [], fixed: [] }) }), null);
  assert.ok(healthy.includes(":large_orange_circle: odd&lt;rule&gt;&amp;co: 1 URL"));
  assert.ok(healthy.split("\n")[0].includes("Shop &lt;A&amp;B&gt;"));
});
