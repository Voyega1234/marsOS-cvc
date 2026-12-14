import test from "node:test";
import assert from "node:assert/strict";
import type { AuditMessageInput, AuditMessageRule, AuditWeekReport } from "./audit-model";
import { MAX_BROKEN_TARGETS_IN_AUDIT_MESSAGE, MAX_RULES_IN_AUDIT_MESSAGE, MAX_URLS_PER_RULE, auditMessage } from "./audit-message";
import { PART_EMPTY, sinceLine } from "./audit-report";
import { MAX_MESSAGE_CHARS, type BrokenLinksReport, type MessageTarget } from "./message";

const monitor = { id: "m1", name: "Shop <A&B>", url: "https://example.com" };

const HEADINGS = ["*1. ปัญหาที่ยังมีอยู่*", "*2. ปัญหาที่ได้รับการแก้ไขแล้ว*", "*3. ปัญหาใหม่ที่เพิ่งเกิดขึ้นสัปดาห์นี้*", "*4. รายงานทั้งหมด*"];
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

test("head: title, health score with change, errors with change and the compare-date line", () => {
  const lines = auditMessage(input(), "https://mars.example.com").split("\n");
  assert.equal(lines[0], ":mag: *SITE AUDIT* Shop &lt;A&amp;B&gt; (https://example.com)");
  assert.equal(lines[1], "Health score *87* (ขึ้น 2) · Errors 12 (เพิ่ม 3) · Warnings 40 · Notices 8 · ตรวจ 512 URL");
  assert.equal(lines[2], "สัปดาห์นี้ = เทียบกับการสแกนวันที่ 2026-12-07");
  assert.equal(lines[2], sinceLine(week()));
  assert.equal(lines[3], "");
});

test("the four headings are always there, in order: full, empty and worst case", () => {
  const cases = [
    auditMessage(input(), "https://mars.example.com"),
    auditMessage(input({ week: emptyWeek(), broken: null, errors: 0, warnings: 0, notices: 0 }), null),
    auditMessage(input({ week: emptyWeek(null), broken: null }), null),
    auditMessage(worstCase(), "https://mars.example.com"),
  ];
  for (const text of cases) {
    for (const h of HEADINGS) assert.ok(text.split("\n").some((l) => l.startsWith(h)), `missing ${h}`);
    assertInOrder(text, HEADINGS);
  }
});

test("three text bar lines, one per part, with the part totals", () => {
  const lines = auditMessage(input(), null).split("\n");
  const bars = lines.slice(4, 7);
  assert.match(bars[0], /^█+ ยังมีอยู่ 3$/);
  assert.match(bars[1], /^█+ แก้แล้ว 2$/);
  assert.match(bars[2], /^█+ ใหม่สัปดาห์นี้ 5$/);
  // The longest part has the full bar.
  assert.equal(bars[2].split(" ")[0].length, 16);
  assert.equal(lines[7], "");
});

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
        fresh: [rule({ rule: "description_missing", level: "warning", count: 5 })],
      }),
    }),
    null,
  );
  const lines = text.split("\n");
  assert.ok(lines.includes("*1. ปัญหาที่ยังมีอยู่* · 12 รายการ (Errors 4 · Warnings 6 · Notices 2)"));
  assert.ok(lines.includes("*2. ปัญหาที่ได้รับการแก้ไขแล้ว* · 2 รายการ (Errors 1 · Warnings 1 · Notices 0)"));
  assert.ok(lines.includes("*3. ปัญหาใหม่ที่เพิ่งเกิดขึ้นสัปดาห์นี้* · 5 รายการ (Errors 0 · Warnings 5 · Notices 0)"));
  assert.ok(lines.includes(":red_circle: ไม่มี title หรือ title ว่าง: 4 URL"));
  assert.ok(lines.includes(":large_orange_circle: ไม่มี H1: 6 URL"));
  assert.ok(lines.includes(":large_blue_circle: URL ที่ redirect (3XX): 2 URL"));
  assert.ok(lines.includes(":large_orange_circle: ไม่มี meta description: 5 URL"));
});

test("every rule of part 2 has the check mark, whatever its level", () => {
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
  assert.ok(lines.includes(":white_check_mark: ไม่มี title หรือ title ว่าง: 3 URL"));
  assert.ok(lines.includes(":white_check_mark: ไม่มี H1: 3 URL"));
  assert.ok(lines.includes(":white_check_mark: URL ที่ redirect (3XX): 3 URL"));
  assert.ok(!text.includes(":red_circle:"));
  assert.ok(!text.includes(":large_orange_circle:"));
  assert.ok(!text.includes(":large_blue_circle:"));
});

test("only part 3 lists example URLs: at most MAX_URLS_PER_RULE, then how many are left", () => {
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
  assert.equal(lines[at + 1], "    <https://example.com/a|/a>");
  assert.equal(lines[at + 2], "    <https://example.com/b?x=1|/b?x=1>");
  assert.equal(lines[at + 3], "    … และอีก 3");
  // The third URL is not listed.
  assert.ok(!text.includes("<https://example.com/c|"));
});

test("a part with exactly the shown URLs has no 'and more' line", () => {
  const text = auditMessage(input({ week: week({ fresh: [rule({ count: 2, urls: ["https://example.com/a", "https://example.com/b"] })] }), broken: null }), null);
  assert.ok(text.includes("    <https://example.com/b|/b>"));
  assert.ok(!text.includes("… และอีก"));
});

test("more than MAX_RULES_IN_AUDIT_MESSAGE rules in a part: 5 shown and how many types are left", () => {
  assert.equal(MAX_RULES_IN_AUDIT_MESSAGE, 5);
  const ids = ["title_missing", "page_404", "broken_image", "h1_missing", "title_duplicate", "redirect_3xx", "description_missing", "page_5xx"];
  const many = ids.map((id, i) => rule({ rule: id, count: 20 - i }));
  const text = auditMessage(input({ week: week({ open: many, fixed: [], fresh: [] }), broken: null }), null);
  const open = text.split("*2. ")[0];
  assert.equal(open.split("\n").filter((l) => l.startsWith(":red_circle:")).length, 5);
  assert.ok(open.includes("… และอีก 3 ประเภท"));
  // The heading still counts every rule.
  assert.ok(open.includes(`· ${many.reduce((n, r) => n + r.count, 0)} รายการ`));
  const exactly = auditMessage(input({ week: week({ open: many.slice(0, 5), fixed: [], fresh: [] }), broken: null }), null);
  assert.ok(!exactly.includes("ประเภท"));
});

test("empty parts show their empty text", () => {
  const lines = auditMessage(input({ week: emptyWeek(), broken: null }), null).split("\n");
  for (const t of [PART_EMPTY.open, PART_EMPTY.fixed, PART_EMPTY.fresh]) assert.ok(lines.includes(t), t);
  assert.equal(lines[lines.indexOf(HEADINGS[0]) + 1], PART_EMPTY.open);
});

test("first scan (since null): parts 1 and 2 say there is nothing to compare, part 3 keeps its empty text", () => {
  const text = auditMessage(input({ week: emptyWeek(null), broken: null }), null);
  const lines = text.split("\n");
  assert.equal(lines[2], "สแกนครั้งแรกของเว็บนี้ ทุกปัญหานับเป็นปัญหาใหม่");
  assert.equal(lines[lines.indexOf(HEADINGS[0]) + 1], "สแกนครั้งแรก ยังไม่มีข้อมูลให้เทียบ");
  assert.equal(lines[lines.indexOf(HEADINGS[1]) + 1], "สแกนครั้งแรก ยังไม่มีข้อมูลให้เทียบ");
  assert.equal(lines[lines.indexOf(HEADINGS[2]) + 1], PART_EMPTY.fresh);
  assert.ok(!text.includes(PART_EMPTY.open));
  assert.ok(!text.includes(PART_EMPTY.fixed));
});

test("part 4: the open total and the percent per level", () => {
  const text = auditMessage(input({ errors: 50, warnings: 50, notices: 0, broken: null }), null);
  assert.ok(text.includes("ปัญหาที่เปิดอยู่ตอนนี้ 100 รายการ: Errors 50 (50%) · Warnings 50 (50%) · Notices 0 (0%)"));
  const small = auditMessage(input({ errors: 1, warnings: 0, notices: 9999, broken: null }), null);
  assert.ok(small.includes("Errors 1 (1%)"));
  assert.ok(small.includes("Notices 9,999 (100%)"));
});

test("part 4: no open problem is said in words", () => {
  const text = auditMessage(input({ errors: 0, previousErrors: 0, warnings: 0, notices: 0 }), null);
  assert.ok(text.includes("ไม่พบปัญหาที่เปิดอยู่ตอนนี้"));
  assert.ok(!text.includes("ปัญหาที่เปิดอยู่ตอนนี้ 0"));
});

test("part 4: broken links with where to fix them, or no broken link", () => {
  const withLinks = auditMessage(input(), null);
  assert.ok(withLinks.includes("ลิงก์เสีย 1 ลิงก์ (ต้องแก้ที่หน้าไหน)"));
  assert.ok(withLinks.includes("1. `404` <https://example.com/gone>  [ใหม่]"));
  assert.ok(withLinks.includes('    ต้องแก้ที่: <https://example.com/blog/post-1|/blog/post-1> ข้อความลิงก์ "Read more" (เนื้อหา)'));
  assert.ok(!withLinks.includes("ไม่พบลิงก์เสีย"));
  assert.ok(withLinks.indexOf("ลิงก์เสีย 1 ลิงก์") > withLinks.indexOf(HEADINGS[3]));
  for (const broken of [null, brokenReport([])]) {
    const none = auditMessage(input({ broken }), null);
    assert.ok(none.includes("ไม่พบลิงก์เสีย"));
    assert.ok(!none.includes("ต้องแก้ที่หน้าไหน"));
  }
});

test("at most 5 broken targets are listed and the rest is counted", () => {
  assert.equal(MAX_BROKEN_TARGETS_IN_AUDIT_MESSAGE, 5);
  const targets = Array.from({ length: 8 }, (_, i) => target({ url: `https://example.com/gone${i}` }));
  const text = auditMessage(input({ broken: brokenReport(targets) }), null);
  assert.equal((text.match(/`404` <https:\/\/example\.com\/gone/g) ?? []).length, 5);
  assert.ok(text.includes("และอีก 3 ลิงก์"));
  assert.ok(text.includes("ลิงก์เสีย 8 ลิงก์"));
  const five = auditMessage(input({ week: emptyWeek(), broken: brokenReport(targets.slice(0, 5)) }), null);
  assert.ok(!five.includes("และอีก"));
});

test("links_to_broken in part 3 shows no example URLs when broken links are present, and shows them when there are none", () => {
  const linking = rule({ rule: "links_to_broken", count: 2, urls: ["https://example.com/p1", "https://example.com/p2"] });
  const w = week({ open: [], fixed: [], fresh: [linking] });
  const withBroken = auditMessage(input({ week: w, broken: brokenReport([target({ isNew: true })]) }), null);
  assert.ok(withBroken.includes(":red_circle: หน้ามีลิงก์ไปหน้าเสีย: 2 URL"));
  assert.ok(!withBroken.includes("<https://example.com/p1|"));
  assert.ok(!withBroken.includes("<https://example.com/p2|"));
  const without = auditMessage(input({ week: w, broken: null }), null);
  assert.ok(without.includes(":red_circle: หน้ามีลิงก์ไปหน้าเสีย: 2 URL"));
  assert.ok(without.includes("    <https://example.com/p1|/p1>"));
  assert.ok(without.includes("    <https://example.com/p2|/p2>"));
});

test("score and error change texts", () => {
  const line = (o: Partial<AuditMessageInput>) => auditMessage(input({ ...o }), null).split("\n")[1];
  assert.match(line({ healthScore: 80, previousHealthScore: 85 }), /Health score \*80\* \(ลง 5\)/);
  assert.match(line({ healthScore: 85, previousHealthScore: 85 }), /Health score \*85\* \(เท่าเดิม\)/);
  assert.match(line({ healthScore: 90, previousHealthScore: null }), /^Health score \*90\* · /);
  assert.match(line({ errors: 5, previousErrors: 9 }), /Errors 5 \(ลด 4\)/);
  assert.match(line({ errors: 9, previousErrors: 9 }), /Errors 9 · /);
  assert.match(line({ errors: 9, previousErrors: null }), /Errors 9 · /);
});

test("tail: gone note, truncation note and the report link, in that order and never cut", () => {
  const text = auditMessage(input({ week: week({ gone: 7 }), truncated: true }), "https://mars.example.com");
  const lines = text.split("\n");
  assert.equal(lines[lines.length - 1], "<https://mars.example.com/website-monitor/links/m1|เปิดรายงานใน Mars>");
  assert.equal(lines[lines.length - 2], "สแกนไม่ครบทุกหน้า (ถึงจำนวนสูงสุดของการสแกน 1 รอบ)");
  assert.ok(lines[lines.length - 3].includes("7"));
  assert.ok(lines[lines.length - 3].includes("ไม่นับว่าแก้แล้ว"));
  assert.equal(lines[lines.length - 4], "");
});

test("no gone note without gone issues, no truncation note when the crawl was complete", () => {
  const text = auditMessage(input({ week: week({ gone: 0 }), truncated: false }), "https://mars.example.com");
  assert.ok(!text.includes("ไม่นับว่าแก้แล้ว"));
  assert.ok(!text.includes("สแกนไม่ครบ"));
});

test("no report link without appUrl; a bare host gets https", () => {
  assert.ok(!auditMessage(input(), null).includes("เปิดรายงานใน Mars"));
  assert.ok(!auditMessage(input(), null).includes("|เปิดรายงานใน Mars>"));
  assert.ok(auditMessage(input(), "mars.example.com/").endsWith("<https://mars.example.com/website-monitor/links/m1|เปิดรายงานใน Mars>"));
  assert.ok(auditMessage(input(), "https://mars.example.com").includes("|เปิดรายงานใน Mars>"));
});

test("the length is capped for a worst-case input; headings, part 4 total and report link stay", () => {
  const text = auditMessage(worstCase(), "https://mars.example.com");
  assert.ok(text.length <= MAX_MESSAGE_CHARS, `length ${text.length}`);
  for (const h of HEADINGS) assert.ok(text.includes(h), h);
  assertInOrder(text, HEADINGS);
  assert.ok(text.includes("ปัญหาที่เปิดอยู่ตอนนี้ 60 รายการ"));
  const lines = text.split("\n");
  assert.equal(lines[lines.length - 1], "<https://mars.example.com/website-monitor/links/m1|เปิดรายงานใน Mars>");
  assert.ok(text.includes("… ดูทั้งหมดในรายงาน"));
  assert.ok(text.includes("สแกนไม่ครบทุกหน้า"));
  assert.ok(text.includes("12"));
  // No line is cut in the middle: every opened <...| link is closed.
  for (const l of lines) assert.equal((l.match(/</g) ?? []).length, (l.match(/>/g) ?? []).length);
});

test("nothing is cut and there is no cut note for a normal input", () => {
  const text = auditMessage(input(), "https://mars.example.com");
  assert.ok(text.length <= MAX_MESSAGE_CHARS);
  assert.ok(!text.includes("ดูทั้งหมดในรายงาน"));
});

test("the message never tags anyone", () => {
  const texts = [
    auditMessage(input(), "https://mars.example.com"),
    auditMessage(input({ broken: null }), null),
    auditMessage(input({ week: emptyWeek(null) }), null),
    auditMessage(worstCase(), "https://mars.example.com"),
  ];
  for (const t of texts) {
    assert.ok(!t.includes("<@"));
    assert.ok(!t.includes("<!channel"));
    assert.ok(!t.includes("<!here"));
  }
});

test("text from the site is escaped", () => {
  const text = auditMessage(input({ week: week({ fresh: [rule({ urls: ["https://example.com/p?a=1&b=<2>|x"], count: 1 })] }), broken: null }), null);
  assert.ok(text.includes("<https://example.com/p?a=1&amp;b=&lt;2&gt;%7Cx|"));
  assert.ok(text.split("\n")[0].includes("Shop &lt;A&amp;B&gt;"));
  assert.ok(!text.split("\n")[0].includes("<A&B>"));
});
