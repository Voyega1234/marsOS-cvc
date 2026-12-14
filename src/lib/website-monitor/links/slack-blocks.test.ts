import test from "node:test";
import assert from "node:assert/strict";
import type { SlackBlock } from "../slack";
import { MAX_HEALTH_HISTORY } from "./audit-model";
import type { AuditMessageHealth, AuditMessageInput, AuditMessageRule, AuditWeekReport } from "./audit-model";
import { AUDIT_RULES, AUDIT_RULE_BY_ID } from "./audit-types";
import { auditCauseOf } from "./audit-cause";
import { MAX_URLS_PER_RULE } from "./audit-message";
import { healthHistoryPoints, isHealthy } from "./audit-report";
import { brokenAdvice, brokenCause } from "./labels";
import { auditBlockTiers, brokenLinksBlockTiers } from "./slack-blocks";
import type { BrokenLinksReport, MessageTarget } from "./message";

const monitor = { id: "m1", name: "Shop <A&B>", url: "https://example.com" };
const SINCE = new Date("2026-12-06T18:30:00Z");

const CAPTION = {
  fresh: "ปัญหาใหม่",
  open: "ปัญหาเดิม",
  fixed: "ปัญหาที่ได้รับการแก้ไขแล้ว",
  matrix: "ปัญหาทั้งหมด แยกตามประเภทปัญหา",
  broken: "Broken Links (ต้องแก้ที่หน้าไหน)",
  watch: "ข้อควรระวัง",
};
const HEADINGS = ["*1. ปัญหาทั้งหมด*", "*2. ปัญหาใหม่*", "*3. ปัญหาเดิม*", "*4. ปัญหาที่ได้รับการแก้ไขแล้ว*"];
const APP = "https://mars.example.com";
const REPORT = `${APP}/website-monitor/links/m1`;
const tab = (name: string) => `<${REPORT}?issues=${name}|เปิดดูใน Mars>`;
const SINCE_LINE = "ปัญหาใหม่ / ปัญหาเดิม / แก้แล้ว = เทียบกับการสแกนวันที่ 2026-12-07";
const MATRIX_HEADER = ["ปัญหา", "ระดับ", "ทั้งหมด", "ใหม่", "เดิม", "แก้แล้ว", "สาเหตุ", "แนะนำให้ทำ"];
const BROKEN_HEADER = ["Broken Link", "สถานะ", "อยู่ในหน้า", "ใหม่", "สาเหตุ", "แนะนำให้ทำ"];
const WATCH_HEADER = ["ข้อควรระวัง", "ระดับ", "จำนวน URL", "ใหม่", "สาเหตุ", "แนะนำให้ทำ", "URL ที่พบ"];
const VERDICT_HEALTHY = ":white_check_mark: *เว็บปกติ ไม่มีปัญหาที่ต้องแก้*";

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

function report(targets: MessageTarget[], over: Partial<BrokenLinksReport> = {}): BrokenLinksReport {
  return { monitor, targets, pagesAffected: 2, newCount: 1, fixedCount: 0, pagesScanned: 100, ...over };
}

/** open 7 (3 errors, 4 notices), fixed 2 (warnings), fresh 6 (1 error, 5 warnings). */
function week(over: Partial<AuditWeekReport> = {}): AuditWeekReport {
  return {
    since: SINCE,
    open: [rule({ count: 3 }), rule({ rule: "redirect_3xx", level: "notice", count: 4, urls: ["https://example.com/r"] })],
    fixed: [rule({ rule: "h1_missing", level: "warning", count: 2, urls: ["https://example.com/h"] })],
    fresh: [rule({ rule: "description_missing", level: "warning", count: 5 }), rule({ count: 1, urls: ["https://example.com/new"] })],
    gone: 0,
    ...over,
  };
}

const emptyWeek = (since: Date | null = SINCE): AuditWeekReport => ({ since, open: [], fixed: [], fresh: [], gone: 0 });

/**
 * Nothing to fix. To watch: description_missing 7 (2 new + 5 already there, warning) and redirect_3xx 4 (notice);
 * 2 new, 2 fixed.
 */
function healthyWeek(over: Partial<AuditWeekReport> = {}): AuditWeekReport {
  return {
    since: SINCE,
    open: [
      rule({ rule: "redirect_3xx", level: "notice", count: 4, urls: ["https://example.com/r"] }),
      rule({ rule: "description_missing", level: "warning", count: 5, urls: ["https://example.com/a"] }),
    ],
    fixed: [rule({ rule: "h1_missing", level: "warning", count: 2, urls: ["https://example.com/h"] })],
    fresh: [rule({ rule: "description_missing", level: "warning", count: 2, urls: ["https://example.com/new1", "https://example.com/new2"] })],
    gone: 0,
    ...over,
  };
}

const round = (iso: string, score: number) => ({ at: new Date(iso), score });

function health(over: Partial<AuditMessageHealth> = {}): AuditMessageHealth {
  return { pages: 480, pagesAdded: 12, pagesRemoved: 3, maxDepth: 6, avgTtfbMs: 1234, history: [], ...over };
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
    broken: report([target({ isNew: true })]),
    truncated: false,
    ...over,
  };
}

/** A site with nothing to fix: no error, no broken link, warnings and notices only. */
function healthyInput(over: Partial<AuditMessageInput> = {}): AuditMessageInput {
  return input({ errors: 0, previousErrors: 0, warnings: 9, notices: 4, broken: null, week: healthyWeek(), ...over });
}

const long = (i: number) => `https://example.com/${"x".repeat(120)}-${i}`;
/** A URL of exactly 390 characters, different for every k. */
const u390 = (k: number) => (`https://example.com/${String(k).padStart(5, "0")}` + "y".repeat(400)).slice(0, 390);

function find(blocks: SlackBlock[], type: string): SlackBlock[] {
  return blocks.filter((b) => b.type === type);
}

function tables(blocks: SlackBlock[], type: "data_table" | "table"): SlackBlock[][][] {
  return find(blocks, type).map((b) => b.rows as SlackBlock[][]);
}

function tableByCaption(blocks: SlackBlock[], caption: string): SlackBlock[][] | null {
  const b = find(blocks, "data_table").find((x) => x.caption === caption);
  return b ? (b.rows as SlackBlock[][]) : null;
}

function cellChars(c: SlackBlock): number {
  if (c.type === "rich_text") {
    let n = 0;
    for (const sec of c.elements as { elements: { text: string; url?: string }[] }[]) {
      for (const e of sec.elements) n += e.text.length + (e.url ? e.url.length : 0);
    }
    return n;
  }
  return String(c.text).length;
}

function tableChars(rows: SlackBlock[][]): number {
  let n = 0;
  for (const r of rows) for (const c of r) n += cellChars(c);
  return n;
}

function checkTable(rows: SlackBlock[][], legacy: boolean): void {
  assert.ok(rows.length >= 2 && rows.length <= (legacy ? 101 : 201), `rows ${rows.length}`);
  const width = rows[0].length;
  assert.ok(width >= 1 && width <= 20);
  for (const c of rows[0]) assert.equal(c.type, "raw_text");
  for (const r of rows) {
    assert.equal(r.length, width);
    for (const c of r) {
      if (c.type === "rich_text") {
        for (const sec of c.elements as { elements: { text: string }[] }[]) {
          for (const e of sec.elements) assert.ok(e.text.length > 0);
        }
        assert.ok(r !== rows[0]);
      } else {
        assert.ok(String(c.text).length > 0, "empty cell");
        assert.ok(String(c.text).length <= 300);
        if (legacy) assert.equal(c.type, "raw_text");
        else assert.ok(c.type === "raw_text" || c.type === "raw_number");
      }
    }
  }
}

function checkDataTableBlocks(blocks: SlackBlock[]): void {
  for (const b of find(blocks, "data_table")) {
    assert.equal(typeof b.caption, "string");
    assert.ok(String(b.caption).length > 0);
    assert.equal(typeof b.page_size, "number");
    checkTable(b.rows as SlackBlock[][], false);
  }
}

/** The text of every section that has a text, joined. */
function mrkdwn(blocks: SlackBlock[]): string {
  return blocks
    .filter((b) => b.type === "section" && b.text)
    .map((b) => (b.text as { text: string }).text)
    .join("\n");
}

function sectionTexts(blocks: SlackBlock[]): string[] {
  return blocks.filter((b) => b.type === "section" && b.text).map((b) => (b.text as { text: string }).text);
}

function fieldsOf(blocks: SlackBlock[]): string[] {
  const s = blocks.find((b) => b.type === "section" && b.fields);
  return ((s?.fields as { text: string }[] | undefined) ?? []).map((f) => f.text);
}

/** The fields of every fields section, one list per section. */
function fieldSections(blocks: SlackBlock[]): string[][] {
  return blocks.filter((b) => b.type === "section" && b.fields).map((b) => (b.fields as { text: string }[]).map((f) => f.text));
}

type Layout = {
  label: string;
  is_label_visible: boolean;
  rows: { items: { block: { type: string; title: { text: string }; subtitle: { text: string } } }[] }[];
  fallback: SlackBlock[];
};
const layoutOf = (blocks: SlackBlock[]) => find(blocks, "layout")[0] as unknown as Layout;
/** [label, value] of every card, row by row. */
const cardsOf = (l: Layout) => l.rows.map((r) => r.items.map((i) => [i.block.subtitle.text, i.block.title.text]));

/** The verdict: the section right under the header. */
function verdictOf(blocks: SlackBlock[]): string {
  assert.equal(blocks[0].type, "header");
  assert.equal(blocks[1].type, "section");
  return (blocks[1].text as { text: string }).text;
}

function contextTexts(blocks: SlackBlock[]): string[] {
  const last = blocks[blocks.length - 1];
  assert.equal(last.type, "context");
  return (last.elements as { text: string }[]).map((e) => e.text);
}

function assertHeadingsInOrder(text: string): void {
  let from = -1;
  for (const h of HEADINGS) {
    const at = text.indexOf(h);
    assert.ok(at > from, `heading missing or out of order: ${h}`);
    from = at;
  }
}

function assertNoNumberedHeading(text: string): void {
  for (const h of HEADINGS) assert.ok(!text.includes(h), `numbered heading in the short update: ${h}`);
  assert.ok(!/\*\d\. /.test(text), text);
}

type Chart = {
  type: string;
  series?: { name: string; data: { label: string; value: number }[] }[];
  axis_config?: { categories: string[]; y_label?: string };
  segments?: { label: string; value: number }[];
};
function charts(blocks: SlackBlock[]): { title: string; chart: Chart }[] {
  return find(blocks, "data_visualization") as unknown as { title: string; chart: Chart }[];
}

const elementsOf = (cell: SlackBlock) => (cell.elements as { elements: { type: string; url?: string; text: string }[] }[])[0].elements;
const all = (tiers: SlackBlock[][]) => JSON.stringify(tiers);

// ---------- site audit: structure ----------

test("both builders return three tiers when no cell has more than 3 URLs; no tier has more than 50 blocks", () => {
  for (const tiers of [
    auditBlockTiers(input(), APP),
    auditBlockTiers(healthyInput(), APP),
    brokenLinksBlockTiers(report([target()]), APP),
  ]) {
    assert.equal(tiers.length, 3);
    for (const t of tiers) assert.ok(t.length <= 50);
  }
});

test("audit tier 1: header, verdict, SEO Health cards with fallback, bar and pie chart, tables, context", () => {
  const [t1] = auditBlockTiers(input(), APP);
  assert.deepEqual(
    t1.map((b) => b.type),
    [
      "header", "section", "layout",
      "divider", "section", "data_visualization", "data_visualization", "data_table", "data_table",
      "divider", "section", "data_table",
      "divider", "section", "data_table",
      "divider", "section", "data_table",
      "context",
    ],
  );
  assert.equal((t1[0].text as { text: string }).text, "SITE AUDIT · Shop <A&B>");
  const layout = layoutOf(t1);
  assert.equal(t1[2], layout as unknown as SlackBlock);
  assert.deepEqual(layout.rows.map((r) => r.items.length), [2, 3, 3]);
  assert.equal(layout.label, "SEO Health");
  assert.equal(layout.is_label_visible, true);
  assert.equal(layout.fallback.length, 1);
  assert.equal(layout.fallback[0].type, "section");
  const first = layout.rows[0].items[0].block;
  assert.equal(first.type, "card");
  assert.equal(first.title.text, "87 / 100 · Good (ขึ้น 2)");
  assert.equal(first.subtitle.text, "Health score");
  const parts = layout.rows[2].items.map((i) => i.block.subtitle.text);
  assert.deepEqual(parts, ["ปัญหาใหม่", "แก้แล้ว", "Broken Links"]);
  const values = layout.rows[2].items.map((i) => i.block.title.text);
  assert.deepEqual(values, ["6", "2", "1"]);
});

test("tier 1 has at most two charts, one bar and one pie; tiers 2 and 3 have no layout and no chart", () => {
  const tiers = auditBlockTiers(input(), null);
  const c = charts(tiers[0]);
  assert.equal(c.length, 2);
  assert.deepEqual(c.map((x) => x.chart.type).sort(), ["bar", "pie"]);
  for (const t of [tiers[1], tiers[2]]) {
    const json = JSON.stringify(t);
    for (const bad of ["layout", "data_visualization", "card"]) assert.ok(!json.includes(`"type":"${bad}"`), bad);
  }
});

test("the first block of every tier is a header", () => {
  for (const t of [...auditBlockTiers(input(), null), ...auditBlockTiers(healthyInput(), null)]) assert.equal(t[0].type, "header");
});

test("no tier of the site audit tags anyone", () => {
  for (const tiers of [
    auditBlockTiers(input(), APP),
    auditBlockTiers(input({ week: emptyWeek(null), broken: null }), null),
    auditBlockTiers(input({ health: health({ history: [round("2026-12-01T03:00:00Z", 80), round("2026-12-08T03:00:00Z", 87)] }) }), APP),
    auditBlockTiers(healthyInput(), APP),
    auditBlockTiers(healthyInput({ week: emptyWeek(null), warnings: 0, notices: 0 }), null),
  ]) {
    const json = all(tiers);
    assert.ok(!json.includes("<@"));
    assert.ok(!json.includes("<!"));
  }
});

test("every tier has the four numbered headings in order", () => {
  for (const o of [{}, { week: emptyWeek(), broken: null }, { week: emptyWeek(null), broken: null }]) {
    assert.equal(isHealthy(input(o)), false);
    for (const t of auditBlockTiers(input(o), null)) assertHeadingsInOrder(mrkdwn(t));
    for (const t of auditBlockTiers(input(o), APP)) assertHeadingsInOrder(mrkdwn(t));
  }
});

test("headings: 1 all problems, 2 new, 3 already there, 4 fixed, each with the link to its tab of the report", () => {
  for (const t of auditBlockTiers(input(), `${APP}/`)) {
    const text = mrkdwn(t);
    assertHeadingsInOrder(text);
    assert.ok(text.includes(`*1. ปัญหาทั้งหมด* · 60 รายการ · ${tab("all")}\nErrors 12 (20%) · Warnings 40 (67%) · Notices 8 (13%)`), text);
    assert.ok(text.includes(`*2. ปัญหาใหม่* · 6 รายการ · ${tab("new")}\nErrors 1 · Warnings 5 · Notices 0`), text);
    assert.ok(text.includes(`*3. ปัญหาเดิม* · 7 รายการ · ${tab("existing")}\nErrors 3 · Warnings 0 · Notices 4`), text);
    assert.ok(text.includes(`*4. ปัญหาที่ได้รับการแก้ไขแล้ว* · 2 รายการ · ${tab("fixed")}\nErrors 0 · Warnings 2 · Notices 0`), text);
    // One link per heading, each tab once.
    for (const name of ["all", "new", "existing", "fixed"]) assert.equal(text.split(`?issues=${name}|`).length - 1, 1, name);
  }
});

test("headings: part 1 with no open problem keeps its tab link; an empty part has no link", () => {
  const tiers = auditBlockTiers(input({ errors: 0, warnings: 0, notices: 0, week: week({ fixed: [] }) }), APP);
  for (const t of tiers) {
    const text = mrkdwn(t);
    assert.ok(text.includes(`*1. ปัญหาทั้งหมด* · ${tab("all")}\nไม่พบปัญหาที่เปิดอยู่ตอนนี้`), text);
    assert.ok(text.includes("*4. ปัญหาที่ได้รับการแก้ไขแล้ว*\nยังไม่มีปัญหาที่ถูกแก้"), text);
    assert.ok(!text.includes("?issues=fixed"));
  }
});

test("headings: no tab link without an app URL, in either variant", () => {
  for (const tiers of [auditBlockTiers(input(), null), auditBlockTiers(healthyInput(), null), auditBlockTiers(input(), ""), auditBlockTiers(healthyInput(), "")]) {
    const json = all(tiers);
    assert.ok(!json.includes("?issues="));
    assert.ok(!json.includes("เปิดดูใน Mars"));
    assert.ok(!json.includes("เปิดรายงานใน Mars"));
  }
  const text = mrkdwn(auditBlockTiers(input(), null)[0]);
  assert.ok(text.includes("*1. ปัญหาทั้งหมด* · 60 รายการ\nErrors 12 (20%) · Warnings 40 (67%) · Notices 8 (13%)"), text);
});

// ---------- verdict ----------

test("verdict: the block under the header of every tier says how many problems must be fixed and how many broken links", () => {
  const LINES = ":red_circle: *มีปัญหาที่ต้องแก้ 12 รายการ · Broken Links 1 ลิงก์*\nข้อควรระวัง: Warnings 40 · Notices 8";
  for (const t of auditBlockTiers(input(), null)) assert.equal(verdictOf(t), LINES);
  for (const t of auditBlockTiers(input(), "mars.example.com/")) assert.equal(verdictOf(t), `${LINES}\n<${REPORT}|เปิดรายงานใน Mars>`);
});

test("verdict: problems only, broken links only, and the Error rules open now when the error count is lower", () => {
  const first = (o: Partial<AuditMessageInput>) => verdictOf(auditBlockTiers(input(o), null)[0]).split("\n")[0];
  assert.equal(first({ broken: null }), ":red_circle: *มีปัญหาที่ต้องแก้ 12 รายการ*");
  assert.equal(first({ errors: 0, week: emptyWeek() }), ":red_circle: *Broken Links 1 ลิงก์*");
  // 1 new + 3 already there of the Error level.
  assert.equal(first({ errors: 0 }), ":red_circle: *มีปัญหาที่ต้องแก้ 4 รายการ · Broken Links 1 ลิงก์*");
  assert.equal(first({ errors: 1500, broken: report([target(), target({ url: "https://example.com/gone-2" })]) }), ":red_circle: *มีปัญหาที่ต้องแก้ 1,500 รายการ · Broken Links 2 ลิงก์*");
});

test("verdict of a site with nothing to fix: the check mark and what there is to watch, in every tier", () => {
  const WATCH = `${VERDICT_HEALTHY}\nมีข้อควรระวัง 11 รายการ (Warnings 7 · Notices 4) ยังไม่ต้องแก้ทันที รายการอยู่ด้านล่าง`;
  for (const t of auditBlockTiers(healthyInput(), null)) assert.equal(verdictOf(t), WATCH);
  for (const t of auditBlockTiers(healthyInput(), APP)) assert.equal(verdictOf(t), `${WATCH}\n<${REPORT}|เปิดรายงานใน Mars>`);
  const none = healthyInput({ week: emptyWeek(), warnings: 0, notices: 0 });
  for (const t of auditBlockTiers(none, null)) assert.equal(verdictOf(t), `${VERDICT_HEALTHY}\nไม่มีข้อควรระวัง`);
  for (const t of auditBlockTiers(none, APP)) assert.equal(verdictOf(t), `${VERDICT_HEALTHY}\nไม่มีข้อควรระวัง\n<${REPORT}|เปิดรายงานใน Mars>`);
  for (const tiers of [auditBlockTiers(healthyInput(), APP), auditBlockTiers(none, APP)]) assert.ok(!all(tiers).includes(":red_circle:"));
});

// ---------- SEO Health ----------

test("SEO Health: the label is shown; without health figures the cards are score, URLs, the levels and the changes", () => {
  for (const o of [{}, { health: null }, { health: health({ pages: null, pagesAdded: null, pagesRemoved: null, maxDepth: null, avgTtfbMs: null }) }]) {
    const layout = layoutOf(auditBlockTiers(input(o), null)[0]);
    assert.equal(layout.label, "SEO Health");
    assert.equal(layout.is_label_visible, true);
    assert.deepEqual(cardsOf(layout), [
      [["Health score", "87 / 100 · Good (ขึ้น 2)"], ["URL ทั้งหมด", "512"]],
      [["Critical", "12 (เพิ่ม 3)"], ["Warnings", "40"], ["Notices", "8"]],
      [["ปัญหาใหม่", "6"], ["แก้แล้ว", "2"], ["Broken Links", "1"]],
    ]);
  }
});

test("SEO Health: pages scanned, pages added and removed, depth and response time only when health carries them", () => {
  const full = layoutOf(auditBlockTiers(input({ health: health() }), null)[0]);
  assert.deepEqual(cardsOf(full), [
    [["Health score", "87 / 100 · Good (ขึ้น 2)"], ["หน้าที่สแกน", "480"], ["URL ทั้งหมด", "512"]],
    [["Critical", "12 (เพิ่ม 3)"], ["Warnings", "40"], ["Notices", "8"]],
    [["ปัญหาใหม่", "6"], ["แก้แล้ว", "2"], ["Broken Links", "1"]],
    [["หน้าเพิ่ม", "12"], ["หน้าที่หายไป", "3"], ["ความลึกสูงสุด", "6 คลิก"]],
    [["เวลาตอบเฉลี่ย", "1,234 ms"]],
  ]);
  const some = layoutOf(auditBlockTiers(input({ health: health({ pages: null, pagesAdded: null, pagesRemoved: 0, avgTtfbMs: null }) }), null)[0]);
  assert.deepEqual(cardsOf(some).slice(3), [[["หน้าที่หายไป", "0"], ["ความลึกสูงสุด", "6 คลิก"]]]);
  assert.deepEqual(cardsOf(some)[0].map((c) => c[0]), ["Health score", "URL ทั้งหมด"]);
  const json = all(auditBlockTiers(input({ health: health({ pages: null, pagesAdded: null, pagesRemoved: null, maxDepth: null, avgTtfbMs: null }) }), null));
  for (const label of ["หน้าที่สแกน", "หน้าเพิ่ม", "หน้าที่หายไป", "ความลึกสูงสุด", "เวลาตอบเฉลี่ย"]) assert.ok(!json.includes(label), label);
});

test("SEO Health: never more than 5 rows of 3 cards; the fallback is the fields sections, each with at most 10 fields", () => {
  for (const make of [input, healthyInput]) {
    for (const h of [undefined, null, health(), health({ pages: null }), health({ maxDepth: null, avgTtfbMs: null })]) {
      const tiers = auditBlockTiers(make({ health: h }), APP);
      const layout = layoutOf(tiers[0]);
      assert.equal(find(tiers[0], "layout").length, 1);
      assert.equal(layout.label, "SEO Health");
      assert.equal(layout.is_label_visible, true);
      assert.ok(layout.label.length <= 150);
      assert.ok(layout.rows.length >= 1 && layout.rows.length <= 5, `rows ${layout.rows.length}`);
      for (const r of layout.rows) {
        assert.ok(r.items.length >= 1 && r.items.length <= 3, `items ${r.items.length}`);
        for (const it of r.items) {
          assert.equal(it.block.type, "card");
          assert.ok(it.block.title.text.length > 0 && it.block.title.text.length <= 150);
          assert.ok(it.block.subtitle.text.length > 0 && it.block.subtitle.text.length <= 150);
        }
      }
      // Every card is a field of the fallback, in the same order.
      const cards = cardsOf(layout).flat().map(([label, value]) => `*${label}*\n${value}`);
      assert.ok(layout.fallback.length >= 1);
      for (const b of layout.fallback) assert.equal(b.type, "section");
      for (const fields of fieldSections(layout.fallback)) assert.ok(fields.length >= 1 && fields.length <= 10, `fields ${fields.length}`);
      assert.deepEqual(fieldSections(layout.fallback).flat(), cards);
      // The tiers without cards show the same figures as fields.
      for (const t of tiers.slice(1)) {
        assert.deepEqual(fieldSections(t), fieldSections(layout.fallback));
        assert.deepEqual(find(t, "layout"), []);
      }
    }
  }
  // All 13 figures: two sections, 10 and 3.
  const full = auditBlockTiers(input({ health: health() }), null);
  assert.deepEqual(fieldSections(layoutOf(full[0]).fallback).map((f) => f.length), [10, 3]);
  assert.deepEqual(fieldSections(full[1]).map((f) => f.length), [10, 3]);
  assert.deepEqual(fieldSections(full[1])[1], ["*หน้าที่หายไป*\n3", "*ความลึกสูงสุด*\n6 คลิก", "*เวลาตอบเฉลี่ย*\n1,234 ms"]);
});

// ---------- charts ----------

test("bar chart: title, categories, unique short series names, one point per category in category order", () => {
  const bar = charts(auditBlockTiers(input(), null)[0]).find((c) => c.chart.type === "bar")!;
  assert.equal(bar.title, "ปัญหาแยกตามสถานะ");
  assert.ok(bar.title.length <= 50);
  assert.deepEqual(bar.chart.axis_config?.categories, ["ใหม่", "เดิม", "แก้แล้ว"]);
  const series = bar.chart.series!;
  assert.deepEqual(series.map((s) => s.name), ["Errors", "Warnings", "Notices"]);
  assert.equal(new Set(series.map((s) => s.name)).size, series.length);
  for (const s of series) {
    assert.ok(s.name.length <= 20);
    assert.equal(s.data.length, 3);
    assert.deepEqual(s.data.map((d) => d.label), bar.chart.axis_config!.categories);
  }
  // new, already there, fixed
  assert.deepEqual(series[0].data.map((d) => d.value), [1, 3, 0]);
  assert.deepEqual(series[1].data.map((d) => d.value), [5, 0, 2]);
  assert.deepEqual(series[2].data.map((d) => d.value), [0, 4, 0]);
});

test("bar chart: a level that is zero in all three parts has no series; no bar chart when all parts are empty", () => {
  const onlyErrors = auditBlockTiers(input({ week: week({ open: [rule()], fixed: [], fresh: [] }) }), null)[0];
  const bar = charts(onlyErrors).find((c) => c.chart.type === "bar")!;
  assert.deepEqual(bar.chart.series!.map((s) => s.name), ["Errors"]);
  const none = auditBlockTiers(input({ week: emptyWeek(), broken: null }), null)[0];
  assert.ok(!charts(none).some((c) => c.chart.type === "bar"));
  for (const t of auditBlockTiers(input({ week: emptyWeek(), broken: null }), null)) assert.ok(find(t, "data_visualization").every((b) => (b.chart as Chart).type === "pie"));
});

test("pie chart needs at least two non-zero levels, has a segment for every value above zero, labels of at most 20 characters", () => {
  const pies = (o: Partial<AuditMessageInput>) => charts(auditBlockTiers(input(o), null)[0]).filter((c) => c.chart.type === "pie");
  assert.equal(pies({ errors: 5, warnings: 0, notices: 0 }).length, 0);
  assert.equal(pies({ errors: 0, warnings: 0, notices: 0 }).length, 0);
  const some = pies({ errors: 0, warnings: 3, notices: 2 });
  assert.equal(some.length, 1);
  assert.deepEqual(some[0].chart.segments!.map((s) => s.label), ["Warnings", "Notices"]);
  const full = pies({})[0];
  assert.equal(full.title, "สัดส่วนปัญหาที่เปิดอยู่");
  assert.deepEqual(full.chart.segments, [
    { label: "Errors", value: 12 },
    { label: "Warnings", value: 40 },
    { label: "Notices", value: 8 },
  ]);
  assert.ok(full.title.length <= 50);
  for (const s of full.chart.segments!) {
    assert.ok(s.label.length <= 20);
    assert.ok(s.value > 0);
  }
});

test("Health score chart: with two rounds or more it is the chart under the cards, one bar per round, and the pie is left out", () => {
  const history = [round("2026-11-24T03:00:00Z", 70), round("2026-12-01T03:00:00Z", 78), round("2026-12-08T03:00:00Z", 87)];
  const points = [
    { label: "11-24", value: 70 },
    { label: "12-01", value: 78 },
    { label: "12-08", value: 87 },
  ];
  assert.deepEqual(healthHistoryPoints(history), points);
  const tiers = auditBlockTiers(input({ health: health({ history }) }), APP);
  const t1 = tiers[0];
  assert.deepEqual(t1.slice(0, 7).map((b) => b.type), ["header", "section", "layout", "data_visualization", "divider", "section", "data_visualization"]);
  const c = charts(t1);
  assert.equal(c.length, 2);
  assert.deepEqual(c.map((x) => x.chart.type), ["bar", "bar"]);
  assert.deepEqual(c.map((x) => x.title), ["Health score แต่ละรอบสแกน", "ปัญหาแยกตามสถานะ"]);
  assert.ok(!c.some((x) => x.chart.type === "pie"));
  const chart = c[0].chart;
  assert.ok(c[0].title.length <= 50);
  assert.deepEqual(chart.series, [{ name: "Health score", data: points }]);
  assert.deepEqual(chart.axis_config, { categories: ["11-24", "12-01", "12-08"], y_label: "Health score" });
  // The other tiers have no chart.
  for (const t of tiers.slice(1)) assert.deepEqual(find(t, "data_visualization"), []);
});

test("Health score chart: one point per category, labels unique and at most 20 characters, at most MAX_HEALTH_HISTORY rounds", () => {
  // Twelve rounds, several on the same day.
  const history = Array.from({ length: 12 }, (_, i) => round(`2026-12-${String(1 + Math.floor(i / 3)).padStart(2, "0")}T0${i % 3}:30:00Z`, 60 + i));
  const expected = healthHistoryPoints(history);
  assert.equal(expected.length, MAX_HEALTH_HISTORY);
  for (const make of [input, healthyInput]) {
    const c = charts(auditBlockTiers(make({ health: health({ history }) }), null)[0]);
    assert.ok(c.length <= 2);
    const chart = c[0].chart;
    assert.equal(c[0].title, "Health score แต่ละรอบสแกน");
    assert.equal(chart.type, "bar");
    assert.equal(chart.series!.length, 1);
    const data = chart.series![0].data;
    assert.deepEqual(data, expected);
    assert.ok(data.length <= MAX_HEALTH_HISTORY);
    assert.deepEqual(data.map((d) => d.label), chart.axis_config!.categories);
    assert.equal(new Set(chart.axis_config!.categories).size, data.length);
    for (const d of data) assert.ok(d.label.length > 0 && d.label.length <= 20, d.label);
    assert.ok(chart.series![0].name.length <= 20);
    // The latest rounds are the ones kept.
    assert.equal(data[data.length - 1].value, 71);
  }
});

test("Health score chart: fewer than two rounds or no health gives the bar and the pie as before", () => {
  for (const h of [undefined, null, health(), health({ history: [round("2026-12-08T03:00:00Z", 87)] })]) {
    const c = charts(auditBlockTiers(input({ health: h }), null)[0]);
    assert.deepEqual(c.map((x) => x.chart.type), ["bar", "pie"]);
    assert.deepEqual(c.map((x) => x.title), ["ปัญหาแยกตามสถานะ", "สัดส่วนปัญหาที่เปิดอยู่"]);
  }
});

test("charts: never more than two in a message; the Health score chart alone when no part has a problem", () => {
  const history = [round("2026-12-01T03:00:00Z", 78), round("2026-12-08T03:00:00Z", 87)];
  const cases: AuditMessageInput[] = [
    input(),
    input({ health: health({ history }) }),
    input({ health: health({ history }), week: emptyWeek(), broken: null }),
    healthyInput(),
    healthyInput({ health: health({ history }) }),
    worstCase(),
    { ...worstCase(), health: health({ history }) },
  ];
  for (const c of cases) {
    const tiers = auditBlockTiers(c, APP);
    assert.ok(charts(tiers[0]).length <= 2, String(charts(tiers[0]).length));
    for (const x of charts(tiers[0])) assert.ok(x.title.length <= 50);
    for (const t of tiers.slice(1)) assert.deepEqual(find(t, "data_visualization"), []);
  }
  const alone = charts(auditBlockTiers(input({ health: health({ history }), week: emptyWeek(), broken: null }), null)[0]);
  assert.deepEqual(alone.map((x) => x.title), ["Health score แต่ละรอบสแกน"]);
});

// ---------- tables of the parts ----------

test("tiers 1 and 2 have the five data tables with their captions: all problems, Broken Links, new, already there, fixed", () => {
  const tiers = auditBlockTiers(input(), null);
  for (const t of [tiers[0], tiers[1]]) {
    assert.deepEqual(
      find(t, "data_table").map((b) => b.caption),
      [CAPTION.matrix, CAPTION.broken, CAPTION.fresh, CAPTION.open, CAPTION.fixed],
    );
    checkDataTableBlocks(t);
  }
});

test("the Broken Links table comes right after the table of all problems, before the heading of part 2", () => {
  const tiers = auditBlockTiers(input(), APP);
  for (const t of [tiers[0], tiers[1]]) {
    const at = t.findIndex((b) => b.type === "data_table" && b.caption === CAPTION.matrix);
    assert.ok(at > 0);
    assert.equal(t[at + 1].type, "data_table");
    assert.equal(t[at + 1].caption, CAPTION.broken);
    assert.equal(t[at + 2].type, "divider");
    assert.ok((t[at + 3].text as { text: string }).text.startsWith("*2. ปัญหาใหม่*"));
    // The heading of part 1 is above both tables.
    const heading = t.findIndex((b) => b.type === "section" && b.text && (b.text as { text: string }).text.startsWith("*1. ปัญหาทั้งหมด*"));
    assert.ok(heading > 0 && heading < at);
    assert.ok(!t.slice(heading + 1, at).some((b) => b.type === "section"));
  }
});

test("a part with no rule has no table and its heading shows the empty text", () => {
  const tiers = auditBlockTiers(input({ week: week({ fixed: [] }) }), null);
  for (const t of [tiers[0], tiers[1]]) {
    assert.equal(tableByCaption(t, CAPTION.fixed), null);
    assert.ok(tableByCaption(t, CAPTION.open));
    assert.ok(mrkdwn(t).includes("*4. ปัญหาที่ได้รับการแก้ไขแล้ว*\nยังไม่มีปัญหาที่ถูกแก้"));
  }
  const first = auditBlockTiers(input({ week: emptyWeek(null), broken: null }), null);
  for (const t of first) {
    const text = mrkdwn(t);
    assert.ok(text.includes("*2. ปัญหาใหม่*\nไม่พบปัญหาใหม่"));
    assert.ok(text.includes("*3. ปัญหาเดิม*\nสแกนครั้งแรก ยังไม่มีข้อมูลให้เทียบ"));
    assert.ok(text.includes("*4. ปัญหาที่ได้รับการแก้ไขแล้ว*\nสแกนครั้งแรก ยังไม่มีข้อมูลให้เทียบ"));
  }
});

test("a part with rules has the total and the level split in its heading", () => {
  const text = mrkdwn(auditBlockTiers(input(), null)[0]);
  assert.ok(text.includes("*2. ปัญหาใหม่* · 6 รายการ\nErrors 1 · Warnings 5 · Notices 0"));
  assert.ok(text.includes("*3. ปัญหาเดิม* · 7 รายการ\nErrors 3 · Warnings 0 · Notices 4"));
  assert.ok(text.includes("*4. ปัญหาที่ได้รับการแก้ไขแล้ว* · 2 รายการ\nErrors 0 · Warnings 2 · Notices 0"));
});

test("column headers: parts, matrix and broken links", () => {
  const t1 = auditBlockTiers(input(), null)[0];
  const head = (caption: string) => tableByCaption(t1, caption)![0].map((c) => c.text);
  const issues = ["ปัญหา", "ระดับ", "จำนวน URL", "URL ที่พบ"];
  assert.deepEqual(head(CAPTION.open), issues);
  assert.deepEqual(head(CAPTION.fresh), issues);
  assert.deepEqual(head(CAPTION.fixed), ["ปัญหา", "ระดับ", "จำนวน URL", "URL ที่แก้แล้ว"]);
  assert.ok(!all(auditBlockTiers(input(), null)).includes("ตัวอย่าง URL"));
  assert.deepEqual(head(CAPTION.matrix), MATRIX_HEADER);
  assert.deepEqual(head(CAPTION.broken), BROKEN_HEADER);
});

test('the header text "แนะนำให้ทำ" is used and "วิธีแก้" appears nowhere', () => {
  const json = all([...auditBlockTiers(input(), APP), ...brokenLinksBlockTiers(report([target()]), null)]);
  assert.ok(json.includes("แนะนำให้ทำ"));
  assert.ok(!json.includes("วิธีแก้"));
  const healthy = all(auditBlockTiers(healthyInput(), APP));
  assert.ok(healthy.includes("แนะนำให้ทำ"));
  assert.ok(!healthy.includes("วิธีแก้"));
});

test("issues row: title, level, number and the loaded URLs as links with the rest counted; the advice is in the table of all problems", () => {
  const t1 = auditBlockTiers(input({ week: week({ open: [rule({ count: 9 })], fixed: [], fresh: [] }), broken: null }), null)[0];
  const row = tableByCaption(t1, CAPTION.open)![1];
  assert.equal(row.length, 4);
  assert.equal(row[0].text, "ไม่มี title หรือ title ว่าง");
  assert.equal(row[1].text, "Error");
  assert.equal(row[2].type, "raw_number");
  assert.equal(row[2].value, 9);
  assert.equal(row[2].text, "9");
  const els = elementsOf(row[3]);
  assert.deepEqual(els.map((e) => e.type), ["link", "text", "link", "text", "link", "text"]);
  assert.equal(els[0].url, "https://example.com/a");
  assert.equal(els[0].text, "/a");
  assert.equal(els[5].text, " และอีก 6");
  // What to do, and why it happens, are said once per rule: in the row of the rule in part 1.
  const matrix = tableByCaption(t1, CAPTION.matrix)![1];
  assert.equal(matrix[0].text, "ไม่มี title หรือ title ว่าง");
  assert.equal(matrix[7].text, AUDIT_RULE_BY_ID.title_missing.fix);
  assert.equal(matrix[6].text, auditCauseOf("title_missing"));
});

test("part 4 rows have no advice column: title, level, number, the URLs that were fixed", () => {
  const rows = tableByCaption(auditBlockTiers(input(), null)[0], CAPTION.fixed)!;
  assert.equal(rows[1].length, 4);
  assert.equal(rows[1][0].text, "ไม่มี H1");
  assert.equal(rows[1][1].text, "Warning");
  assert.equal(rows[1][2].value, 2);
  assert.equal(rows[1][3].type, "rich_text");
  assert.equal(elementsOf(rows[1][3])[0].url, "https://example.com/h");
});

test("URLs of a row: every loaded URL is listed; MAX_URLS_PER_RULE of the text message is not the limit here", () => {
  assert.equal(MAX_URLS_PER_RULE, 2);
  const urls = ["https://example.com/1", "https://example.com/2", "https://example.com/3", "https://example.com/4"];
  const tiersOf = (count: number) => auditBlockTiers(input({ week: week({ open: [rule({ urls, count })], fixed: [], fresh: [] }), broken: null }), null);
  const all4 = elementsOf(tableByCaption(tiersOf(4)[0], CAPTION.open)![1][3]);
  assert.deepEqual(all4.filter((e) => e.type === "link").map((e) => e.url), urls);
  assert.ok(!all4.some((e) => e.text.includes("และอีก")));
  // The rule has more URLs than were loaded: the rest is counted.
  const more = elementsOf(tableByCaption(tiersOf(10)[0], CAPTION.open)![1][3]);
  assert.equal(more.filter((e) => e.type === "link").length, 4);
  assert.equal(more[more.length - 1].text, " และอีก 6");
});

test("a cell with more than 3 URLs adds a tier with at most 3 URLs in a cell before the legacy tier", () => {
  const urls = Array.from({ length: 100 }, (_, i) => `https://example.com/p/${String(i).padStart(3, "0")}`);
  const tiers = auditBlockTiers(input({ week: week({ open: [rule({ urls, count: 100 })], fixed: [], fresh: [] }), broken: null }), APP);
  assert.equal(tiers.length, 4);
  for (const t of [tiers[0], tiers[1]]) {
    const els = elementsOf(tableByCaption(t, CAPTION.open)![1][3]);
    assert.deepEqual(els.filter((e) => e.type === "link").map((e) => e.url), urls);
    assert.ok(!els.some((e) => e.text.includes("และอีก")));
    assert.ok(!all([t]).includes("บางแถวแสดง URL ไม่ครบ"));
    checkDataTableBlocks(t);
  }
  const safe = elementsOf(tableByCaption(tiers[2], CAPTION.open)![1][3]);
  assert.equal(safe.filter((e) => e.type === "link").length, 3);
  assert.equal(safe[safe.length - 1].text, " และอีก 97");
  assert.ok(contextTexts(tiers[2]).some((x) => x.includes("บางแถวแสดง URL ไม่ครบ")));
  assert.deepEqual(find(tiers[2], "layout"), []);
  assert.deepEqual(find(tiers[2], "data_visualization"), []);
  checkDataTableBlocks(tiers[2]);
  assert.equal(find(tiers[3], "data_table").length, 0);
  assert.equal(find(tiers[3], "table").length, 1);
  for (const t of tiers) {
    assert.ok(t.length <= 50);
    assertHeadingsInOrder(mrkdwn(t));
  }
});

test("a row that cannot list all its URLs: the note says why and links to the CSV files of the report", () => {
  const LEAD = "บางแถวแสดง URL ไม่ครบ เพราะ Slack จำกัดขนาดตารางต่อ 1 ข้อความ";
  const EXPORT = "https://mars.example.com/api/website-monitor/links/m1/audit/export?type=";
  const ISSUES = `<${EXPORT}issues|ไฟล์ทุก URL ที่ยังมีปัญหา (CSV)>`;
  const BROKEN = `<${EXPORT}broken-links|ไฟล์ Broken Links ทุกหน้า (CSV)>`;
  const pages = Array.from({ length: 5 }, (_, i) => ({ url: `https://example.com/p${i}`, anchor: "a", area: "content" }));
  const noteOf = (t: SlackBlock[]) => contextTexts(t).find((x) => x.includes(LEAD));
  const big = week({ open: [rule({ count: 3803 })], fixed: [], fresh: [] });

  const both = auditBlockTiers(input({ week: big, broken: report([target({ inlinkCount: 9, sources: pages })]) }), "https://mars.example.com/");
  assert.equal(noteOf(both[0]), `${LEAD} ดูครบทุก URL: ${ISSUES} · ${BROKEN}`);
  assert.equal(noteOf(both[1]), noteOf(both[0]));
  // The last tier has no data table, so nothing to explain.
  assert.ok(!all([both[both.length - 1]]).includes(LEAD));

  const issuesOnly = auditBlockTiers(input({ week: big, broken: report([target({ inlinkCount: 5, sources: pages })]) }), APP);
  assert.equal(noteOf(issuesOnly[0]), `${LEAD} ดูครบทุก URL: ${ISSUES}`);

  // A new problem is in the same file as one that was already there.
  const freshOnly = auditBlockTiers(input({ week: week({ open: [], fixed: [], fresh: [rule({ count: 50 })] }), broken: null }), APP);
  assert.equal(noteOf(freshOnly[0]), `${LEAD} ดูครบทุก URL: ${ISSUES}`);

  // The fixed problems are in no file: the note points to the report.
  const fixedOnly = auditBlockTiers(input({ week: week({ open: [], fixed: [rule({ count: 50 })], fresh: [] }), broken: null }), APP);
  assert.equal(noteOf(fixedOnly[0]), `${LEAD} ดูทั้งหมดในรายงาน`);

  const noApp = auditBlockTiers(input({ week: big, broken: null }), null);
  assert.equal(noteOf(noApp[0]), `${LEAD} ดูทั้งหมดในรายงาน`);

  const brokenTiers = brokenLinksBlockTiers(report([target({ inlinkCount: 9, sources: pages })]), APP);
  assert.equal(noteOf(brokenTiers[0]), `${LEAD} ดูครบทุก URL: ${BROKEN}`);
});

test("room is shared: every row starts with 3 URLs, then the rows get one more URL in turns", () => {
  const pad = (n: number, w: number) => String(n).padStart(w, "0");
  const rules = (id: string) =>
    Array.from({ length: 10 }, (_, i) =>
      rule({ rule: `${id}_${pad(i, 2)}`, count: 100, urls: Array.from({ length: 100 }, (_, k) => `https://example.com/${id}/${pad(i, 2)}-${pad(k, 3)}`) }),
    );
  const tiers = auditBlockTiers(input({ week: week({ open: rules("open"), fixed: rules("fixd"), fresh: rules("frsh") }), broken: null }), APP);
  assert.equal(tiers.length, 4);
  for (const t of [tiers[0], tiers[1]]) {
    const counts: number[] = [];
    let total = 0;
    for (const rows of tables(t, "data_table")) total += tableChars(rows);
    for (const caption of [CAPTION.fresh, CAPTION.open, CAPTION.fixed]) {
      const rows = tableByCaption(t, caption)!;
      assert.equal(rows.length - 1, 10);
      for (const r of rows.slice(1)) counts.push(elementsOf(r[r.length - 1]).filter((e) => e.type === "link").length);
    }
    // The table of all problems takes its part of the same room: the 20 rules open now.
    assert.equal(tableByCaption(t, CAPTION.matrix)!.length - 1, 20);
    assert.ok(total <= 18500, `data table characters ${total}`);
    assert.ok(total >= 17500, `the room is used: ${total}`);
    assert.ok(Math.min(...counts) >= 5, `fewest links ${Math.min(...counts)}`);
    assert.ok(Math.max(...counts) - Math.min(...counts) <= 1, `links per row ${Math.min(...counts)}..${Math.max(...counts)}`);
    const ctx = contextTexts(t).join("\n");
    assert.ok(!ctx.includes("จาก 10 รายการ"));
    assert.ok(!ctx.includes("จาก 20 รายการ"));
    assert.ok(ctx.includes("บางแถวแสดง URL ไม่ครบ"));
    checkDataTableBlocks(t);
  }
});

test("empty example list and a rule this code does not know give '-' and the rule id", () => {
  const odd = auditBlockTiers(input({ week: week({ open: [rule({ rule: "no_such_rule", urls: [] })], fixed: [], fresh: [] }), broken: null }), null);
  const rows = tableByCaption(odd[0], CAPTION.open)!;
  assert.equal(rows[1][0].text, "no_such_rule");
  assert.equal(rows[1][3].text, "-");
  checkTable(rows, false);
  // No cause and no advice for it in the table of all problems.
  const matrix = tableByCaption(odd[0], CAPTION.matrix)!;
  assert.equal(matrix[1][0].text, "no_such_rule");
  assert.equal(matrix[1][6].text, "-");
  assert.equal(matrix[1][7].text, "-");
  checkTable(matrix, false);
});

test("a URL that is not http(s) becomes plain text, not a link", () => {
  const rows = tableByCaption(auditBlockTiers(input({ week: week({ open: [rule({ urls: ["ftp://example.com/x"], count: 1 })], fixed: [], fresh: [] }), broken: null }), null)[0], CAPTION.open)!;
  assert.deepEqual(elementsOf(rows[1][3]).map((e) => e.type), ["text"]);
});

test("a URL longer than 400 characters is written as text; 400 is still a link", () => {
  const exactly = `https://example.com/${"a".repeat(380)}`;
  assert.equal(exactly.length, 400);
  const tooLong = `${exactly}b`;
  const rows = tableByCaption(
    auditBlockTiers(input({ week: week({ open: [rule({ urls: [exactly], count: 1 }), rule({ rule: "h1_missing", level: "warning", urls: [tooLong], count: 1 })], fixed: [], fresh: [] }), broken: null }), null)[0],
    CAPTION.open,
  )!;
  assert.deepEqual(elementsOf(rows[1][3]).map((e) => e.type), ["link"]);
  assert.deepEqual(elementsOf(rows[2][3]).map((e) => e.type), ["text"]);
  // A broken link cell and its source cell.
  const brokenRows = tableByCaption(
    auditBlockTiers(
      input({ week: emptyWeek(), broken: report([target({ url: `https://example.com/${"b".repeat(500)}`, sources: [{ url: `https://example.com/${"c".repeat(500)}`, anchor: null, area: "content" }] })]) }),
      null,
    )[0],
    CAPTION.broken,
  )!;
  assert.ok(elementsOf(brokenRows[1][0]).every((e) => e.type === "text"));
  assert.ok(elementsOf(brokenRows[1][2]).every((e) => e.type === "text"));
  assert.ok(!JSON.stringify(brokenRows).includes('"type":"link"'));
});

test("links_to_broken stays in the part tables: example cell points to the broken table, or lists the URLs when broken is null", () => {
  const linking = rule({ rule: "links_to_broken", count: 2, urls: ["https://example.com/p1", "https://example.com/p2"] });
  const w = week({ open: [linking], fixed: [], fresh: [linking] });
  const withBroken = auditBlockTiers(input({ week: w }), null)[0];
  for (const caption of [CAPTION.open, CAPTION.fresh]) {
    const rows = tableByCaption(withBroken, caption)!;
    assert.equal(rows[1][0].text, "หน้ามีลิงก์ไปหน้าเสีย");
    assert.equal(rows[1][2].value, 2);
    assert.equal(rows[1][3].type, "raw_text");
    assert.equal(rows[1][3].text, "ดูตาราง Broken Links");
  }
  const matrix = tableByCaption(withBroken, CAPTION.matrix)!;
  assert.equal(matrix[1][0].text, "หน้ามีลิงก์ไปหน้าเสีย");
  assert.deepEqual(matrix[1].slice(2, 6).map((c) => c.value), [4, 2, 2, 0]);
  const without = auditBlockTiers(input({ week: w, broken: null }), null)[0];
  for (const caption of [CAPTION.open, CAPTION.fresh]) {
    const rows = tableByCaption(without, caption)!;
    assert.equal(rows[1][3].type, "rich_text");
    assert.equal(elementsOf(rows[1][3])[0].url, "https://example.com/p1");
  }
  // A fixed links_to_broken lists its URLs: those pages are not in the Broken Links table any more.
  const fixed = tableByCaption(auditBlockTiers(input({ week: week({ open: [], fixed: [linking], fresh: [] }) }), null)[0], CAPTION.fixed)!;
  assert.equal(fixed[1][3].type, "rich_text");
});

test("matrix: only the rules open now, each once, ทั้งหมด = ใหม่ + เดิม", () => {
  const rows = tableByCaption(auditBlockTiers(input(), null)[0], CAPTION.matrix)!;
  const body = rows.slice(1);
  assert.equal(body.length, 3);
  for (const r of body) {
    assert.equal(r.length, 8);
    for (const c of r.slice(2, 6)) assert.equal(c.type, "raw_number");
    assert.equal(r[2].value, (r[3].value as number) + (r[4].value as number));
    assert.ok((r[2].value as number) > 0);
  }
  const by = (title: string) => body.find((r) => r[0].text === title)!.slice(2, 6).map((c) => c.value);
  // all, new, already there, fixed
  assert.deepEqual(by("ไม่มี title หรือ title ว่าง"), [4, 1, 3, 0]);
  assert.deepEqual(by("ไม่มี meta description"), [5, 5, 0, 0]);
  assert.deepEqual(by("URL ที่ redirect (3XX)"), [4, 0, 4, 0]);
  // A rule that is fixed everywhere is not open: it is in part 4 only.
  assert.ok(!body.some((r) => r[0].text === "ไม่มี H1"));
  assert.equal(new Set(body.map((r) => r[0].text)).size, body.length);
  // Errors first.
  assert.equal(body[0][1].text, "Error");
  assert.deepEqual(body.map((r) => r[1].text), ["Error", "Warning", "Notice"]);
});

test("matrix: a rule that is open and also has fixed URLs shows its fixed count", () => {
  const w = week({ open: [rule({ count: 3 })], fresh: [], fixed: [rule({ count: 2, urls: ["https://example.com/f"] })] });
  const rows = tableByCaption(auditBlockTiers(input({ week: w }), null)[0], CAPTION.matrix)!;
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[1].slice(2, 6).map((c) => c.value), [3, 0, 3, 2]);
});

test("matrix: the cause and what to do of every rule, the last two columns", () => {
  const rows = tableByCaption(auditBlockTiers(input(), null)[0], CAPTION.matrix)!;
  assert.deepEqual(rows[0].map((c) => c.text).slice(6), ["สาเหตุ", "แนะนำให้ทำ"]);
  const ids: Record<string, string> = { "ไม่มี title หรือ title ว่าง": "title_missing", "ไม่มี meta description": "description_missing", "URL ที่ redirect (3XX)": "redirect_3xx" };
  for (const r of rows.slice(1)) {
    const id = ids[String(r[0].text)];
    assert.ok(id, String(r[0].text));
    assert.equal(r[0].text, AUDIT_RULE_BY_ID[id].title);
    assert.equal(r[6].type, "raw_text");
    assert.equal(r[7].type, "raw_text");
    assert.equal(r[6].text, auditCauseOf(id) ?? "-");
    assert.equal(r[7].text, AUDIT_RULE_BY_ID[id].fix);
    assert.ok(String(r[6].text).length > 1, `cause of ${id}`);
    assert.ok(String(r[7].text).length > 1, `advice of ${id}`);
  }
});

test("matrix: every rule of AUDIT_RULES open at once stays inside its room, no row is cut", () => {
  const all43 = (count: number, url: string) => AUDIT_RULES.map((r, i) => rule({ rule: r.id, level: r.level, count: count + i, urls: [url] }));
  const w = week({ open: all43(1000, "https://example.com/a"), fresh: all43(100, "https://example.com/new"), fixed: [] });
  const tiers = auditBlockTiers(input({ week: w }), APP);
  assert.ok(AUDIT_RULES.length <= 60, `rules ${AUDIT_RULES.length}`);
  for (const t of tiers.slice(0, -1)) {
    const rows = tableByCaption(t, CAPTION.matrix)!;
    assert.equal(rows.length - 1, AUDIT_RULES.length);
    assert.deepEqual(new Set(rows.slice(1).map((r) => r[0].text)), new Set(AUDIT_RULES.map((r) => r.title)));
    assert.ok(tableChars(rows) <= 9000, `matrix characters ${tableChars(rows)}`);
    for (const r of rows.slice(1)) {
      assert.ok(String(r[6].text).length <= 300);
      assert.ok(String(r[7].text).length <= 300);
    }
    const ctx = contextTexts(t).join("\n");
    assert.ok(!ctx.includes("ปัญหาทั้งหมด: แสดง"), ctx);
    let total = 0;
    for (const x of tables(t, "data_table")) total += tableChars(x);
    assert.ok(total <= 20000, `data table characters ${total}`);
    checkDataTableBlocks(t);
    assert.ok(t.length <= 50);
  }
  // Every rule of the list has what to do; the advice of the row is the one of the rule.
  const rows = tableByCaption(tiers[0], CAPTION.matrix)!;
  for (const r of rows.slice(1)) {
    const def = AUDIT_RULES.find((x) => x.title === r[0].text)!;
    assert.equal(r[7].text, def.fix);
    assert.equal(r[6].text, auditCauseOf(def.id) ?? "-");
  }
});

test("broken table: link, status, pages, new flag, cause, advice; external URLs show the host", () => {
  const rows = tableByCaption(
    auditBlockTiers(input({ week: emptyWeek(), broken: report([target({ isNew: true }), target({ url: "https://other.org/x?y=1", httpStatus: 500 })]) }), null)[0],
    CAPTION.broken,
  )!;
  assert.deepEqual(rows[0].map((c) => c.text), BROKEN_HEADER);
  assert.equal(rows[1][1].text, "404");
  assert.equal(rows[1][3].text, "ใหม่");
  assert.equal(rows[2][3].text, "-");
  assert.equal(elementsOf(rows[1][0])[0].text, "/gone");
  assert.equal(elementsOf(rows[2][0])[0].text, "other.org/x?y=1");
  assert.equal(elementsOf(rows[2][0])[0].url, "https://other.org/x?y=1");
  assert.equal(elementsOf(rows[1][2])[0].text, "/blog/post-1");
  // Why it is broken, then what to do: each follows the status of the link.
  assert.equal(rows[1][4].text, brokenCause(404, null));
  assert.equal(rows[1][5].text, brokenAdvice(404, null));
  assert.equal(rows[2][4].text, brokenCause(500, null));
  assert.equal(rows[2][5].text, brokenAdvice(500, null));
  assert.notEqual(rows[1][4].text, rows[2][4].text);
  for (const r of rows.slice(1)) {
    assert.equal(r.length, 6);
    assert.ok(String(r[4].text).length > 1);
    assert.ok(String(r[5].text).length > 1);
  }
});

test("broken table: every loaded page listed with the rest counted, template wording, no source", () => {
  const many = Array.from({ length: 5 }, (_, i) => ({ url: `https://example.com/p${i}`, anchor: "a", area: "content" }));
  const menu = Array.from({ length: 12 }, (_, i) => ({ url: `https://example.com/m${i}`, anchor: "Old", area: i % 2 ? "menu" : "footer" }));
  const rows = tableByCaption(
    auditBlockTiers(
      input({
        week: emptyWeek(),
        broken: report([
          target({ url: "https://example.com/a", inlinkCount: 7, sources: many }),
          target({ url: "https://example.com/b", inlinkCount: 12, sources: menu }),
          target({ url: "https://example.com/c", inlinkCount: 0, sources: [{ url: "", anchor: null, area: "none" }] }),
        ]),
      }),
      null,
    )[0],
    CAPTION.broken,
  )!;
  const by = (path: string) => rows.slice(1).find((r) => elementsOf(r[0])[0].text === path)!;
  const els = elementsOf(by("/a")[2]);
  assert.deepEqual(els.filter((e) => e.type === "link").map((e) => e.url), many.map((m) => m.url));
  assert.equal(els[els.length - 1].text, " และอีก 2 หน้า");
  assert.equal(by("/b")[2].type, "raw_text");
  assert.equal(by("/b")[2].text, "เมนู/ส่วนท้ายของเว็บ (12 หน้า) แก้ที่ template ครั้งเดียว");
  assert.equal(by("/c")[2].text, "ไม่มีหน้าไหนลิงก์มา (พบจาก sitemap)");
  const few = tableByCaption(
    auditBlockTiers(input({ week: emptyWeek(), broken: report([target({ inlinkCount: 9, sources: menu.slice(0, 9) })]) }), null)[0],
    CAPTION.broken,
  )!;
  assert.equal(few[1][2].type, "rich_text");
});

test("no broken table without broken links; no matrix without rules", () => {
  const t1 = auditBlockTiers(input({ broken: null }), null)[0];
  assert.equal(tableByCaption(t1, CAPTION.broken), null);
  assert.ok(tableByCaption(t1, CAPTION.matrix));
  const t1b = auditBlockTiers(input({ week: emptyWeek(), broken: report([target()]) }), null)[0];
  assert.equal(tableByCaption(t1b, CAPTION.matrix), null);
  assert.ok(tableByCaption(t1b, CAPTION.broken));
  assert.ok(mrkdwn(t1).includes("ไม่พบ Broken Links"));
  assert.ok(!mrkdwn(t1b).includes("ไม่พบ Broken Links"));
  // An empty list of broken links is the same as none.
  const t1c = auditBlockTiers(input({ broken: report([]) }), null)[0];
  assert.equal(tableByCaption(t1c, CAPTION.broken), null);
  assert.ok(mrkdwn(t1c).includes("ไม่พบ Broken Links"));
});

test("part 1 heading: open total with percent per level, or the no-problem text", () => {
  const text = mrkdwn(auditBlockTiers(input({ errors: 50, warnings: 50, notices: 0 }), null)[0]);
  assert.ok(text.includes("*1. ปัญหาทั้งหมด* · 100 รายการ\nErrors 50 (50%) · Warnings 50 (50%) · Notices 0 (0%)"), text);
  const none = mrkdwn(auditBlockTiers(input({ errors: 0, warnings: 0, notices: 0 }), null)[0]);
  assert.ok(none.includes("*1. ปัญหาทั้งหมด*\nไม่พบปัญหาที่เปิดอยู่ตอนนี้"), none);
  const noBroken = mrkdwn(auditBlockTiers(input({ broken: null }), null)[0]);
  assert.ok(noBroken.includes("*1. ปัญหาทั้งหมด* · 60 รายการ\nErrors 12 (20%) · Warnings 40 (67%) · Notices 8 (13%)\nไม่พบ Broken Links"), noBroken);
});

// ---------- tiers 2 and 3 ----------

test("tier 2 has the fields section, the text bars and no card", () => {
  const t2 = auditBlockTiers(input(), APP)[1];
  assert.equal(find(t2, "section").filter((b) => b.fields).length, 1);
  assert.deepEqual(t2.slice(0, 6).map((b) => b.type), ["header", "section", "section", "section", "divider", "section"]);
  // verdict, then the bars: new, already there, fixed.
  const bars = sectionTexts(t2)[1];
  assert.match(bars, /^█+ ใหม่ 6\n█+ เดิม 7\n█+ แก้แล้ว 2$/);
  assert.ok(sectionTexts(t2)[2].startsWith("*1. ปัญหาทั้งหมด*"));
});

test("tier 3: exactly one legacy table (the matrix as raw_text), no data table, broken links as text", () => {
  const t3 = auditBlockTiers(input(), APP)[2];
  const json = JSON.stringify(t3);
  assert.equal(find(t3, "table").length, 1);
  assert.ok(!json.includes('"type":"data_table"'));
  assert.ok(!json.includes('"raw_number"'));
  const [rows] = tables(t3, "table");
  checkTable(rows, true);
  assert.deepEqual(rows[0].map((c) => c.text), MATRIX_HEADER);
  const title = rows.slice(1).find((r) => r[0].text === "ไม่มี title หรือ title ว่าง")!;
  assert.deepEqual(title.slice(2, 6).map((c) => c.text), ["4", "1", "3", "0"]);
  assert.equal(title[6].text, auditCauseOf("title_missing"));
  assert.equal(title[7].text, AUDIT_RULE_BY_ID.title_missing.fix);
  const broken = sectionTexts(t3).find((s) => s.startsWith("*Broken Links (ต้องแก้ที่หน้าไหน)*"))!;
  assert.ok(broken, "broken links text section");
  assert.ok(broken.includes("1. `404` <https://example.com/gone|/gone> · อยู่ในหน้า <https://example.com/blog/post-1|/blog/post-1>"), broken);
  // The Broken Links text is right under the table, above the heading of part 2.
  const at = t3.findIndex((b) => b.type === "table");
  assert.equal((t3[at + 1].text as { text: string }).text, broken);
  assert.ok((t3[at + 2].text as { text: string }).text.startsWith("*2. ปัญหาใหม่*"));
  // Parts 2 to 4 are text lists.
  const texts = sectionTexts(t3);
  assert.ok(texts.includes("• ไม่มี meta description (Warning): 5 URL\n• ไม่มี title หรือ title ว่าง (Error): 1 URL"), texts.join("\n---\n"));
  assert.ok(texts.includes("• ไม่มี H1 (Warning): 2 URL"));
});

test("tier 3 with rules and no broken links: matrix only, no broken links section", () => {
  const t3 = auditBlockTiers(input({ broken: null }), null)[2];
  assert.equal(find(t3, "table").length, 1);
  assert.ok(!sectionTexts(t3).some((s) => s.startsWith("*Broken Links (")));
});

test("tier 3 without any rule but with broken links: the one table is the broken links table", () => {
  const t3 = auditBlockTiers(input({ week: emptyWeek(), broken: report([target()]) }), null)[2];
  const [rows] = tables(t3, "table");
  assert.equal(find(t3, "table").length, 1);
  assert.deepEqual(rows[0].map((c) => c.text), BROKEN_HEADER);
  assert.equal(rows[1][4].text, brokenCause(404, null));
  assert.ok(!sectionTexts(t3).some((s) => s.startsWith("*Broken Links (")));
  checkTable(rows, true);
});

test("without any rule and any broken link no table is sent in any tier", () => {
  for (const t of auditBlockTiers(input({ week: emptyWeek(), broken: null }), null)) {
    assert.equal(find(t, "data_table").length + find(t, "table").length, 0);
  }
  for (const t of auditBlockTiers(healthyInput({ week: emptyWeek(), warnings: 0, notices: 0 }), null)) {
    assert.equal(find(t, "data_table").length + find(t, "table").length, 0);
  }
});

test("tables: header row of raw_text, equal width, no empty cell, in every tier", () => {
  for (const tiers of [auditBlockTiers(input(), null), auditBlockTiers(healthyInput(), null), brokenLinksBlockTiers(report([target()]), null)]) {
    assert.equal(tiers.length, 3);
    for (const t of tables(tiers[0], "data_table")) checkTable(t, false);
    for (const t of tables(tiers[1], "data_table")) checkTable(t, false);
    for (const t of tables(tiers[2], "table")) checkTable(t, true);
    assert.ok(tables(tiers[0], "data_table").length >= 1);
    assert.equal(tables(tiers[2], "table").length, 1);
  }
});

// ---------- fields, context, lengths ----------

test("figures: the fields of tiers 2 and 3, with the changes", () => {
  const fields = (o: Partial<AuditMessageInput>) => fieldsOf(auditBlockTiers(input(o), null)[1]);
  const base = fields({});
  assert.deepEqual(base, [
    "*Health score*\n87 / 100 · Good (ขึ้น 2)",
    "*URL ทั้งหมด*\n512",
    "*Critical*\n12 (เพิ่ม 3)",
    "*Warnings*\n40",
    "*Notices*\n8",
    "*ปัญหาใหม่*\n6",
    "*แก้แล้ว*\n2",
    "*Broken Links*\n1",
  ]);
  assert.ok(base.length <= 10);
  assert.deepEqual(fieldsOf(auditBlockTiers(input(), null)[2]), base);
  assert.equal(fields({ healthScore: 80, previousHealthScore: 85 })[0], "*Health score*\n80 / 100 · Good (ลง 5)");
  assert.equal(fields({ healthScore: 85, previousHealthScore: 85 })[0], "*Health score*\n85 / 100 · Good (เท่าเดิม)");
  assert.equal(fields({ healthScore: 85, previousHealthScore: null })[0], "*Health score*\n85 / 100 · Good");
  assert.equal(fields({ healthScore: 30, previousHealthScore: null })[0], "*Health score*\n30 / 100 · Weak");
  assert.equal(fields({ healthScore: 70, previousHealthScore: null })[0], "*Health score*\n70 / 100 · Fair");
  assert.equal(fields({ healthScore: 91, previousHealthScore: null })[0], "*Health score*\n91 / 100 · Excellent");
  assert.equal(fields({ errors: 5, previousErrors: 9 })[2], "*Critical*\n5 (ลด 4)");
  assert.equal(fields({ errors: 1500, previousErrors: 1500 })[2], "*Critical*\n1,500");
  assert.equal(fields({ broken: null })[7], "*Broken Links*\n0");
  // With the figures of the crawl the pages scanned come second.
  assert.deepEqual(fields({ health: health() }).slice(0, 3), ["*Health score*\n87 / 100 · Good (ขึ้น 2)", "*หน้าที่สแกน*\n480", "*URL ทั้งหมด*\n512"]);
});

test("the layout fallback of tier 1 has the same fields", () => {
  for (const tiers of [auditBlockTiers(input(), null), auditBlockTiers(input({ health: health() }), null), auditBlockTiers(healthyInput(), null)]) {
    assert.deepEqual(fieldSections(layoutOf(tiers[0]).fallback), fieldSections(tiers[1]));
    assert.deepEqual(fieldsOf(layoutOf(tiers[0]).fallback), fieldsOf(tiers[1]));
    assert.ok(fieldsOf(tiers[1]).length > 0);
  }
});

test("context: last block of every tier with the compare date, gone note, truncation, site URL and report link", () => {
  for (const make of [input, healthyInput]) {
    const base = make();
    const tiers = auditBlockTiers(make({ week: { ...base.week, gone: 7 }, truncated: true }), "mars.example.com/");
    for (const t of tiers) {
      assert.equal(t[t.length - 1].type, "context");
      const texts = contextTexts(t);
      assert.ok(texts.length <= 10);
      assert.equal(texts[0], SINCE_LINE);
      assert.ok(texts[1].includes("7") && texts[1].includes("ไม่นับว่าแก้แล้ว"));
      assert.equal(texts[2], "สแกนไม่ครบทุกหน้า (ถึงจำนวนสูงสุดของการสแกน 1 รอบ)");
      assert.equal(texts[texts.length - 2], "https://example.com");
      assert.equal(texts[texts.length - 1], "<https://mars.example.com/website-monitor/links/m1|เปิดรายงานใน Mars>");
    }
  }
});

test("context: no gone note, no truncation note, no report link when there is nothing to say", () => {
  // Every row lists all its URLs: nothing to explain.
  const listed = week({ open: [rule({ count: 3 })], fixed: [rule({ rule: "h1_missing", level: "warning", count: 1, urls: ["https://example.com/h"] })], fresh: [] });
  for (const t of auditBlockTiers(input({ week: listed }), null)) {
    assert.deepEqual(contextTexts(t), [SINCE_LINE, "https://example.com"]);
  }
  for (const t of auditBlockTiers(input({ week: emptyWeek(null) }), null)) {
    assert.equal(contextTexts(t)[0], "สแกนครั้งแรกของเว็บนี้ ทุกปัญหานับเป็นปัญหาใหม่");
  }
  const watchListed = healthyWeek({ open: [rule({ rule: "redirect_3xx", level: "notice", count: 1, urls: ["https://example.com/r"] })], fresh: [], fixed: [] });
  for (const t of auditBlockTiers(healthyInput({ week: watchListed }), null)) {
    assert.deepEqual(contextTexts(t), [SINCE_LINE, "https://example.com"]);
  }
});

test("context: the site URL is escaped", () => {
  for (const make of [input, healthyInput]) {
    const tiers = auditBlockTiers(make({ monitor: { ...monitor, url: "https://example.com/?a=1&b=<2>" } }), null);
    for (const t of tiers) assert.ok(contextTexts(t).includes("https://example.com/?a=1&amp;b=&lt;2&gt;"));
  }
});

test("no report link without appUrl", () => {
  assert.ok(!all(auditBlockTiers(input(), null)).includes("website-monitor"));
  assert.ok(!all(auditBlockTiers(healthyInput(), null)).includes("website-monitor"));
  assert.ok(!all(brokenLinksBlockTiers(report([target()]), null)).includes("website-monitor"));
  assert.ok(all(auditBlockTiers(input(), APP)).includes("https://mars.example.com/website-monitor/links/m1|"));
  assert.ok(all(auditBlockTiers(healthyInput(), APP)).includes("https://mars.example.com/website-monitor/links/m1|"));
});

test("length limits: header, cards, sections, chart titles", () => {
  const name = "N".repeat(400);
  const history = [round("2026-12-01T03:00:00Z", 78), round("2026-12-08T03:00:00Z", 87)];
  for (const tiers of [
    auditBlockTiers(input({ monitor: { ...monitor, name } }), null),
    auditBlockTiers(input({ monitor: { ...monitor, name }, health: health({ history }) }), APP),
    auditBlockTiers(healthyInput({ monitor: { ...monitor, name }, health: health({ history }) }), APP),
    brokenLinksBlockTiers(report([target()], { monitor: { ...monitor, name } }), null),
  ]) {
    for (const t of tiers) {
      const h = t[0] as { text: { text: string; type: string; emoji: boolean } };
      assert.equal(h.text.type, "plain_text");
      assert.equal(h.text.emoji, true);
      assert.ok(h.text.text.length <= 150);
      assert.ok(h.text.text.endsWith("…"));
      for (const s of find(t, "section")) {
        const fields = (s.fields as { text: string }[] | undefined) ?? [];
        assert.ok(fields.length <= 10);
        for (const f of fields) assert.ok(f.text.length <= 2000);
        if (s.text) assert.ok((s.text as { text: string }).text.length <= 3000);
      }
      for (const c of charts(t)) assert.ok(c.title.length <= 50);
    }
    const layout = layoutOf(tiers[0]);
    assert.ok(layout.label.length <= 150);
    assert.ok(layout.rows.length >= 1 && layout.rows.length <= 5);
    for (const r of layout.rows) {
      assert.ok(r.items.length >= 1 && r.items.length <= 3);
      for (const it of r.items) {
        assert.ok(it.block.title.text.length <= 150);
        assert.ok(it.block.subtitle.text.length <= 150);
      }
    }
  }
  for (const c of charts(auditBlockTiers(input(), null)[0])) assert.ok(c.title.length <= 50);
});

test("a long cell text is cut to 300 characters", () => {
  const detail = target({ error: "x".repeat(10), httpStatus: null });
  const rows = tables(brokenLinksBlockTiers(report([detail]), null)[0], "data_table")[0];
  for (const c of rows[1]) if (c.type === "raw_text") assert.ok(String(c.text).length <= 300);
  const longRule = auditBlockTiers(input({ week: week({ open: [rule({ rule: "r".repeat(500) })], fixed: [], fresh: [] }), broken: null }), null);
  assert.equal(String(tableByCaption(longRule[0], CAPTION.open)![1][0].text).length, 300);
  assert.equal(String(tableByCaption(longRule[0], CAPTION.matrix)![1][0].text).length, 300);
  const longWatch = auditBlockTiers(healthyInput({ week: healthyWeek({ open: [rule({ rule: "w".repeat(500), level: "warning" })], fresh: [], fixed: [] }) }), null);
  assert.equal(String(tableByCaption(longWatch[0], CAPTION.watch)![1][0].text).length, 300);
});

test("a single row is kept even when it alone is over the budget", () => {
  const huge = "https://example.com/" + "y".repeat(1990);
  const rows = tableByCaption(
    auditBlockTiers(input({ week: week({ open: [rule({ urls: [huge, huge, huge] })], fixed: [], fresh: [] }), broken: null }), null)[0],
    CAPTION.open,
  )!;
  assert.equal(rows.length, 2);
  checkTable(rows, false);
});

// ---------- budgets ----------

function worstCase(): AuditMessageInput {
  const levels = ["error", "warning", "notice"] as const;
  const rules = (part: string, base: number) =>
    Array.from({ length: 40 }, (_, i) =>
      rule({ rule: `${part}_rule_${i}`, level: levels[i % 3], count: 500 - i, urls: [u390(base + i * 3), u390(base + i * 3 + 1), u390(base + i * 3 + 2)] }),
    );
  const targets = Array.from({ length: 60 }, (_, i) =>
    target({
      url: long(i),
      inlinkCount: 500 - i,
      sources: [1, 2, 3].map((n) => ({ url: u390(5000 + n * 100 + i), anchor: "a", area: "content" })),
    }),
  );
  return input({
    week: week({ open: rules("open", 0), fixed: rules("fixed", 1000), fresh: rules("fresh", 2000), gone: 9 }),
    broken: report(targets),
    truncated: true,
  });
}

test("worst case: tier 1 and tier 2 data tables stay within 20,000 characters and say what was cut", () => {
  const tiers = auditBlockTiers(worstCase(), APP);
  for (const t of [tiers[0], tiers[1]]) {
    const dts = tables(t, "data_table");
    assert.equal(dts.length, 5);
    let total = 0;
    for (const rows of dts) {
      total += tableChars(rows);
      checkTable(rows, false);
      assert.ok(rows.length - 1 <= 150);
    }
    assert.ok(total <= 20000, `data table characters ${total}`);
    checkDataTableBlocks(t);
    const ctx = contextTexts(t).join("\n");
    assert.ok(ctx.includes(`เดิม: แสดง ${tableByCaption(t, CAPTION.open)!.length - 1} จาก 40 รายการ`), ctx);
    assert.ok(ctx.includes(`แก้แล้ว: แสดง ${tableByCaption(t, CAPTION.fixed)!.length - 1} จาก 40 รายการ`), ctx);
    assert.ok(ctx.includes(`ใหม่: แสดง ${tableByCaption(t, CAPTION.fresh)!.length - 1} จาก 40 รายการ`), ctx);
    // 80 rules are open now: the 40 new and the 40 already there.
    assert.ok(ctx.includes(`ปัญหาทั้งหมด: แสดง ${tableByCaption(t, CAPTION.matrix)!.length - 1} จาก 80 รายการ`), ctx);
    assert.ok(ctx.includes(`Broken Links: แสดง ${tableByCaption(t, CAPTION.broken)!.length - 1} จาก 60 รายการ`), ctx);
    assert.ok(tableByCaption(t, CAPTION.open)!.length - 1 < 40);
    assert.ok(tableByCaption(t, CAPTION.matrix)!.length - 1 <= 60);
    assert.ok(tableChars(tableByCaption(t, CAPTION.matrix)!) <= 9000);
    assert.ok(contextTexts(t).length <= 10);
  }
});

test("worst case: the legacy table of tier 3 stays within 10,000 characters and the broken links text is cut by whole lines", () => {
  const t3 = auditBlockTiers(worstCase(), APP)[2];
  const legacy = tables(t3, "table");
  assert.equal(legacy.length, 1);
  assert.ok(tableChars(legacy[0]) <= 10000, String(tableChars(legacy[0])));
  checkTable(legacy[0], true);
  assert.deepEqual(legacy[0][0].map((c) => c.text), MATRIX_HEADER);
  assert.ok(contextTexts(t3).join("\n").includes(`ปัญหาทั้งหมด: แสดง ${legacy[0].length - 1} จาก 80 รายการ`));
  const text = sectionTexts(t3).find((s) => s.startsWith("*Broken Links ("))!;
  assert.ok(text.length <= 3000, String(text.length));
  assert.ok(text.endsWith("… ดูทั้งหมดในรายงาน"));
  for (const l of text.split("\n")) assert.equal((l.match(/</g) ?? []).length, (l.match(/>/g) ?? []).length);
  for (const s of sectionTexts(t3)) assert.ok(s.length <= 3000);
});

test("worst case: block counts, headings and no tags in every tier", () => {
  const history = Array.from({ length: 12 }, (_, i) => round(`2026-12-${String(i + 1).padStart(2, "0")}T03:00:00Z`, 40 + i));
  for (const c of [worstCase(), { ...worstCase(), health: health({ history }) }]) {
    const tiers = auditBlockTiers(c, APP);
    for (const t of tiers) {
      assert.ok(t.length <= 50);
      assertHeadingsInOrder(mrkdwn(t));
      assert.ok(verdictOf(t).startsWith(":red_circle: *มีปัญหาที่ต้องแก้ "));
    }
    assert.ok(charts(tiers[0]).length <= 2);
    const layout = layoutOf(tiers[0]);
    assert.ok(layout.rows.length <= 5);
    for (const r of layout.rows) assert.ok(r.items.length <= 3);
    const json = all(tiers);
    assert.ok(!json.includes("<@"));
    assert.ok(!json.includes("<!"));
  }
});

/** 120 rules with 100 long URLs each and 200 broken links with 50 long pages each. */
function heaviestCase(): AuditMessageInput {
  const levels = ["error", "warning", "notice"] as const;
  const rules = (part: string, base: number) =>
    Array.from({ length: 40 }, (_, i) =>
      rule({ rule: `${part}_rule_${i}`, level: levels[i % 3], count: 5000 - i, urls: Array.from({ length: 100 }, (_, k) => u390(base + i * 100 + k)) }),
    );
  const targets = Array.from({ length: 200 }, (_, i) =>
    target({
      url: long(i),
      inlinkCount: 900 - i,
      sources: Array.from({ length: 50 }, (_, k) => ({ url: u390(50000 + i * 50 + k), anchor: "a", area: "content" })),
    }),
  );
  return input({
    week: week({ open: rules("open", 0), fixed: rules("fixed", 10000), fresh: rules("fresh", 20000), gone: 9 }),
    broken: report(targets),
    truncated: true,
  });
}

test("heaviest case: the data tables of every tier stay within 20,000 characters, each kept row has a URL, the notes say what is missing", () => {
  const tiers = auditBlockTiers(heaviestCase(), APP);
  assert.ok(tiers.length === 3 || tiers.length === 4);
  for (const t of tiers.slice(0, -1)) {
    const dts = tables(t, "data_table");
    assert.equal(dts.length, 5);
    let total = 0;
    for (const rows of dts) {
      total += tableChars(rows);
      assert.ok(rows.length - 1 <= 150);
    }
    assert.ok(total <= 20000, `data table characters ${total}`);
    checkDataTableBlocks(t);
    for (const caption of [CAPTION.open, CAPTION.fixed, CAPTION.fresh]) {
      for (const r of tableByCaption(t, caption)!.slice(1)) {
        assert.ok(elementsOf(r[r.length - 1]).filter((e) => e.type === "link").length >= 3);
      }
    }
    for (const r of tableByCaption(t, CAPTION.broken)!.slice(1)) assert.ok(elementsOf(r[2]).filter((e) => e.type === "link").length >= 3);
    const ctx = contextTexts(t).join("\n");
    assert.ok(ctx.includes(`Broken Links: แสดง ${tableByCaption(t, CAPTION.broken)!.length - 1} จาก 200 รายการ`), ctx);
    assert.ok(ctx.includes("บางแถวแสดง URL ไม่ครบ"));
    assert.ok(ctx.includes("export?type=issues|"));
    assert.ok(ctx.includes("export?type=broken-links|"));
    assert.ok(contextTexts(t).length <= 10);
    assert.ok(t.length <= 50);
  }
  const last = tiers[tiers.length - 1];
  assert.equal(find(last, "data_table").length, 0);
  const legacy = tables(last, "table");
  assert.equal(legacy.length, 1);
  assert.ok(tableChars(legacy[0]) <= 10000);
  for (const x of sectionTexts(last)) assert.ok(x.length <= 3000);
});

// ---------- a site with nothing to fix ----------

test("healthy tier 1: header, verdict, SEO Health cards, the things to watch with their table, the changes, context", () => {
  assert.equal(isHealthy(healthyInput()), true);
  const tiers = auditBlockTiers(healthyInput(), APP);
  assert.equal(tiers.length, 3);
  assert.deepEqual(tiers[0].map((b) => b.type), ["header", "section", "layout", "divider", "section", "data_table", "section", "context"]);
  assert.deepEqual(tiers[1].map((b) => b.type), ["header", "section", "section", "divider", "section", "data_table", "section", "context"]);
  assert.deepEqual(tiers[2].map((b) => b.type), ["header", "section", "section", "divider", "section", "table", "section", "context"]);
  assert.equal((tiers[0][0].text as { text: string }).text, "SITE AUDIT · Shop <A&B>");
  assert.deepEqual(cardsOf(layoutOf(tiers[0])), [
    [["Health score", "87 / 100 · Good (ขึ้น 2)"], ["URL ทั้งหมด", "512"]],
    [["Critical", "0"], ["Warnings", "9"], ["Notices", "4"]],
    [["ปัญหาใหม่", "2"], ["แก้แล้ว", "2"], ["Broken Links", "0"]],
  ]);
  // The Health score chart is the only chart of the short update, under the cards.
  const withChart = auditBlockTiers(healthyInput({ health: health({ history: [round("2026-12-01T03:00:00Z", 78), round("2026-12-08T03:00:00Z", 87)] }) }), APP);
  assert.deepEqual(withChart[0].slice(0, 5).map((b) => b.type), ["header", "section", "layout", "data_visualization", "divider"]);
  assert.deepEqual(charts(withChart[0]).map((c) => c.title), ["Health score แต่ละรอบสแกน"]);
  for (const t of withChart.slice(1)) assert.deepEqual(find(t, "data_visualization"), []);
});

test("healthy: no numbered heading, no text bar, no bar or pie chart and no Broken Links table, in every tier", () => {
  const cases: AuditMessageInput[] = [
    healthyInput(),
    healthyInput({ week: emptyWeek(), warnings: 0, notices: 0 }),
    healthyInput({ week: emptyWeek(null), warnings: 0, notices: 0 }),
    healthyInput({ broken: report([]) }),
    // The third case of the old numbered-headings test: nothing open at all on a first scan.
    input({ week: emptyWeek(null), broken: null, errors: 0, warnings: 0, notices: 0 }),
  ];
  for (const c of cases) {
    assert.equal(isHealthy(c), true);
    for (const appUrl of [null, APP]) {
      const tiers = auditBlockTiers(c, appUrl);
      for (const t of tiers) {
        const text = mrkdwn(t);
        assertNoNumberedHeading(text);
        assert.ok(!text.includes("█"), text);
        assert.ok(!text.includes("ไม่พบ Broken Links"));
        assert.ok(!sectionTexts(t).some((s) => s.startsWith("*Broken Links (")));
        assert.ok(!find(t, "data_table").some((b) => b.caption !== CAPTION.watch));
        assert.ok(find(t, "data_table").length + find(t, "table").length <= 1);
        assert.ok(text.includes("*ข้อควรระวัง*"));
        assert.ok(t.length <= 50);
      }
      assert.deepEqual(charts(tiers[0]), []);
      const json = all(tiers);
      for (const bad of [CAPTION.broken, CAPTION.matrix, "ปัญหาแยกตามสถานะ", "สัดส่วนปัญหาที่เปิดอยู่", "Broken Link\"", ":red_circle:"]) assert.ok(!json.includes(bad), bad);
    }
  }
});

test("healthy: the ข้อควรระวัง heading has the total, the tab link and the level split; the table has its seven columns", () => {
  const tiers = auditBlockTiers(healthyInput(), APP);
  for (const t of tiers) {
    assert.ok(sectionTexts(t).includes(`*ข้อควรระวัง* · 11 รายการ · ${tab("all")}\nWarnings 7 · Notices 4`), mrkdwn(t));
  }
  for (const t of auditBlockTiers(healthyInput(), null)) {
    assert.ok(sectionTexts(t).includes("*ข้อควรระวัง* · 11 รายการ\nWarnings 7 · Notices 4"), mrkdwn(t));
  }
  for (const t of [tiers[0], tiers[1]]) {
    assert.deepEqual(find(t, "data_table").map((b) => b.caption), [CAPTION.watch]);
    checkDataTableBlocks(t);
    const rows = tableByCaption(t, CAPTION.watch)!;
    assert.deepEqual(rows[0].map((c) => c.text), WATCH_HEADER);
    assert.equal(rows.length, 3);
    // Warnings first, then notices.
    const [desc, redirect] = rows.slice(1);
    assert.equal(desc[0].text, AUDIT_RULE_BY_ID.description_missing.title);
    assert.equal(desc[1].text, "Warning");
    assert.equal(desc[2].type, "raw_number");
    assert.equal(desc[2].value, 7);
    assert.equal(desc[3].type, "raw_number");
    assert.equal(desc[3].value, 2);
    assert.equal(desc[4].text, auditCauseOf("description_missing") ?? "-");
    assert.equal(desc[5].text, AUDIT_RULE_BY_ID.description_missing.fix);
    // The new URLs first, then the ones already there, the rest counted.
    const els = elementsOf(desc[6]);
    assert.deepEqual(els.filter((e) => e.type === "link").map((e) => e.url), ["https://example.com/new1", "https://example.com/new2", "https://example.com/a"]);
    assert.equal(els[els.length - 1].text, " และอีก 4");
    assert.equal(redirect[0].text, AUDIT_RULE_BY_ID.redirect_3xx.title);
    assert.equal(redirect[1].text, "Notice");
    assert.equal(redirect[2].value, 4);
    assert.equal(redirect[3].value, 0);
    assert.equal(redirect[4].text, auditCauseOf("redirect_3xx") ?? "-");
    assert.equal(redirect[5].text, AUDIT_RULE_BY_ID.redirect_3xx.fix);
  }
  // The legacy tier: the same table as raw_text.
  const [legacy] = tables(tiers[2], "table");
  checkTable(legacy, true);
  assert.deepEqual(legacy[0].map((c) => c.text), WATCH_HEADER);
  assert.equal(legacy.length, 3);
  assert.deepEqual(legacy[1].slice(2, 4).map((c) => c.text), ["7", "2"]);
  assert.ok(!JSON.stringify(tiers[2]).includes('"raw_number"'));
  assert.ok(!JSON.stringify(tiers[2]).includes('"type":"data_table"'));
});

test("healthy: a rule this code does not know shows its id, '-' for the cause and the advice, '-' without a URL", () => {
  const w = healthyWeek({ open: [rule({ rule: "no_such_rule", level: "notice", count: 3, urls: [] })], fresh: [], fixed: [] });
  const rows = tableByCaption(auditBlockTiers(healthyInput({ week: w }), null)[0], CAPTION.watch)!;
  assert.deepEqual(rows[1].map((c) => c.text ?? null), ["no_such_rule", "Notice", "3", "0", "-", "-", "-"]);
  checkTable(rows, false);
});

test("healthy: nothing to watch is said in words, without a table, a link or a change line", () => {
  const none = healthyInput({ week: emptyWeek(), warnings: 0, notices: 0 });
  for (const appUrl of [null, APP]) {
    const tiers = auditBlockTiers(none, appUrl);
    assert.equal(tiers.length, 3);
    for (const t of tiers) {
      const texts = sectionTexts(t);
      assert.equal(texts.length, 2);
      assert.equal(texts[1], "*ข้อควรระวัง*\nไม่มีข้อควรระวัง");
      assert.ok(!texts.join("\n").includes("?issues="));
      assert.equal(find(t, "data_table").length + find(t, "table").length, 0);
      assert.equal(t[t.length - 1].type, "context");
    }
    assert.deepEqual(tiers[0].map((b) => b.type), ["header", "section", "layout", "divider", "section", "context"]);
    assert.deepEqual(tiers[1].map((b) => b.type), ["header", "section", "section", "divider", "section", "context"]);
  }
  assert.deepEqual(contextTexts(auditBlockTiers(none, null)[0]), [SINCE_LINE, "https://example.com"]);
});

test("healthy: the change lines link to the new and the fixed tab, each only when there is a change", () => {
  const changeOf = (t: SlackBlock[]) => sectionTexts(t).slice(2);
  for (const t of auditBlockTiers(healthyInput(), APP)) {
    assert.deepEqual(changeOf(t), [`ปัญหาใหม่ 2 รายการ · ${tab("new")}\nปัญหาที่ได้รับการแก้ไขแล้ว 2 รายการ · ${tab("fixed")}`]);
    // Under the table, above the context.
    assert.equal(t[t.length - 2].type, "section");
    assert.ok(t[t.length - 3].type === "data_table" || t[t.length - 3].type === "table");
  }
  for (const t of auditBlockTiers(healthyInput(), null)) {
    assert.deepEqual(changeOf(t), ["ปัญหาใหม่ 2 รายการ\nปัญหาที่ได้รับการแก้ไขแล้ว 2 รายการ"]);
  }
  for (const t of auditBlockTiers(healthyInput({ week: healthyWeek({ fixed: [] }) }), APP)) {
    assert.deepEqual(changeOf(t), [`ปัญหาใหม่ 2 รายการ · ${tab("new")}`]);
    assert.ok(!all([t]).includes("?issues=fixed"));
  }
  for (const t of auditBlockTiers(healthyInput({ week: healthyWeek({ fresh: [] }) }), APP)) {
    assert.deepEqual(changeOf(t), [`ปัญหาที่ได้รับการแก้ไขแล้ว 2 รายการ · ${tab("fixed")}`]);
    assert.ok(!all([t]).includes("?issues=new"));
  }
  for (const t of auditBlockTiers(healthyInput({ week: healthyWeek({ fresh: [], fixed: [] }) }), APP)) {
    assert.deepEqual(changeOf(t), []);
    assert.ok(!all([t]).includes("?issues=new"));
    assert.ok(!all([t]).includes("?issues=fixed"));
  }
});

test("healthy: a fixed Error rule and a fixed broken link do not bring the numbered layout back", () => {
  const w = healthyWeek({ fixed: [rule({ count: 4 })] });
  const c = healthyInput({ week: w, broken: report([], { fixedCount: 3 }) });
  assert.equal(isHealthy(c), true);
  for (const t of auditBlockTiers(c, APP)) {
    assert.ok(verdictOf(t).startsWith(VERDICT_HEALTHY));
    assertNoNumberedHeading(mrkdwn(t));
    assert.ok(sectionTexts(t).some((s) => s.includes(`ปัญหาที่ได้รับการแก้ไขแล้ว 4 รายการ · ${tab("fixed")}`)));
  }
  // One Error rule open, or one broken link, and it is the numbered layout again.
  for (const o of [{ week: healthyWeek({ fresh: [rule({ count: 1 })] }) }, { broken: report([target()]) }, { errors: 1 }]) {
    for (const t of auditBlockTiers(healthyInput(o), APP)) {
      assert.ok(verdictOf(t).startsWith(":red_circle: "));
      assertHeadingsInOrder(mrkdwn(t));
    }
  }
});

test("healthy: a watch cell with more than 3 URLs adds a tier with at most 3 URLs in a cell; the note links to the issues file only", () => {
  const urls = Array.from({ length: 100 }, (_, i) => `https://example.com/p/${String(i).padStart(3, "0")}`);
  const w = healthyWeek({ open: [rule({ rule: "description_missing", level: "warning", urls, count: 100 })], fresh: [], fixed: [] });
  const tiers = auditBlockTiers(healthyInput({ week: w }), APP);
  assert.equal(tiers.length, 4);
  for (const t of [tiers[0], tiers[1]]) {
    const els = elementsOf(tableByCaption(t, CAPTION.watch)![1][6]);
    assert.deepEqual(els.filter((e) => e.type === "link").map((e) => e.url), urls);
    assert.ok(!all([t]).includes("บางแถวแสดง URL ไม่ครบ"));
    checkDataTableBlocks(t);
  }
  const safe = elementsOf(tableByCaption(tiers[2], CAPTION.watch)![1][6]);
  assert.equal(safe.filter((e) => e.type === "link").length, 3);
  assert.equal(safe[safe.length - 1].text, " และอีก 97");
  const note = contextTexts(tiers[2]).find((x) => x.includes("บางแถวแสดง URL ไม่ครบ"))!;
  assert.equal(
    note,
    "บางแถวแสดง URL ไม่ครบ เพราะ Slack จำกัดขนาดตารางต่อ 1 ข้อความ ดูครบทุก URL: <https://mars.example.com/api/website-monitor/links/m1/audit/export?type=issues|ไฟล์ทุก URL ที่ยังมีปัญหา (CSV)>",
  );
  assert.deepEqual(find(tiers[2], "layout"), []);
  assert.equal(find(tiers[3], "data_table").length, 0);
  assert.equal(find(tiers[3], "table").length, 1);
  for (const t of tiers) assertNoNumberedHeading(mrkdwn(t));
});

/** Nothing to fix, 180 things to watch with 100 long URLs each, 90 fixed rules. */
function worstWatchCase(): AuditMessageInput {
  const levels = ["warning", "notice"] as const;
  const rules = (part: string, base: number) =>
    Array.from({ length: 90 }, (_, i) =>
      rule({ rule: `${part}_watch_${i}`, level: levels[i % 2], count: 5000 - i, urls: Array.from({ length: 100 }, (_, k) => u390(base + i * 100 + k)) }),
    );
  return input({
    monitor: { ...monitor, name: "N".repeat(400) },
    errors: 0,
    previousErrors: 250,
    warnings: 400000,
    notices: 400000,
    broken: null,
    week: { since: SINCE, open: rules("open", 0), fresh: rules("fresh", 10000), fixed: rules("fixed", 20000), gone: 9 },
    truncated: true,
    health: health({ history: Array.from({ length: 12 }, (_, i) => round(`2026-12-${String(i + 1).padStart(2, "0")}T03:00:00Z`, 80 + i)) }),
  });
}

test("healthy worst case: the watch table stays within 20,000 characters and 150 rows, each kept row has its URLs, the notes say what is missing", () => {
  const c = worstWatchCase();
  assert.equal(isHealthy(c), true);
  const tiers = auditBlockTiers(c, APP);
  assert.ok(tiers.length === 3 || tiers.length === 4);
  for (const t of tiers.slice(0, -1)) {
    const dts = tables(t, "data_table");
    assert.equal(dts.length, 1);
    const rows = tableByCaption(t, CAPTION.watch)!;
    assert.ok(tableChars(rows) <= 20000, `data table characters ${tableChars(rows)}`);
    assert.ok(rows.length - 1 <= 150);
    assert.ok(rows.length - 1 >= 5, String(rows.length - 1));
    checkDataTableBlocks(t);
    assert.deepEqual(rows[0].map((x) => x.text), WATCH_HEADER);
    for (const r of rows.slice(1)) {
      assert.equal(r.length, 7);
      assert.ok(elementsOf(r[6]).filter((e) => e.type === "link").length >= 3);
    }
    const ctx = contextTexts(t).join("\n");
    assert.ok(ctx.includes(`ข้อควรระวัง: แสดง ${rows.length - 1} จาก 180 รายการ ดูทั้งหมดในรายงาน`), ctx);
    assert.ok(ctx.includes("บางแถวแสดง URL ไม่ครบ"));
    assert.ok(ctx.includes("export?type=issues|"));
    assert.ok(!ctx.includes("type=broken-links"));
    assert.ok(contextTexts(t).length <= 10);
  }
  const last = tiers[tiers.length - 1];
  assert.equal(find(last, "data_table").length, 0);
  const legacy = tables(last, "table");
  assert.equal(legacy.length, 1);
  assert.ok(tableChars(legacy[0]) <= 10000, String(tableChars(legacy[0])));
  assert.ok(legacy[0].length - 1 <= 100);
  checkTable(legacy[0], true);
  assert.ok(contextTexts(last).join("\n").includes(`ข้อควรระวัง: แสดง ${legacy[0].length - 1} จาก 180 รายการ`));
});

test("healthy worst case: block counts, cards, charts, section lengths, no numbered heading and no tags in every tier", () => {
  const tiers = auditBlockTiers(worstWatchCase(), APP);
  for (const t of tiers) {
    assert.ok(t.length <= 50);
    assert.equal(t[t.length - 1].type, "context");
    assert.ok(verdictOf(t).startsWith(`${VERDICT_HEALTHY}\nมีข้อควรระวัง `));
    assertNoNumberedHeading(mrkdwn(t));
    const h = t[0] as { text: { text: string } };
    assert.ok(h.text.text.length <= 150);
    for (const s of find(t, "section")) {
      const fields = (s.fields as { text: string }[] | undefined) ?? [];
      assert.ok(fields.length <= 10);
      for (const f of fields) assert.ok(f.text.length <= 2000);
      if (s.text) assert.ok((s.text as { text: string }).text.length <= 3000);
    }
    assert.ok(sectionTexts(t).some((s) => s.includes(`· ${tab("new")}`)));
    assert.ok(sectionTexts(t).some((s) => s.includes(`· ${tab("fixed")}`)));
  }
  const c = charts(tiers[0]);
  assert.equal(c.length, 1);
  assert.ok(c[0].title.length <= 50);
  assert.equal(c[0].chart.series![0].data.length, MAX_HEALTH_HISTORY);
  for (const d of c[0].chart.series![0].data) assert.ok(d.label.length <= 20);
  assert.equal(new Set(c[0].chart.axis_config!.categories).size, MAX_HEALTH_HISTORY);
  const layout = layoutOf(tiers[0]);
  assert.ok(layout.rows.length <= 5);
  for (const r of layout.rows) {
    assert.ok(r.items.length <= 3);
    for (const it of r.items) {
      assert.ok(it.block.title.text.length <= 150);
      assert.ok(it.block.subtitle.text.length <= 150);
    }
  }
  for (const fields of fieldSections(layout.fallback)) assert.ok(fields.length <= 10);
  const json = all(tiers);
  assert.ok(!json.includes("<@"));
  assert.ok(!json.includes("<!"));
});

test("healthy: many short things to watch fill the room, never more than 150 data rows", () => {
  const short = Array.from({ length: 200 }, (_, i) => rule({ rule: `watch_${String(i).padStart(3, "0")}`, level: "notice", count: 1, urls: [`https://example.com/w${i}`] }));
  const tiers = auditBlockTiers(healthyInput({ week: healthyWeek({ open: short, fresh: [], fixed: [] }) }), null);
  assert.equal(tiers.length, 3);
  for (const t of [tiers[0], tiers[1]]) {
    const rows = tableByCaption(t, CAPTION.watch)!;
    assert.equal(rows.length - 1, 150);
    assert.ok(tableChars(rows) <= 18500);
    checkDataTableBlocks(t);
    assert.ok(contextTexts(t).join("\n").includes("ข้อควรระวัง: แสดง 150 จาก 200 รายการ ดูทั้งหมดในรายงาน"));
  }
  const [legacy] = tables(tiers[2], "table");
  assert.ok(legacy.length - 1 <= 30);
  assert.ok(tableChars(legacy) <= 9000);
  checkTable(legacy, true);
  assert.ok(contextTexts(tiers[2]).join("\n").includes(`ข้อควรระวัง: แสดง ${legacy.length - 1} จาก 200 รายการ`));
});

// ---------- broken links builder ----------

test("broken links builder: 500 targets", () => {
  const targets = Array.from({ length: 500 }, (_, i) =>
    target({ url: long(i), inlinkCount: 3, sources: [1, 2, 3].map((n) => ({ url: long(n * 1000 + i), anchor: "a", area: "content" })) }),
  );
  const tiers = brokenLinksBlockTiers(report(targets), APP);
  for (const t of tiers.slice(0, -1)) {
    const [rows] = tables(t, "data_table");
    assert.ok(tableChars(rows) <= 18500, String(tableChars(rows)));
    assert.ok(rows.length - 1 <= 150);
    assert.ok(rows.length - 1 >= 15, String(rows.length - 1));
    checkTable(rows, false);
    // Never fewer pages in a cell than before: all 3 of each kept link.
    for (const r of rows.slice(1)) assert.equal(elementsOf(r[2]).filter((e) => e.type === "link").length, 3);
    const ctx = JSON.stringify(find(t, "context")[0]);
    assert.ok(ctx.includes(`แสดง ${rows.length - 1} จาก 500 รายการ ดูทั้งหมดในรายงาน`), ctx);
  }
  const last = tiers[tiers.length - 1];
  const [legacy] = tables(last, "table");
  assert.ok(tableChars(legacy) <= 9000);
  assert.ok(legacy.length - 1 <= 30);
  checkTable(legacy, true);
  assert.ok(JSON.stringify(find(last, "context")[0]).includes("ดูทั้งหมดในรายงาน"));
});

test("broken links builder: many short broken links fill the room, never more than 150 data rows", () => {
  const targets = Array.from({ length: 400 }, (_, i) => target({ url: `https://example.com/g${i}`, inlinkCount: 1, sources: [{ url: `https://example.com/s${i}`, anchor: "a", area: "content" }] }));
  const tiers = brokenLinksBlockTiers(report(targets), null);
  assert.equal(tiers.length, 3);
  const [rows] = tables(tiers[0], "data_table");
  assert.ok(rows.length - 1 <= 150);
  // Each row now carries the cause of the broken link too (71 characters for a 404), so fewer rows fit
  // than the 80 and more of the layout without that column. The room is still filled: one more row of
  // the same size would go over it.
  assert.ok(rows.length - 1 >= 70, String(rows.length - 1));
  assert.ok(tableChars(rows) <= 18500);
  assert.ok(tableChars(rows) + tableChars([rows[rows.length - 1]]) > 18500, `the room is used: ${tableChars(rows)}`);
  checkTable(rows, false);
  assert.ok(JSON.stringify(find(tiers[0], "context")[0]).includes(`แสดง ${rows.length - 1} จาก 400 รายการ`));
});

test("broken links builder: every loaded page of a broken link is listed; the extra tier keeps 3 in a cell", () => {
  const pages = Array.from({ length: 50 }, (_, i) => ({ url: `https://example.com/p${i}`, anchor: "a", area: "content" }));
  const tiers = brokenLinksBlockTiers(report([target({ inlinkCount: 80, sources: pages })]), APP);
  assert.equal(tiers.length, 4);
  assert.deepEqual(tiers.map((t) => t[2].type), ["data_table", "data_table", "data_table", "table"]);
  for (const t of [tiers[0], tiers[1]]) {
    const els = elementsOf(tables(t, "data_table")[0][1][2]);
    assert.deepEqual(els.filter((e) => e.type === "link").map((e) => e.url), pages.map((x) => x.url));
    assert.equal(els[els.length - 1].text, " และอีก 30 หน้า");
  }
  const safe = elementsOf(tables(tiers[2], "data_table")[0][1][2]);
  assert.equal(safe.filter((e) => e.type === "link").length, 3);
  assert.equal(safe[safe.length - 1].text, " และอีก 77 หน้า");
  assert.deepEqual(find(tiers[2], "layout"), []);
  const note = contextTexts(tiers[0])[0];
  assert.ok(note.includes("export?type=broken-links|"));
  assert.ok(!note.includes("type=issues"));
  // All pages of the link are listed: no note.
  const listed = brokenLinksBlockTiers(report([target({ inlinkCount: 50, sources: pages })]), APP);
  assert.ok(!all([listed[0], listed[1]]).includes("บางแถวแสดง URL ไม่ครบ"));
});

test("broken links builder: link first, status second, the cause before the advice", () => {
  for (const tiers of [brokenLinksBlockTiers(report([target({ isNew: true })]), null)]) {
    const [d] = tables(tiers[0], "data_table");
    assert.deepEqual(d[0].map((c) => c.text), BROKEN_HEADER);
    assert.equal(elementsOf(d[1][0])[0].text, "/gone");
    assert.equal(d[1][1].text, "404");
    assert.equal(d[1][3].text, "ใหม่");
    assert.equal(d[1][4].text, brokenCause(404, null));
    assert.equal(d[1][5].text, brokenAdvice(404, null));
    const [legacy] = tables(tiers[2], "table");
    assert.deepEqual(legacy[0].map((c) => c.text), BROKEN_HEADER);
    assert.equal(legacy[1][1].text, "404");
    assert.equal(legacy[1][4].text, brokenCause(404, null));
  }
});

test("broken links builder: figures, tiers and the report link", () => {
  const tiers = brokenLinksBlockTiers(report([target({ isNew: true })]), "https://mars.example.com/");
  assert.deepEqual(tiers[0].map((b) => b.type), ["header", "layout", "data_table", "context"]);
  assert.deepEqual(tiers[1].map((b) => b.type), ["header", "section", "data_table", "context"]);
  assert.deepEqual(tiers[2].map((b) => b.type), ["header", "section", "table", "context"]);
  assert.equal((tiers[0][0].text as { text: string }).text, "BROKEN LINKS · Shop <A&B>");
  assert.deepEqual((tiers[1][1].fields as { text: string }[]).map((f) => f.text), [
    "*Broken Links*\n1",
    "*ใหม่*\n1",
    "*แก้แล้ว*\n0",
    "*หน้าที่ได้รับผล*\n2",
    "*หน้าที่สแกน*\n100",
  ]);
  const layout = layoutOf(tiers[0]);
  assert.deepEqual(layout.rows.map((r) => r.items.length), [3, 2]);
  // The summary cards of this report keep their own label, not shown.
  assert.equal(layout.label, "สรุปผล");
  assert.equal(layout.is_label_visible, false);
  const ctx = (find(tiers[0], "context")[0].elements as { text: string }[]).map((e) => e.text);
  assert.deepEqual(ctx, ["https://example.com", "<https://mars.example.com/website-monitor/m1|Open in Mars>"]);
  const t23 = JSON.stringify([tiers[1], tiers[2]]);
  for (const bad of ["layout", "card", "data_visualization"]) assert.ok(!t23.includes(`"type":"${bad}"`), bad);
  assert.ok(!JSON.stringify(tiers[2]).includes('"type":"data_table"'));
});

test("scan messages never tag anyone", () => {
  const mixed = [
    auditBlockTiers(input(), APP),
    auditBlockTiers(input({ week: emptyWeek(), broken: null }), null),
    auditBlockTiers(healthyInput(), APP),
    auditBlockTiers(worstWatchCase(), APP),
    auditBlockTiers(heaviestCase(), APP),
    brokenLinksBlockTiers(report([target({ isNew: true })]), APP),
  ];
  for (const tiers of mixed) {
    assert.ok(!all(tiers).includes("<@"));
    assert.ok(!all(tiers).includes("<!"));
  }
});
