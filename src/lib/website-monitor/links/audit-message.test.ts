import test from "node:test";
import assert from "node:assert/strict";
import { auditCauseOf } from "./audit-cause";
import type { AuditMessageInput, AuditMessageRule, AuditWeekReport } from "./audit-model";
import { MAX_BROKEN_TARGETS_IN_AUDIT_MESSAGE, MAX_RULES_IN_AUDIT_MESSAGE, MAX_URLS_PER_RULE, auditMessage } from "./audit-message";
import { PART_EMPTY, isHealthy, partEmptyText, sinceLine } from "./audit-report";
import { AUDIT_RULE_BY_ID } from "./audit-types";
import { brokenCause } from "./labels";
import { MAX_MESSAGE_CHARS, type BrokenLinksReport, type MessageTarget } from "./message";

const monitor = { id: "m1", name: "Shop <A&B>", url: "https://example.com" };

const H = {
  broken: "*Broken Links*",
  fresh: "*ปัญหาใหม่*",
  open: "*ปัญหาเดิม*",
  fixed: "*ปัญหาที่ได้รับการแก้ไขแล้ว*",
  all: "*ปัญหาทั้งหมด แยกตามประเภทปัญหา*",
};
/** The five parts in the order of the message. */
const HEADINGS = [H.broken, H.fresh, H.open, H.fixed, H.all];
const APP = "https://mars.example.com";
const REPORT = "https://mars.example.com/website-monitor/links/m1";
const CUT_NOTE = "… ดูทั้งหมดในรายงาน";
const LEVEL_ICONS = [":red_circle:", ":large_orange_circle:", ":large_blue_circle:"];
const HEALTHY_LINE = ":white_check_mark: *เว็บปกติ ไม่มีปัญหาที่ต้องแก้*";
const SINCE = new Date("2026-12-06T18:30:00Z");
const TITLE_LINE = ":mag: *SITE AUDIT* Shop &lt;A&amp;B&gt; (https://example.com)";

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

/** Rules with names so long that only a few lines of a part fit: `urls` is empty, so no line has a shorter form. */
function longRules(name: string, n: number, len = 700): AuditMessageRule[] {
  return Array.from({ length: n }, (_, i) => rule({ rule: `${name}_${"x".repeat(len)}_${i}`, level: "error", count: 50 - i, urls: [] }));
}

function assertInOrder(text: string, needles: string[]): void {
  const at = needles.map((n) => text.indexOf(n));
  for (let i = 0; i < at.length; i++) {
    assert.ok(at[i] >= 0, `missing: ${needles[i]}`);
    if (i > 0) assert.ok(at[i] > at[i - 1], `out of order: ${needles[i]}`);
  }
}

/** The lines of one part: from the line that starts with `start` up to the next blank line. */
function section(text: string, start: string): string[] {
  const lines = text.split("\n");
  const from = lines.findIndex((l) => l.startsWith(start));
  assert.ok(from >= 0, `missing section: ${start}`);
  const len = lines.slice(from).indexOf("");
  return len < 0 ? lines.slice(from) : lines.slice(from, from + len);
}

const isRuleLine = (l: string) => LEVEL_ICONS.some((icon) => l.startsWith(`${icon} `)) || l.startsWith(":white_check_mark: ");
const isBrokenLine = (l: string) => /^\d+\. `/.test(l);
const isCauseLine = (l: string) => l.startsWith("    สาเหตุ: ");

/** The lines of a rule of "all problems by type": the name and numbers, then its cause and what to do. */
function allItemLines(first: string, id: string): string[] {
  const out = [first];
  const cause = auditCauseOf(id);
  if (cause) out.push(`    สาเหตุ: ${cause}`);
  const fix = AUDIT_RULE_BY_ID[id]?.fix;
  if (fix) out.push(`    แนะนำให้ทำ: ${fix}`);
  return out;
}

/** What the message lists in a part, counted by the first line of each item. */
function itemsIn(text: string, heading: string): number {
  return section(text, heading).filter(heading === H.broken ? isBrokenLine : isRuleLine).length;
}

const restOf = (lines: string[], unit: string): number => {
  const hit = lines.map((l) => l.match(new RegExp(`^(?:… )?และอีก ([0-9,]+) ${unit}$`))).find((m) => m !== null);
  return hit ? Number(hit[1].replace(/,/g, "")) : 0;
};

function assertWholeLines(text: string): void {
  for (const l of text.split("\n")) assert.equal((l.match(/</g) ?? []).length, (l.match(/>/g) ?? []).length, `half line: ${l.slice(0, 80)}`);
}

// ---------- the head ----------

test("head: title, the five totals on one line, the compare-date line, then an empty line", () => {
  const lines = auditMessage(input(), APP).split("\n");
  assert.equal(lines[0], TITLE_LINE);
  assert.equal(lines[1], "Broken Links 1 · ปัญหาใหม่ 5 · ปัญหาเดิม 3 · ปัญหาที่ได้รับการแก้ไขแล้ว 2 · ปัญหาทั้งหมด 60");
  assert.equal(lines[2], "ปัญหาใหม่ / ปัญหาเดิม / แก้แล้ว = เทียบกับการสแกนวันที่ 2026-12-07");
  assert.equal(lines[2], sinceLine(week()));
  assert.equal(lines[3], "");
  assert.equal(lines[4], H.broken + " · 1 ลิงก์ (ต้องแก้ที่หน้าไหน)");
  // A site with a problem to fix has no healthy line.
  assert.ok(!auditMessage(input(), APP).includes("เว็บปกติ"));
});

test("head: the first scan says there is nothing to compare with", () => {
  const lines = auditMessage(input({ week: emptyWeek(null), broken: null }), null).split("\n");
  assert.equal(lines[2], "สแกนครั้งแรกของเว็บนี้ ทุกปัญหานับเป็นปัญหาใหม่");
});

test("totals line: Broken Links, new, already there, fixed, and all problems = errors + warnings + notices of the scan", () => {
  const totals = (o: Partial<AuditMessageInput>) => auditMessage(input(o), null).split("\n")[1];
  // Part totals are the sum of the URL counts of the rules, not the number of rules.
  const w = week({
    fresh: [rule({ count: 10 }), rule({ rule: "h1_missing", level: "warning", count: 20 })],
    open: [rule({ rule: "redirect_3xx", level: "notice", count: 7 })],
    fixed: [rule({ rule: "page_404", count: 4 }), rule({ rule: "h1_missing", level: "warning", count: 1 })],
  });
  assert.equal(totals({ week: w }), "Broken Links 1 · ปัญหาใหม่ 30 · ปัญหาเดิม 7 · ปัญหาที่ได้รับการแก้ไขแล้ว 5 · ปัญหาทั้งหมด 60");
  assert.equal(totals({ errors: 1000, warnings: 234, notices: 0, week: emptyWeek() }), "Broken Links 1 · ปัญหาใหม่ 0 · ปัญหาเดิม 0 · ปัญหาที่ได้รับการแก้ไขแล้ว 0 · ปัญหาทั้งหมด 1,234");
  // Broken Links is the number of broken links; 0 without a report or with an empty one.
  const many = brokenReport(Array.from({ length: 12 }, (_, i) => target({ url: `https://example.com/gone${i}` })));
  assert.ok(totals({ broken: many }).startsWith("Broken Links 12 · "));
  assert.ok(totals({ broken: null }).startsWith("Broken Links 0 · "));
  assert.ok(totals({ broken: brokenReport([]) }).startsWith("Broken Links 0 · "));
});

// ---------- a site with nothing to fix ----------

test("healthy line: only for a site with no Error-level open problem and no broken link, right under the title", () => {
  for (const o of [healthyInput(), healthyInput({ week: emptyWeek() }), healthyInput({ week: emptyWeek(null), broken: brokenReport([]) })]) {
    assert.equal(isHealthy(o), true);
    const lines = auditMessage(o, APP).split("\n");
    assert.equal(lines[0], TITLE_LINE);
    assert.equal(lines[1], HEALTHY_LINE);
    // The totals line and the compare-date line follow it.
    assert.ok(lines[2].startsWith("Broken Links 0 · ปัญหาใหม่ "), lines[2]);
    assert.equal(lines[3], sinceLine(o.week));
  }
  const notHealthy: AuditMessageInput[] = [
    input(),
    healthyInput({ errors: 1 }),
    healthyInput({ broken: brokenReport([target()]) }),
    // An Error rule is open although the scan counted no error.
    healthyInput({ week: week({ open: [rule({ count: 2 })], fresh: [], fixed: [] }) }),
    healthyInput({ week: week({ open: [], fresh: [rule({ rule: "page_404", count: 1 })], fixed: [] }) }),
  ];
  for (const o of notHealthy) {
    assert.equal(isHealthy(o), false);
    assert.ok(!auditMessage(o, APP).includes("เว็บปกติ"));
  }
});

test("healthy: the same five parts as any other site; the healthy line is the only difference in the head", () => {
  const text = auditMessage(healthyInput({ week: { ...healthyInput().week, gone: 3 }, truncated: true }), APP);
  assert.deepEqual(text.split("\n"), [
    TITLE_LINE,
    HEALTHY_LINE,
    "Broken Links 0 · ปัญหาใหม่ 5 · ปัญหาเดิม 6 · ปัญหาที่ได้รับการแก้ไขแล้ว 2 · ปัญหาทั้งหมด 11",
    "ปัญหาใหม่ / ปัญหาเดิม / แก้แล้ว = เทียบกับการสแกนวันที่ 2026-12-07",
    "",
    "*Broken Links*",
    "ไม่พบ Broken Links",
    "",
    `*ปัญหาใหม่* · 5 รายการ (Errors 0 · Warnings 5 · Notices 0) · <${REPORT}?issues=new|เปิดดูใน Mars>`,
    ":large_orange_circle: ไม่มี meta description: 5 URL",
    "    <https://example.com/a|/a>",
    "    <https://example.com/b?x=1|/b?x=1>",
    "    … และอีก 3",
    "",
    `*ปัญหาเดิม* · 6 รายการ (Errors 0 · Warnings 4 · Notices 2) · <${REPORT}?issues=existing|เปิดดูใน Mars>`,
    ":large_orange_circle: ไม่มี H1: 4 URL",
    ":large_blue_circle: URL ที่ redirect (3XX): 2 URL",
    "",
    `*ปัญหาที่ได้รับการแก้ไขแล้ว* · 2 รายการ (Errors 2 · Warnings 0 · Notices 0) · <${REPORT}?issues=fixed|เปิดดูใน Mars>`,
    ":white_check_mark: ไม่มี title หรือ title ว่าง: 2 URL",
    "",
    `*ปัญหาทั้งหมด แยกตามประเภทปัญหา* · 11 รายการ (Errors 0 · Warnings 9 · Notices 2) · <${REPORT}?issues=all|เปิดดูใน Mars>`,
    ...allItemLines(":large_orange_circle: ไม่มี meta description: 5 URL (ใหม่ 5 · เดิม 0 · แก้แล้ว 0)", "description_missing"),
    ...allItemLines(":large_orange_circle: ไม่มี H1: 4 URL (ใหม่ 0 · เดิม 4 · แก้แล้ว 0)", "h1_missing"),
    ...allItemLines(":large_blue_circle: URL ที่ redirect (3XX): 2 URL (ใหม่ 0 · เดิม 2 · แก้แล้ว 0)", "redirect_3xx"),
    "",
    "อีก 3 รายการหายไปเพราะ URL ไม่ถูกสแกนอีก (ไม่นับว่าแก้แล้ว)",
    "สแกนไม่ครบทุกหน้า (ถึงจำนวนสูงสุดของการสแกน 1 รอบ)",
    `<${REPORT}|เปิดรายงานใน Mars>`,
  ]);
});

test("healthy: a site with an empty week keeps all five parts and says what each part is missing", () => {
  const text = auditMessage(healthyInput({ week: emptyWeek(), warnings: 0, notices: 0 }), APP);
  assert.deepEqual(section(text, H.broken), [H.broken, "ไม่พบ Broken Links"]);
  assert.deepEqual(section(text, H.fresh), [H.fresh, PART_EMPTY.fresh]);
  assert.deepEqual(section(text, H.open), [H.open, PART_EMPTY.open]);
  assert.deepEqual(section(text, H.fixed), [H.fixed, PART_EMPTY.fixed]);
  assert.deepEqual(section(text, H.all), [H.all, "ไม่พบปัญหาที่เปิดอยู่ตอนนี้"]);
});

// ---------- the five parts: order ----------

test("the five headings are always there, once each, in order, each after an empty line", () => {
  const cases = [
    auditMessage(input(), APP),
    auditMessage(input(), null),
    auditMessage(input({ week: emptyWeek(), broken: null }), null),
    auditMessage(input({ week: emptyWeek(null), broken: null }), null),
    auditMessage(input({ week: emptyWeek(), errors: 0, warnings: 0, notices: 0 }), APP),
    auditMessage(healthyInput(), APP),
    auditMessage(healthyInput({ week: emptyWeek() }), null),
    auditMessage(worstCase(), APP),
    auditMessage(worstCase(), null),
  ];
  for (const text of cases) {
    const lines = text.split("\n");
    for (const h of HEADINGS) {
      assert.equal(lines.filter((l) => l.startsWith(h)).length, 1, `heading ${h}`);
      assert.equal(lines[lines.findIndex((l) => l.startsWith(h)) - 1], "", h);
    }
    assertInOrder(text, HEADINGS);
    // Every line that opens with a bold title is one of the five headings.
    const bold = lines.filter((l) => l.startsWith("*"));
    assert.equal(bold.length, 5);
    assert.ok(!text.includes("\n\n\n"));
  }
});

test("order check: Broken Links, new, already there, fixed, all problems by type; the head and totals come before them", () => {
  const text = auditMessage(input(), APP);
  const at = HEADINGS.map((h) => text.indexOf(h));
  for (let i = 1; i < at.length; i++) assert.ok(at[i] > at[i - 1], HEADINGS[i]);
  assert.ok(text.indexOf("Broken Links 1 · ปัญหาใหม่") < at[0]);
  assert.ok(text.indexOf("เทียบกับการสแกนวันที่") < at[0]);
});

// ---------- part 1: Broken Links ----------

test("Broken Links: where to fix each link and why it is broken, or no broken link", () => {
  const withLinks = auditMessage(input(), null);
  assert.deepEqual(section(withLinks, H.broken), [
    "*Broken Links* · 1 ลิงก์ (ต้องแก้ที่หน้าไหน)",
    "1. `404` <https://example.com/gone>  [ใหม่]",
    '    ต้องแก้ที่: <https://example.com/blog/post-1|/blog/post-1> ข้อความลิงก์ "Read more" (เนื้อหา)',
    `    สาเหตุ: ${brokenCause(404, null)}`,
  ]);
  assert.ok(!withLinks.includes("ไม่พบ Broken Links"));
  for (const broken of [null, brokenReport([])]) {
    const none = auditMessage(input({ broken }), null);
    assert.deepEqual(section(none, H.broken), [H.broken, "ไม่พบ Broken Links"]);
    assert.ok(!none.includes("ต้องแก้ที่หน้าไหน"));
  }
});

test("Broken Links: a link that is not new has no [ใหม่] mark; a link nothing links to says so", () => {
  const text = auditMessage(input({ broken: brokenReport([target({ isNew: false, sources: [] })]) }), null);
  const part = section(text, H.broken);
  assert.equal(part[1], "1. `404` <https://example.com/gone>");
  assert.ok(!part[1].includes("[ใหม่]"));
  assert.equal(part[2], "    ไม่มีหน้าไหนลิงก์มา (พบจาก sitemap หรือเคยเปิดได้มาก่อน)");
  assert.equal(part[3], `    สาเหตุ: ${brokenCause(404, null)}`);
});

test("Broken Links: the cause line follows the status of each link", () => {
  const targets = [
    target({ url: "https://example.com/gone" }),
    target({ url: "https://example.com/down", httpStatus: 500 }),
    target({ url: "https://example.com/slow", httpStatus: null, error: "timeout" }),
  ];
  const part = section(auditMessage(input({ broken: brokenReport(targets) }), null), H.broken);
  assert.equal(part[0], "*Broken Links* · 3 ลิงก์ (ต้องแก้ที่หน้าไหน)");
  assert.equal(part.filter(isCauseLine).length, 3);
  for (const t of targets) {
    const at = part.findIndex((l) => l.includes(`<${t.url}>`));
    assert.ok(at > 0, t.url);
    const next = part.slice(at + 1).findIndex(isBrokenLine);
    const block = next < 0 ? part.slice(at) : part.slice(at, at + 1 + next);
    assert.equal(block[block.length - 1], `    สาเหตุ: ${brokenCause(t.httpStatus, t.error)}`);
    assert.ok(brokenCause(t.httpStatus, t.error).length > 0);
  }
});

test("Broken Links: at most 5 blocks, then how many links are left", () => {
  assert.equal(MAX_BROKEN_TARGETS_IN_AUDIT_MESSAGE, 5);
  const targets = Array.from({ length: 8 }, (_, i) => target({ url: `https://example.com/gone${i}` }));
  const part = section(auditMessage(input({ broken: brokenReport(targets) }), null), H.broken);
  assert.equal(part[0], "*Broken Links* · 8 ลิงก์ (ต้องแก้ที่หน้าไหน)");
  assert.equal(part.filter(isBrokenLine).length, 5);
  assert.equal(part.filter(isCauseLine).length, 5);
  assert.equal(part[part.length - 1], "และอีก 3 ลิงก์");
  assert.ok(!part.includes(CUT_NOTE));
  const five = section(auditMessage(input({ week: emptyWeek(), broken: brokenReport(targets.slice(0, 5)) }), null), H.broken);
  assert.equal(five.filter(isBrokenLine).length, 5);
  assert.ok(!five.some((l) => l.includes("และอีก")));
});

// ---------- parts 2 to 4: new, already there, fixed ----------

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
  assert.deepEqual(section(text, H.fresh), ["*ปัญหาใหม่* · 5 รายการ (Errors 0 · Warnings 5 · Notices 0)", ":large_orange_circle: ไม่มี meta description: 5 URL"]);
  assert.deepEqual(section(text, H.open), [
    "*ปัญหาเดิม* · 12 รายการ (Errors 4 · Warnings 6 · Notices 2)",
    ":red_circle: ไม่มี title หรือ title ว่าง: 4 URL",
    ":large_orange_circle: ไม่มี H1: 6 URL",
    ":large_blue_circle: URL ที่ redirect (3XX): 2 URL",
  ]);
  assert.deepEqual(section(text, H.fixed), [
    "*ปัญหาที่ได้รับการแก้ไขแล้ว* · 2 รายการ (Errors 1 · Warnings 1 · Notices 0)",
    ":white_check_mark: หน้า 404 (ไม่พบหน้า): 1 URL",
    ":white_check_mark: ไม่มี H1: 1 URL",
  ]);
});

test("every rule of the fixed part has the check mark, whatever its level; the other parts have the level icon", () => {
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
  const fixed = section(text, H.fixed);
  assert.ok(fixed.includes(":white_check_mark: ไม่มี title หรือ title ว่าง: 3 URL"));
  assert.ok(fixed.includes(":white_check_mark: ไม่มี H1: 3 URL"));
  assert.ok(fixed.includes(":white_check_mark: URL ที่ redirect (3XX): 3 URL"));
  assert.ok(fixed.slice(1).every((l) => l.startsWith(":white_check_mark: ")));
  // Nothing is open: a fixed rule is not listed under all problems by type, and no level icon is left.
  assert.deepEqual(section(text, H.all), [H.all, "ไม่พบปัญหาที่เปิดอยู่ตอนนี้"]);
  for (const icon of LEVEL_ICONS) assert.ok(!text.includes(icon), icon);
  // The open parts use the icon of the level.
  const open = auditMessage(input({ week: week({ fresh: [], fixed: [], open: [rule({ level: "error" }), rule({ rule: "h1_missing", level: "warning" }), rule({ rule: "redirect_3xx", level: "notice" })] }) }), null);
  assert.deepEqual(
    section(open, H.open).filter(isRuleLine).map((l) => l.split(" ")[0]),
    LEVEL_ICONS,
  );
});

test("only the new problems list example URLs: at most MAX_URLS_PER_RULE, then how many are left", () => {
  assert.equal(MAX_URLS_PER_RULE, 2);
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
  assert.ok(!text.includes("only-open"));
  assert.ok(!text.includes("only-fixed"));
  assert.deepEqual(section(text, H.fresh).slice(1), [
    ":large_orange_circle: ไม่มี meta description: 5 URL",
    "    <https://example.com/a|/a>",
    "    <https://example.com/b?x=1|/b?x=1>",
    "    … และอีก 3",
  ]);
  // The third URL is not listed, and the two are listed once: not again under all problems by type.
  assert.ok(!text.includes("<https://example.com/c|"));
  assert.equal(text.split("<https://example.com/a|").length - 1, 1);
  // No example URL under the other parts.
  for (const h of [H.open, H.fixed, H.all]) assert.ok(!section(text, h).some((l) => l.includes("<https://")), h);
});

test("a rule with exactly the shown URLs has no 'and more' line; a rule without URLs is the line alone", () => {
  const text = auditMessage(input({ week: week({ fresh: [rule({ count: 2, urls: ["https://example.com/a", "https://example.com/b"] })] }), broken: null }), null);
  assert.ok(text.includes("    <https://example.com/b|/b>"));
  assert.ok(!text.includes("… และอีก"));
  const none = auditMessage(input({ week: week({ fresh: [rule({ count: 2, urls: [] })] }), broken: null }), null);
  assert.deepEqual(section(none, H.fresh).slice(1), [":red_circle: ไม่มี title หรือ title ว่าง: 2 URL"]);
});

test("empty parts show the text of partEmptyText; on the first scan the already-there and fixed parts say there is nothing to compare", () => {
  const empty = auditMessage(input({ week: emptyWeek(), broken: null }), null);
  assert.deepEqual(section(empty, H.fresh), [H.fresh, PART_EMPTY.fresh]);
  assert.deepEqual(section(empty, H.open), [H.open, PART_EMPTY.open]);
  assert.deepEqual(section(empty, H.fixed), [H.fixed, PART_EMPTY.fixed]);
  assert.equal(PART_EMPTY.fresh, partEmptyText("fresh", emptyWeek()));

  const first = auditMessage(input({ week: emptyWeek(null), broken: null }), null);
  assert.deepEqual(section(first, H.fresh), [H.fresh, partEmptyText("fresh", emptyWeek(null))]);
  assert.deepEqual(section(first, H.open), [H.open, "สแกนครั้งแรก ยังไม่มีข้อมูลให้เทียบ"]);
  assert.deepEqual(section(first, H.fixed), [H.fixed, "สแกนครั้งแรก ยังไม่มีข้อมูลให้เทียบ"]);
  assert.ok(!first.includes(PART_EMPTY.open));
  assert.ok(!first.includes(PART_EMPTY.fixed));
});

test("links_to_broken lists no example URLs among the new problems when broken links are present, and lists them when there is no broken report", () => {
  const linking = rule({ rule: "links_to_broken", count: 2, urls: ["https://example.com/p1", "https://example.com/p2"] });
  const w = week({ open: [], fixed: [], fresh: [linking] });
  const withBroken = auditMessage(input({ week: w, broken: brokenReport([target({ isNew: true })]) }), null);
  assert.deepEqual(section(withBroken, H.fresh).slice(1), [":red_circle: หน้ามีลิงก์ไปหน้าเสีย: 2 URL"]);
  assert.ok(!withBroken.includes("<https://example.com/p1|"));
  assert.ok(!withBroken.includes("<https://example.com/p2|"));
  // Another rule of the same part keeps its URLs.
  const mixed = auditMessage(input({ week: week({ open: [], fixed: [], fresh: [linking, rule({ rule: "h1_missing", level: "warning", count: 3 })] }), broken: brokenReport([target()]) }), null);
  assert.ok(mixed.includes("    <https://example.com/a|/a>"));
  assert.ok(!mixed.includes("<https://example.com/p1|"));
  for (const broken of [null, brokenReport([])]) {
    const without = auditMessage(input({ week: w, broken }), null);
    assert.deepEqual(section(without, H.fresh).slice(1), [":red_circle: หน้ามีลิงก์ไปหน้าเสีย: 2 URL", "    <https://example.com/p1|/p1>", "    <https://example.com/p2|/p2>"]);
  }
});

test("more than MAX_RULES_IN_AUDIT_MESSAGE rules in a part: 5 shown and how many types are left", () => {
  assert.equal(MAX_RULES_IN_AUDIT_MESSAGE, 5);
  const ids = ["title_missing", "page_404", "broken_image", "h1_missing", "title_duplicate", "redirect_3xx", "description_missing", "page_5xx"];
  const many = ids.map((id, i) => rule({ rule: id, count: 20 - i, urls: [] }));
  const text = auditMessage(input({ week: week({ open: many, fixed: many, fresh: many }), broken: null }), null);
  for (const h of [H.fresh, H.open, H.fixed, H.all]) {
    const part = section(text, h);
    assert.equal(part.filter(isRuleLine).length, 5, h);
    assert.equal(part[part.length - 1], "… และอีก 3 ประเภท", h);
    assert.ok(!part.includes(CUT_NOTE), h);
  }
  // The heading still counts every rule.
  const sum = many.reduce((n, r) => n + r.count, 0);
  assert.ok(section(text, H.open)[0].includes(`· ${sum} รายการ`));
  const exactly = auditMessage(input({ week: week({ open: many.slice(0, 5), fixed: [], fresh: [] }), broken: null }), null);
  assert.ok(!/^… และอีก [\d,]+ ประเภท$/m.test(exactly));
  assert.equal(itemsIn(exactly, H.open), 5);
});

// ---------- part 5: all problems by type ----------

test("all problems by type: the total and level split of the scan in the heading, with its tab link", () => {
  const text = auditMessage(input(), APP);
  assert.equal(section(text, H.all)[0], `*ปัญหาทั้งหมด แยกตามประเภทปัญหา* · 60 รายการ (Errors 12 · Warnings 40 · Notices 8) · <${REPORT}?issues=all|เปิดดูใน Mars>`);
  const big = auditMessage(input({ errors: 1, warnings: 0, notices: 9999 }), null);
  assert.equal(section(big, H.all)[0], "*ปัญหาทั้งหมด แยกตามประเภทปัญหา* · 10,000 รายการ (Errors 1 · Warnings 0 · Notices 9,999)");
  // No share in percent.
  assert.ok(!text.includes("%"));
});

test("all problems by type: one item per rule open now, with how its number splits, the cause and what to do", () => {
  const part = section(auditMessage(input(), null), H.all);
  assert.deepEqual(part.slice(1), [
    ...allItemLines(":red_circle: ไม่มี title หรือ title ว่าง: 3 URL (ใหม่ 0 · เดิม 3 · แก้แล้ว 0)", "title_missing"),
    ...allItemLines(":large_orange_circle: ไม่มี meta description: 5 URL (ใหม่ 5 · เดิม 0 · แก้แล้ว 0)", "description_missing"),
  ]);
  for (const l of part.filter(isRuleLine)) {
    const at = part.indexOf(l);
    assert.ok(isCauseLine(part[at + 1]), l);
    assert.ok(part[at + 2].startsWith("    แนะนำให้ทำ: "), l);
  }
  // A rule that is only in the fixed part is not open now: not listed.
  assert.ok(!part.some((l) => l.includes("ไม่มี H1")));
  // No example URL in this part.
  assert.ok(!part.some((l) => l.includes("<https://example.com/")));
});

test("all problems by type: the new and the already-there URLs of a rule are added, the fixed ones are said apart", () => {
  const text = auditMessage(
    input({
      week: week({
        open: [rule({ count: 4 }), rule({ rule: "redirect_3xx", level: "notice", count: 2 })],
        fresh: [rule({ count: 1 }), rule({ rule: "h1_missing", level: "warning", count: 6 })],
        fixed: [rule({ count: 9 }), rule({ rule: "page_404", count: 3 })],
      }),
    }),
    null,
  );
  assert.deepEqual(
    section(text, H.all).filter(isRuleLine),
    [
      ":red_circle: ไม่มี title หรือ title ว่าง: 5 URL (ใหม่ 1 · เดิม 4 · แก้แล้ว 9)",
      ":large_orange_circle: ไม่มี H1: 6 URL (ใหม่ 6 · เดิม 0 · แก้แล้ว 0)",
      ":large_blue_circle: URL ที่ redirect (3XX): 2 URL (ใหม่ 0 · เดิม 2 · แก้แล้ว 0)",
    ],
  );
  assert.ok(!section(text, H.all).some((l) => l.includes("หน้า 404")));
});

test("all problems by type: the cause line is one sentence per rule; a rule this code does not know is the line alone", () => {
  for (const id of ["title_missing", "page_404", "h1_missing", "redirect_3xx"]) {
    assert.ok((auditCauseOf(id) ?? "").length > 0, id);
    const part = section(auditMessage(input({ week: week({ open: [rule({ rule: id, level: AUDIT_RULE_BY_ID[id].level })], fresh: [], fixed: [] }) }), null), H.all);
    const at = part.findIndex(isRuleLine);
    assert.ok(part[at].includes(AUDIT_RULE_BY_ID[id].title), id);
    assert.equal(part[at + 1], `    สาเหตุ: ${auditCauseOf(id)}`);
    assert.equal(part.filter(isCauseLine).length, 1);
  }
  assert.equal(auditCauseOf("retired_rule"), null);
  const unknown = section(auditMessage(input({ week: week({ open: [rule({ rule: "retired_rule", level: "error", count: 7 })], fresh: [], fixed: [] }) }), null), H.all);
  assert.deepEqual(unknown.slice(1), [":red_circle: retired_rule: 7 URL (ใหม่ 0 · เดิม 7 · แก้แล้ว 0)"]);
});

test("all problems by type: errors first, then warnings, then notices", () => {
  const w = week({
    open: [rule({ rule: "redirect_3xx", level: "notice", count: 50 }), rule({ rule: "h1_missing", level: "warning", count: 20 }), rule({ rule: "title_missing", level: "error", count: 1 })],
    fresh: [],
    fixed: [],
  });
  const part = section(auditMessage(input({ week: w }), null), H.all).filter(isRuleLine);
  assert.deepEqual(
    part.map((l) => l.split(" ")[0]),
    [":red_circle:", ":large_orange_circle:", ":large_blue_circle:"],
  );
});

test("all problems by type: at most 5 items, then how many types are left", () => {
  const ids = ["title_missing", "page_404", "broken_image", "h1_missing", "title_duplicate", "redirect_3xx", "description_missing", "page_5xx"];
  const many = ids.map((id, i) => rule({ rule: id, count: 20 - i, urls: [] }));
  const part = section(auditMessage(input({ week: week({ open: many, fixed: [], fresh: [] }), broken: null }), null), H.all);
  assert.equal(part.filter(isRuleLine).length, 5);
  assert.equal(part.filter(isCauseLine).length, 5);
  assert.equal(part[part.length - 1], "… และอีก 3 ประเภท");
});

test("all problems by type: nothing open says so in words, with no totals", () => {
  const text = auditMessage(input({ week: emptyWeek(), errors: 0, previousErrors: 0, warnings: 0, notices: 0, broken: null }), APP);
  assert.deepEqual(section(text, H.all), [H.all, "ไม่พบปัญหาที่เปิดอยู่ตอนนี้"]);
  assert.ok(!text.includes("(Errors 0 · Warnings 0 · Notices 0)"));
  // Only a fixed rule: nothing is open now.
  const fixedOnly = auditMessage(input({ week: week({ open: [], fresh: [], fixed: [rule()] }), errors: 0, warnings: 0, notices: 0, broken: null }), null);
  assert.deepEqual(section(fixedOnly, H.all), [H.all, "ไม่พบปัญหาที่เปิดอยู่ตอนนี้"]);
});

// ---------- links to the tabs of the report ----------

test("each part with rules ends its heading with the link to its tab in Mars; Broken Links has none", () => {
  const text = auditMessage(input(), APP);
  const heading = (h: string) => section(text, h)[0];
  assert.equal(heading(H.fresh), `*ปัญหาใหม่* · 5 รายการ (Errors 0 · Warnings 5 · Notices 0) · <${REPORT}?issues=new|เปิดดูใน Mars>`);
  assert.equal(heading(H.open), `*ปัญหาเดิม* · 3 รายการ (Errors 3 · Warnings 0 · Notices 0) · <${REPORT}?issues=existing|เปิดดูใน Mars>`);
  assert.equal(heading(H.fixed), `*ปัญหาที่ได้รับการแก้ไขแล้ว* · 2 รายการ (Errors 0 · Warnings 2 · Notices 0) · <${REPORT}?issues=fixed|เปิดดูใน Mars>`);
  assert.ok(heading(H.all).endsWith(` · <${REPORT}?issues=all|เปิดดูใน Mars>`));
  assert.equal(heading(H.broken), "*Broken Links* · 1 ลิงก์ (ต้องแก้ที่หน้าไหน)");
  for (const tab of ["all", "new", "existing", "fixed"]) assert.equal(text.split(`?issues=${tab}|`).length - 1, 1, tab);
  // A bare host gets https in the tab links too.
  assert.ok(auditMessage(input(), "mars.example.com/").includes(`<${REPORT}?issues=existing|เปิดดูใน Mars>`));
});

test("an empty part has no tab link", () => {
  const text = auditMessage(input({ week: emptyWeek(), errors: 0, warnings: 0, notices: 0, broken: null }), APP);
  assert.ok(!text.includes("?issues="));
  assert.ok(!text.includes("เปิดดูใน Mars"));
  // The report link of the tail is the only link to Mars.
  assert.equal(text.split("Mars").length - 1, 1);
});

test("without appUrl the text has no link to Mars at all", () => {
  for (const o of [input(), worstCase(), healthyInput(), input({ week: emptyWeek(), broken: null }), input({ week: week({ gone: 4 }), truncated: true })]) {
    const text = auditMessage(o, null);
    assert.ok(!text.includes("?issues="));
    assert.ok(!text.includes("Mars"));
    assert.ok(!text.includes("/website-monitor/links/"));
  }
  const text = auditMessage(input(), null);
  assert.equal(section(text, H.fresh)[0], "*ปัญหาใหม่* · 5 รายการ (Errors 0 · Warnings 5 · Notices 0)");
  assert.equal(section(text, H.all)[0], "*ปัญหาทั้งหมด แยกตามประเภทปัญหา* · 60 รายการ (Errors 12 · Warnings 40 · Notices 8)");
});

// ---------- the tail ----------

test("tail: gone note, truncation note and the report link, in that order, after an empty line", () => {
  const text = auditMessage(input({ week: week({ gone: 7 }), truncated: true }), APP);
  const lines = text.split("\n");
  assert.equal(lines[lines.length - 1], "<https://mars.example.com/website-monitor/links/m1|เปิดรายงานใน Mars>");
  assert.equal(lines[lines.length - 2], "สแกนไม่ครบทุกหน้า (ถึงจำนวนสูงสุดของการสแกน 1 รอบ)");
  assert.equal(lines[lines.length - 3], "อีก 7 รายการหายไปเพราะ URL ไม่ถูกสแกนอีก (ไม่นับว่าแก้แล้ว)");
  assert.equal(lines[lines.length - 4], "");
});

test("tail: no gone note without gone issues, no truncation note when the crawl was complete, nothing after the last part without appUrl", () => {
  const text = auditMessage(input({ week: week({ gone: 0 }), truncated: false }), APP);
  assert.ok(!text.includes("ไม่นับว่าแก้แล้ว"));
  assert.ok(!text.includes("สแกนไม่ครบ"));
  assert.deepEqual(text.split("\n").slice(-2), ["", `<${REPORT}|เปิดรายงานใน Mars>`]);
  // Without appUrl and without notes: no tail block at all, no trailing newline.
  const bare = auditMessage(input({ week: week({ gone: 0 }) }), null);
  assert.ok(!bare.endsWith("\n"));
  assert.ok(isRuleLine(bare.split("\n").pop() ?? "") || (bare.split("\n").pop() ?? "").startsWith("    "));
  const goneOnly = auditMessage(input({ week: week({ gone: 2 }) }), null).split("\n");
  assert.equal(goneOnly[goneOnly.length - 1], "อีก 2 รายการหายไปเพราะ URL ไม่ถูกสแกนอีก (ไม่นับว่าแก้แล้ว)");
  assert.equal(goneOnly[goneOnly.length - 2], "");
  const truncatedOnly = auditMessage(input({ truncated: true }), null).split("\n");
  assert.equal(truncatedOnly[truncatedOnly.length - 1], "สแกนไม่ครบทุกหน้า (ถึงจำนวนสูงสุดของการสแกน 1 รอบ)");
});

test("report link: a bare host gets https", () => {
  assert.ok(auditMessage(input(), "mars.example.com/").endsWith("<https://mars.example.com/website-monitor/links/m1|เปิดรายงานใน Mars>"));
  assert.ok(auditMessage(input(), APP).includes("|เปิดรายงานใน Mars>"));
});

// ---------- the length cap and what is cut first ----------

test("nothing is cut and there is no cut note for a normal input", () => {
  for (const o of [input(), healthyInput()]) {
    const text = auditMessage(o, APP);
    assert.ok(text.length <= MAX_MESSAGE_CHARS);
    assert.ok(!text.includes("ดูทั้งหมดในรายงาน"));
  }
});

test("worst case: at most MAX_MESSAGE_CHARS, five headings, totals line and tail stay, no line is cut in the middle", () => {
  for (const app of [APP, null]) {
    const text = auditMessage(worstCase(), app);
    const lines = text.split("\n");
    assert.ok(text.length <= MAX_MESSAGE_CHARS, `length ${text.length}`);
    assertInOrder(text, HEADINGS);
    assert.equal(lines[0].startsWith(":mag: *SITE AUDIT* "), true);
    assert.equal(lines[1], "Broken Links 30 · ปัญหาใหม่ 7,172 · ปัญหาเดิม 7,172 · ปัญหาที่ได้รับการแก้ไขแล้ว 7,172 · ปัญหาทั้งหมด 60");
    assert.ok(text.includes("*Broken Links* · 30 ลิงก์ (ต้องแก้ที่หน้าไหน)"));
    assert.ok(lines.some((l) => l.startsWith("*ปัญหาใหม่* · 7,172 รายการ")));
    assert.ok(lines.some((l) => l.startsWith("*ปัญหาทั้งหมด แยกตามประเภทปัญหา* · 60 รายการ")));
    assert.ok(text.includes(CUT_NOTE));
    assert.ok(text.includes("อีก 12 รายการหายไปเพราะ URL ไม่ถูกสแกนอีก"));
    assert.ok(text.includes("สแกนไม่ครบทุกหน้า"));
    if (app) {
      assert.equal(lines[lines.length - 1], `<${REPORT}|เปิดรายงานใน Mars>`);
      for (const tab of ["new", "existing", "fixed", "all"]) assert.ok(text.includes(`<${REPORT}?issues=${tab}|เปิดดูใน Mars>`), tab);
    }
    assertWholeLines(text);
  }
});

test("a part that lost lines ends with the cut note; the 'and N more' line and the note come after the kept items", () => {
  const text = auditMessage(input({ week: week({ fresh: longRules("new", 8), open: longRules("old", 8), fixed: longRules("done", 8) }), broken: null }), null);
  assert.ok(text.length <= MAX_MESSAGE_CHARS);
  let cut = 0;
  for (const h of [H.fresh, H.open, H.fixed, H.all]) {
    const part = section(text, h);
    if (itemsIn(text, h) < 5) {
      cut++;
      assert.equal(part[part.length - 1], CUT_NOTE, h);
      assert.match(part[part.length - 2], /^… และอีก [\d,]+ ประเภท$/, h);
    }
  }
  assert.ok(cut > 0);
  assertWholeLines(text);
});

test("a list that lost lines still adds up: the entries written out plus the 'and N more' number give the total", () => {
  // Worst case: the Broken Links are the first list to be filled, but one block alone is too long for the message.
  const worst = section(auditMessage(worstCase(), APP), H.broken);
  assert.equal(worst.filter(isBrokenLine).length + restOf(worst, "ลิงก์"), 30);
  assert.ok(worst.includes(CUT_NOTE));

  // Rule lists: 8 new, 8 already there, 8 fixed, with names long enough that not even 5 of a part fit.
  const text = auditMessage(input({ week: week({ fresh: longRules("new", 8), open: longRules("old", 8), fixed: longRules("done", 8) }), broken: null }), null);
  // 8 + 8 types are open now (the fixed ones are not listed under all problems by type).
  const totals = [8, 8, 8, 16];
  [H.fresh, H.open, H.fixed, H.all].forEach((h, i) => {
    const part = section(text, h);
    assert.equal(itemsIn(text, h) + restOf(part, "ประเภท"), totals[i], `${h}: ${itemsIn(text, h)} shown`);
  });

  // Broken Links cut to a few blocks: the blocks plus the rest still give 8.
  const targets = Array.from({ length: 8 }, (_, i) => target({ url: `https://example.com/${"y".repeat(500)}-${i}`, sources: [{ url: `https://example.com/${"s".repeat(450)}-${i}`, anchor: "x", area: "content" }] }));
  const some = section(auditMessage(input({ broken: brokenReport(targets) }), null), H.broken);
  assert.ok(some.filter(isBrokenLine).length < 5);
  assert.equal(some.filter(isBrokenLine).length + restOf(some, "ลิงก์"), 8);

  // Nothing cut: the line counts what the cap of the list leaves out, and there is no cut note.
  const short = section(auditMessage(input({ week: week({ fresh: Array.from({ length: 7 }, (_, i) => rule({ rule: `r${i}`, urls: [] })), open: [], fixed: [] }), broken: null }), null), H.fresh);
  assert.equal(short.filter(isRuleLine).length, MAX_RULES_IN_AUDIT_MESSAGE);
  assert.equal(restOf(short, "ประเภท"), 7 - MAX_RULES_IN_AUDIT_MESSAGE);
  assert.ok(!short.includes(CUT_NOTE));
});

test("the length is capped without appUrl, with long rule names and when every part is long", () => {
  const cases = [
    worstCase(),
    input({ week: week({ open: longRules("old", 8), fresh: longRules("new", 8), fixed: longRules("done", 8), gone: 5 }), truncated: true }),
    input({ week: week({ open: longRules("same", 8), fresh: longRules("same", 8), fixed: longRules("same", 8) }) }),
    healthyInput({ week: week({ open: longRules("old", 12), fresh: longRules("new", 12), fixed: longRules("done", 12), gone: 12 }), truncated: true }),
  ];
  for (const o of cases) {
    for (const app of [APP, null]) {
      const text = auditMessage(o, app);
      assert.ok(text.length <= MAX_MESSAGE_CHARS, `length ${text.length}`);
      assertInOrder(text, HEADINGS);
      assert.ok(text.includes(CUT_NOTE));
      assertWholeLines(text);
    }
  }
});

test("cut order: the Broken Links are filled first; once a block does not fit, every part after them has no item left", () => {
  const targetsOf = (len: number) =>
    Array.from({ length: 5 }, (_, i) =>
      target({ url: `https://example.com/${"y".repeat(len)}-${i}`, sources: [{ url: `https://example.com/blog/${"s".repeat(len)}-${i}`, anchor: "Read more", area: "content" }] }),
    );
  const kept: number[] = [];
  let sawBlockWithoutCause = false;
  for (let len = 20; len <= 1700; len += 5) {
    const text = auditMessage(input({ broken: brokenReport(targetsOf(len)) }), APP);
    assert.ok(text.length <= MAX_MESSAGE_CHARS, `len ${len}: length ${text.length}`);
    assertInOrder(text, HEADINGS);
    const broken = section(text, H.broken);
    const shown = broken.filter(isBrokenLine).length;
    const causes = broken.filter(isCauseLine).length;
    kept.push(shown);
    assert.ok(causes <= shown);
    if (causes < shown) sawBlockWithoutCause = true;
    if (shown < 5) {
      // A block that does not fit stops the filling: the lists after it get no line, a shorter line further down does not take its place.
      assert.equal(broken[broken.length - 1], CUT_NOTE, `len ${len}`);
      for (const h of [H.fresh, H.open, H.fixed, H.all]) {
        assert.equal(itemsIn(text, h), 0, `len ${len}: ${h}`);
        assert.equal(section(text, h).at(-1), CUT_NOTE, `len ${len}: ${h}`);
      }
    } else if (causes < shown) {
      assert.equal(broken[broken.length - 1], CUT_NOTE, `len ${len}`);
    } else {
      assert.ok(!broken.includes(CUT_NOTE));
    }
    // The headings and the totals are there whatever was cut.
    assert.equal(text.split("\n")[1], "Broken Links 5 · ปัญหาใหม่ 5 · ปัญหาเดิม 3 · ปัญหาที่ได้รับการแก้ไขแล้ว 2 · ปัญหาทั้งหมด 60");
  }
  // Short links are all listed, the longest ones not at all, and a longer link never shows more of them.
  assert.equal(kept[0], 5);
  assert.equal(kept[kept.length - 1], 0);
  for (let i = 1; i < kept.length; i++) assert.ok(kept[i] <= kept[i - 1], `kept ${kept[i - 1]} then ${kept[i]}`);
  // A link with no room for its cause keeps the block without it.
  assert.ok(sawBlockWithoutCause);
});

test("cut order: new, then already there, then fixed, then all problems by type; a part loses lines only when every part after it has none left", () => {
  const shownIn = (text: string, h: string) => itemsIn(text, h);
  const seen = new Set<string>();
  for (let len = 20; len <= 900; len += 10) {
    const text = auditMessage(input({ week: week({ fresh: longRules("new", 3, len), open: longRules("old", 3, len), fixed: longRules("done", 3, len) }), broken: null }), null);
    assert.ok(text.length <= MAX_MESSAGE_CHARS, `len ${len}: length ${text.length}`);
    const parts = [H.fresh, H.open, H.fixed, H.all];
    // All problems by type lists the three new and the three already-there rules: 5 at most.
    const counts = parts.map((h) => shownIn(text, h));
    const full = [3, 3, 3, 5];
    seen.add(counts.join(","));
    for (let i = 0; i < 3; i++) {
      if (counts[i] < full[i]) for (let j = i + 1; j < 4; j++) assert.equal(counts[j], 0, `len ${len}: ${counts.join(",")}`);
    }
    parts.forEach((h, i) => assert.equal(section(text, h).includes(CUT_NOTE), counts[i] < full[i], `len ${len}: ${h}`));
  }
  assert.ok(seen.has("3,3,3,5"));
  const kinds = Array.from(seen);
  // The last part is the first to lose lines, and the new problems are the last of the four to lose theirs.
  assert.ok(kinds.some((c) => /^3,3,3,[0-4]$/.test(c)), kinds.join(" | "));
  assert.ok(kinds.some((c) => /^[0-3],0,0,0$/.test(c)), kinds.join(" | "));
});

test("cut order: the last part loses lines first, the Broken Links last, and an item of the last part can stay as its first line only", () => {
  const ids = ["title_missing", "page_404", "h1_missing", "title_duplicate", "description_missing"];
  const base = (n: number): AuditMessageInput =>
    input({
      monitor: { ...monitor, name: "x".repeat(n) },
      broken: brokenReport([target({ url: "https://example.com/gone1" }), target({ url: "https://example.com/gone2" })]),
      week: week({
        fresh: ids.slice(0, 2).map((id, i) => rule({ rule: id, level: AUDIT_RULE_BY_ID[id].level, count: 4 - i, urls: [] })),
        open: ids.slice(2, 4).map((id, i) => rule({ rule: id, level: AUDIT_RULE_BY_ID[id].level, count: 3 - i, urls: [] })),
        fixed: [rule({ rule: "description_missing", level: "warning", count: 2, urls: [] })],
      }),
    });
  const parts = [H.broken, H.fresh, H.open, H.fixed, H.all];
  // The first length of the site name at which each part has lost a line.
  const firstCut = new Map<string, number>();
  let firstLineOnly = false;
  for (let n = 0; n < 4000; n++) {
    const text = auditMessage(base(n), null);
    if (text.length > MAX_MESSAGE_CHARS) break;
    for (const h of parts) if (!firstCut.has(h) && section(text, h).includes(CUT_NOTE)) firstCut.set(h, n);
    if (firstCut.size === 1 && firstCut.has(H.all) && !firstLineOnly) {
      // The very first cut: the last item of the last part, written as its first line only.
      const all = section(text, H.all);
      const last = all.map((l, i) => (isRuleLine(l) ? i : -1)).filter((i) => i >= 0).pop() ?? -1;
      assert.ok(last > 0);
      assert.ok(!isCauseLine(all[last + 1] ?? ""), all.slice(last).join(" / "));
      assert.ok(all.filter(isCauseLine).length === all.filter(isRuleLine).length - 1);
      firstLineOnly = true;
    }
  }
  assert.ok(!auditMessage(base(0), null).includes(CUT_NOTE), "the fixture must fit whole at the start");
  assert.ok(firstLineOnly);
  const at = (h: string) => firstCut.get(h) ?? Infinity;
  assert.ok(at(H.all) < Infinity);
  assert.ok(at(H.all) <= at(H.fixed), `${at(H.all)} ${at(H.fixed)}`);
  assert.ok(at(H.fixed) <= at(H.open), `${at(H.fixed)} ${at(H.open)}`);
  assert.ok(at(H.open) <= at(H.fresh), `${at(H.open)} ${at(H.fresh)}`);
  assert.ok(at(H.fresh) <= at(H.broken), `${at(H.fresh)} ${at(H.broken)}`);
  // Strictly: the last part is cut before the Broken Links.
  assert.ok(at(H.all) < at(H.broken));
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
  ];
  for (const t of texts) {
    for (const tag of ["<@", "<!subteam", "<!channel", "<!here", "<!everyone", "<!"]) assert.ok(!t.includes(tag), tag);
  }
});

test("the text never has the old Health score line, the watch section, numbered headings, bars or percent shares", () => {
  const texts = [
    auditMessage(input(), APP),
    auditMessage(input({ broken: null }), null),
    auditMessage(input({ week: emptyWeek(null) }), null),
    auditMessage(worstCase(), APP),
    auditMessage(healthyInput(), APP),
    auditMessage(healthyInput({ week: emptyWeek() }), null),
  ];
  for (const t of texts) {
    assert.ok(!t.includes("Health score"));
    assert.ok(!t.includes("ข้อควรระวัง"));
    assert.ok(!/มีปัญหาที่ต้องแก้ \d/.test(t));
    assert.ok(!/^\*[1-4]\. /m.test(t));
    for (const bar of ["█", "▇", "░"]) assert.ok(!t.includes(bar), bar);
    assert.ok(!t.includes("%)"));
    assert.ok(!t.includes("ตรวจ 512 URL"));
  }
});

test("text from the site is escaped", () => {
  const text = auditMessage(input({ week: week({ fresh: [rule({ urls: ["https://example.com/p?a=1&b=<2>|x"], count: 1 })] }), broken: null }), null);
  assert.ok(text.includes("<https://example.com/p?a=1&amp;b=&lt;2&gt;%7Cx|"));
  assert.equal(text.split("\n")[0], TITLE_LINE);
  assert.ok(!text.split("\n")[0].includes("<A&B>"));
  const unknown = auditMessage(input({ week: week({ open: [rule({ rule: "odd<rule>&co", level: "warning", count: 1 })], fresh: [], fixed: [] }) }), null);
  assert.ok(unknown.includes(":large_orange_circle: odd&lt;rule&gt;&amp;co: 1 URL"));
  // The same rule name under all problems by type.
  assert.ok(section(unknown, H.all).some((l) => l.startsWith(":large_orange_circle: odd&lt;rule&gt;&amp;co: 1 URL (")));
  assert.ok(!unknown.includes("odd<rule>"));
});

test("text of broken links is escaped: the link, the page that has it and the link text", () => {
  const text = auditMessage(
    input({
      broken: brokenReport([
        target({
          url: "https://example.com/gone?a=1&b=<2>|x",
          sources: [{ url: "https://example.com/p?q=<1>&r|2", anchor: 'a<b>&"c"', area: "content" }],
        }),
      ]),
    }),
    null,
  );
  const part = section(text, H.broken);
  assert.equal(part[1], "1. `404` <https://example.com/gone?a=1&amp;b=&lt;2&gt;%7Cx>");
  assert.ok(part[2].startsWith("    ต้องแก้ที่: <https://example.com/p?q=&lt;1&gt;&amp;r%7C2|"));
  assert.ok(part[2].includes('ข้อความลิงก์ "a&lt;b&gt;&amp;"c""'));
  assertWholeLines(text);
});
