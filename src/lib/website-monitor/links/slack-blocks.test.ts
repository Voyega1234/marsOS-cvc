import test from "node:test";
import assert from "node:assert/strict";
import type { SlackBlock } from "../slack";
import type { AuditMessageInput, AuditMessageRule, AuditWeekReport } from "./audit-model";
import { AUDIT_RULE_BY_ID } from "./audit-types";
import { MAX_URLS_PER_RULE } from "./audit-message";
import { auditBlockTiers, brokenLinksBlockTiers } from "./slack-blocks";
import type { BrokenLinksReport, MessageTarget } from "./message";

const monitor = { id: "m1", name: "Shop <A&B>", url: "https://example.com" };
const SINCE = new Date("2026-12-06T18:30:00Z");

const CAPTION = {
  open: "ปัญหาที่ยังมีอยู่",
  fixed: "ปัญหาที่ได้รับการแก้ไขแล้ว",
  fresh: "ปัญหาใหม่ที่เพิ่งเกิดขึ้นสัปดาห์นี้",
  matrix: "รายงานทั้งหมด แยกตามประเภทปัญหา",
  broken: "ลิงก์เสีย (ต้องแก้ที่หน้าไหน)",
};
const HEADINGS = ["*1. ปัญหาที่ยังมีอยู่*", "*2. ปัญหาที่ได้รับการแก้ไขแล้ว*", "*3. ปัญหาใหม่ที่เพิ่งเกิดขึ้นสัปดาห์นี้*", "*4. รายงานทั้งหมด*"];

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

type Chart = {
  type: string;
  series?: { name: string; data: { label: string; value: number }[] }[];
  axis_config?: { categories: string[] };
  segments?: { label: string; value: number }[];
};
function charts(blocks: SlackBlock[]): { title: string; chart: Chart }[] {
  return find(blocks, "data_visualization") as unknown as { title: string; chart: Chart }[];
}

const elementsOf = (cell: SlackBlock) => (cell.elements as { elements: { type: string; url?: string; text: string }[] }[])[0].elements;
const all = (tiers: SlackBlock[][]) => JSON.stringify(tiers);

// ---------- site audit: structure ----------

test("both builders return three tiers when no cell has more than 3 URLs; no tier has more than 50 blocks", () => {
  for (const tiers of [auditBlockTiers(input(), "https://mars.example.com"), brokenLinksBlockTiers(report([target()]), "https://mars.example.com")]) {
    assert.equal(tiers.length, 3);
    for (const t of tiers) assert.ok(t.length <= 50);
  }
});

test("audit tier 1: header, card layout with fallback, bar and pie chart, tables, context", () => {
  const [t1] = auditBlockTiers(input(), "https://mars.example.com");
  assert.deepEqual(
    t1.map((b) => b.type),
    [
      "header", "layout", "data_visualization",
      "divider", "section", "data_table",
      "divider", "section", "data_table",
      "divider", "section", "data_table",
      "divider", "section", "data_visualization", "data_table", "data_table",
      "context",
    ],
  );
  assert.equal((t1[0].text as { text: string }).text, "SITE AUDIT · Shop <A&B>");
  const layout = t1[1] as { rows: { items: { block: SlackBlock }[] }[]; fallback: SlackBlock[]; label: string; is_label_visible: boolean };
  assert.deepEqual(layout.rows.map((r) => r.items.length), [3, 3]);
  assert.equal(layout.label, "สรุปผล");
  assert.equal(layout.is_label_visible, false);
  assert.equal(layout.fallback.length, 1);
  assert.equal(layout.fallback[0].type, "section");
  const first = layout.rows[0].items[0].block as { type: string; title: { text: string }; subtitle: { text: string } };
  assert.equal(first.type, "card");
  assert.equal(first.title.text, "87 (ขึ้น 2)");
  assert.equal(first.subtitle.text, "Health score");
  const parts = layout.rows[1].items.map((i) => (i.block as { subtitle: { text: string } }).subtitle.text);
  assert.deepEqual(parts, ["ยังมีอยู่", "แก้แล้ว", "ใหม่สัปดาห์นี้"]);
  const values = layout.rows[1].items.map((i) => (i.block as { title: { text: string } }).title.text);
  assert.deepEqual(values, ["7", "2", "6"]);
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
  for (const t of auditBlockTiers(input(), null)) assert.equal(t[0].type, "header");
});

test("no tier of the site audit tags anyone", () => {
  for (const tiers of [
    auditBlockTiers(input(), "https://mars.example.com"),
    auditBlockTiers(input({ week: emptyWeek(null), broken: null }), null),
  ]) {
    const json = all(tiers);
    assert.ok(!json.includes("<@"));
    assert.ok(!json.includes("<!"));
  }
});

test("every tier has the four numbered headings in order", () => {
  for (const o of [{}, { week: emptyWeek(), broken: null }, { week: emptyWeek(null), broken: null, errors: 0, warnings: 0, notices: 0 }]) {
    for (const t of auditBlockTiers(input(o), null)) assertHeadingsInOrder(mrkdwn(t));
  }
});

// ---------- charts ----------

test("bar chart: title, categories, unique short series names, one point per category in category order", () => {
  const bar = charts(auditBlockTiers(input(), null)[0]).find((c) => c.chart.type === "bar")!;
  assert.ok(bar.title.length <= 50);
  assert.deepEqual(bar.chart.axis_config?.categories, ["ยังมีอยู่", "แก้แล้ว", "ใหม่สัปดาห์นี้"]);
  const series = bar.chart.series!;
  assert.deepEqual(series.map((s) => s.name), ["Errors", "Warnings", "Notices"]);
  assert.equal(new Set(series.map((s) => s.name)).size, series.length);
  for (const s of series) {
    assert.ok(s.name.length <= 20);
    assert.equal(s.data.length, 3);
    assert.deepEqual(s.data.map((d) => d.label), bar.chart.axis_config!.categories);
  }
  assert.deepEqual(series[0].data.map((d) => d.value), [3, 0, 1]);
  assert.deepEqual(series[1].data.map((d) => d.value), [0, 2, 5]);
  assert.deepEqual(series[2].data.map((d) => d.value), [4, 0, 0]);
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

// ---------- tables of the parts ----------

test("tiers 1 and 2 have the five data tables with their captions", () => {
  const tiers = auditBlockTiers(input(), null);
  for (const t of [tiers[0], tiers[1]]) {
    assert.deepEqual(
      find(t, "data_table").map((b) => b.caption),
      [CAPTION.open, CAPTION.fixed, CAPTION.fresh, CAPTION.matrix, CAPTION.broken],
    );
    checkDataTableBlocks(t);
  }
});

test("a part with no rule has no table and its heading shows the empty text", () => {
  const tiers = auditBlockTiers(input({ week: week({ fixed: [] }) }), null);
  for (const t of [tiers[0], tiers[1]]) {
    assert.equal(tableByCaption(t, CAPTION.fixed), null);
    assert.ok(tableByCaption(t, CAPTION.open));
    assert.ok(mrkdwn(t).includes("*2. ปัญหาที่ได้รับการแก้ไขแล้ว*\nยังไม่มีปัญหาที่ถูกแก้ในสัปดาห์นี้"));
  }
  const first = auditBlockTiers(input({ week: emptyWeek(null), broken: null }), null);
  for (const t of first) {
    const text = mrkdwn(t);
    assert.ok(text.includes("*1. ปัญหาที่ยังมีอยู่*\nสแกนครั้งแรก ยังไม่มีข้อมูลให้เทียบ"));
    assert.ok(text.includes("*2. ปัญหาที่ได้รับการแก้ไขแล้ว*\nสแกนครั้งแรก ยังไม่มีข้อมูลให้เทียบ"));
    assert.ok(text.includes("*3. ปัญหาใหม่ที่เพิ่งเกิดขึ้นสัปดาห์นี้*\nไม่พบปัญหาใหม่ในสัปดาห์นี้"));
  }
});

test("a part with rules has the total and the level split in its heading", () => {
  const text = mrkdwn(auditBlockTiers(input(), null)[0]);
  assert.ok(text.includes("*1. ปัญหาที่ยังมีอยู่* · 7 รายการ\nErrors 3 · Warnings 0 · Notices 4"));
  assert.ok(text.includes("*2. ปัญหาที่ได้รับการแก้ไขแล้ว* · 2 รายการ\nErrors 0 · Warnings 2 · Notices 0"));
  assert.ok(text.includes("*3. ปัญหาใหม่ที่เพิ่งเกิดขึ้นสัปดาห์นี้* · 6 รายการ\nErrors 1 · Warnings 5 · Notices 0"));
});

test("column headers: parts, matrix and broken links", () => {
  const t1 = auditBlockTiers(input(), null)[0];
  const head = (caption: string) => tableByCaption(t1, caption)![0].map((c) => c.text);
  const issues = ["ปัญหา", "ระดับ", "จำนวน URL", "แนะนำให้ทำ", "URL ที่พบ"];
  assert.deepEqual(head(CAPTION.open), issues);
  assert.deepEqual(head(CAPTION.fresh), issues);
  assert.deepEqual(head(CAPTION.fixed), ["ปัญหา", "ระดับ", "จำนวน URL", "URL ที่แก้แล้ว"]);
  assert.ok(!all(auditBlockTiers(input(), null)).includes("ตัวอย่าง URL"));
  assert.deepEqual(head(CAPTION.matrix), ["ปัญหา", "ระดับ", "ทั้งหมดตอนนี้", "ยังมีอยู่", "ใหม่สัปดาห์นี้", "แก้แล้ว"]);
  assert.deepEqual(head(CAPTION.broken), ["ลิงก์เสีย", "สถานะ", "อยู่ในหน้า", "ใหม่", "แนะนำให้ทำ"]);
});

test('the header text "แนะนำให้ทำ" is used and "วิธีแก้" appears nowhere', () => {
  const json = all([...auditBlockTiers(input(), "https://mars.example.com"), ...brokenLinksBlockTiers(report([target()]), null)]);
  assert.ok(json.includes("แนะนำให้ทำ"));
  assert.ok(!json.includes("วิธีแก้"));
});

test("issues row: title, level, number, advice and the loaded URLs as links with the rest counted", () => {
  const rows = tableByCaption(auditBlockTiers(input({ week: week({ open: [rule({ count: 9 })], fixed: [], fresh: [] }), broken: null }), null)[0], CAPTION.open)!;
  const row = rows[1];
  assert.equal(row[0].text, "ไม่มี title หรือ title ว่าง");
  assert.equal(row[1].text, "Error");
  assert.equal(row[2].type, "raw_number");
  assert.equal(row[2].value, 9);
  assert.equal(row[2].text, "9");
  assert.equal(row[3].text, AUDIT_RULE_BY_ID.title_missing.fix);
  const els = elementsOf(row[4]);
  assert.deepEqual(els.map((e) => e.type), ["link", "text", "link", "text", "link", "text"]);
  assert.equal(els[0].url, "https://example.com/a");
  assert.equal(els[0].text, "/a");
  assert.equal(els[5].text, " และอีก 6");
});

test("part 2 rows have no advice column: title, level, number, examples", () => {
  const rows = tableByCaption(auditBlockTiers(input(), null)[0], CAPTION.fixed)!;
  assert.equal(rows[1].length, 4);
  assert.equal(rows[1][0].text, "ไม่มี H1");
  assert.equal(rows[1][1].text, "Warning");
  assert.equal(rows[1][2].value, 2);
  assert.equal(rows[1][3].type, "rich_text");
});

test("URLs of a row: every loaded URL is listed; MAX_URLS_PER_RULE of the text message is not the limit here", () => {
  assert.equal(MAX_URLS_PER_RULE, 2);
  const urls = ["https://example.com/1", "https://example.com/2", "https://example.com/3", "https://example.com/4"];
  const tiersOf = (count: number) => auditBlockTiers(input({ week: week({ open: [rule({ urls, count })], fixed: [], fresh: [] }), broken: null }), null);
  const all4 = elementsOf(tableByCaption(tiersOf(4)[0], CAPTION.open)![1][4]);
  assert.deepEqual(all4.filter((e) => e.type === "link").map((e) => e.url), urls);
  assert.ok(!all4.some((e) => e.text.includes("และอีก")));
  // The rule has more URLs than were loaded: the rest is counted.
  const more = elementsOf(tableByCaption(tiersOf(10)[0], CAPTION.open)![1][4]);
  assert.equal(more.filter((e) => e.type === "link").length, 4);
  assert.equal(more[more.length - 1].text, " และอีก 6");
});

test("a cell with more than 3 URLs adds a tier with at most 3 URLs in a cell before the legacy tier", () => {
  const urls = Array.from({ length: 100 }, (_, i) => `https://example.com/p/${String(i).padStart(3, "0")}`);
  const tiers = auditBlockTiers(input({ week: week({ open: [rule({ urls, count: 100 })], fixed: [], fresh: [] }), broken: null }), "https://mars.example.com");
  assert.equal(tiers.length, 4);
  for (const t of [tiers[0], tiers[1]]) {
    const els = elementsOf(tableByCaption(t, CAPTION.open)![1][4]);
    assert.deepEqual(els.filter((e) => e.type === "link").map((e) => e.url), urls);
    assert.ok(!els.some((e) => e.text.includes("และอีก")));
    assert.ok(!all([t]).includes("บางแถวแสดง URL ไม่ครบ"));
    checkDataTableBlocks(t);
  }
  const safe = elementsOf(tableByCaption(tiers[2], CAPTION.open)![1][4]);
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
  const BROKEN = `<${EXPORT}broken-links|ไฟล์ลิงก์เสียทุกหน้า (CSV)>`;
  const pages = Array.from({ length: 5 }, (_, i) => ({ url: `https://example.com/p${i}`, anchor: "a", area: "content" }));
  const noteOf = (t: SlackBlock[]) => contextTexts(t).find((x) => x.includes(LEAD));
  const big = week({ open: [rule({ count: 3803 })], fixed: [], fresh: [] });

  const both = auditBlockTiers(input({ week: big, broken: report([target({ inlinkCount: 9, sources: pages })]) }), "https://mars.example.com/");
  assert.equal(noteOf(both[0]), `${LEAD} ดูครบทุก URL: ${ISSUES} · ${BROKEN}`);
  assert.equal(noteOf(both[1]), noteOf(both[0]));
  // The last tier has no data table, so nothing to explain.
  assert.ok(!all([both[both.length - 1]]).includes(LEAD));

  const issuesOnly = auditBlockTiers(input({ week: big, broken: report([target({ inlinkCount: 5, sources: pages })]) }), "https://mars.example.com");
  assert.equal(noteOf(issuesOnly[0]), `${LEAD} ดูครบทุก URL: ${ISSUES}`);

  // The fixed problems are in no file: the note points to the report.
  const fixedOnly = auditBlockTiers(input({ week: week({ open: [], fixed: [rule({ count: 50 })], fresh: [] }), broken: null }), "https://mars.example.com");
  assert.equal(noteOf(fixedOnly[0]), `${LEAD} ดูทั้งหมดในรายงาน`);

  const noApp = auditBlockTiers(input({ week: big, broken: null }), null);
  assert.equal(noteOf(noApp[0]), `${LEAD} ดูทั้งหมดในรายงาน`);

  const brokenTiers = brokenLinksBlockTiers(report([target({ inlinkCount: 9, sources: pages })]), "https://mars.example.com");
  assert.equal(noteOf(brokenTiers[0]), `${LEAD} ดูครบทุก URL: ${BROKEN}`);
});

test("room is shared: every row starts with 3 URLs, then the rows get one more URL in turns", () => {
  const pad = (n: number, w: number) => String(n).padStart(w, "0");
  const rules = (id: string) =>
    Array.from({ length: 10 }, (_, i) =>
      rule({ rule: `${id}_${pad(i, 2)}`, count: 100, urls: Array.from({ length: 100 }, (_, k) => `https://example.com/${id}/${pad(i, 2)}-${pad(k, 3)}`) }),
    );
  const tiers = auditBlockTiers(input({ week: week({ open: rules("open"), fixed: rules("fixd"), fresh: rules("frsh") }), broken: null }), "https://mars.example.com");
  assert.equal(tiers.length, 4);
  for (const t of [tiers[0], tiers[1]]) {
    const counts: number[] = [];
    let total = 0;
    for (const rows of tables(t, "data_table")) total += tableChars(rows);
    for (const caption of [CAPTION.open, CAPTION.fixed, CAPTION.fresh]) {
      const rows = tableByCaption(t, caption)!;
      assert.equal(rows.length - 1, 10);
      for (const r of rows.slice(1)) counts.push(elementsOf(r[r.length - 1]).filter((e) => e.type === "link").length);
    }
    assert.ok(total <= 18500, `data table characters ${total}`);
    assert.ok(total >= 17500, `the room is used: ${total}`);
    assert.ok(Math.min(...counts) >= 5, `fewest links ${Math.min(...counts)}`);
    assert.ok(Math.max(...counts) - Math.min(...counts) <= 1, `links per row ${Math.min(...counts)}..${Math.max(...counts)}`);
    const ctx = contextTexts(t).join("\n");
    assert.ok(!ctx.includes("จาก 10 รายการ"));
    assert.ok(ctx.includes("บางแถวแสดง URL ไม่ครบ"));
    checkDataTableBlocks(t);
  }
});

test("empty example list and a rule this code does not know give '-' and the rule id", () => {
  const odd = auditBlockTiers(input({ week: week({ open: [rule({ rule: "no_such_rule", urls: [] })], fixed: [], fresh: [] }), broken: null }), null);
  const rows = tableByCaption(odd[0], CAPTION.open)!;
  assert.equal(rows[1][0].text, "no_such_rule");
  assert.equal(rows[1][3].text, "-");
  assert.equal(rows[1][4].text, "-");
  checkTable(rows, false);
});

test("a URL that is not http(s) becomes plain text, not a link", () => {
  const rows = tableByCaption(auditBlockTiers(input({ week: week({ open: [rule({ urls: ["ftp://example.com/x"], count: 1 })], fixed: [], fresh: [] }), broken: null }), null)[0], CAPTION.open)!;
  assert.deepEqual(elementsOf(rows[1][4]).map((e) => e.type), ["text"]);
});

test("a URL longer than 400 characters is written as text; 400 is still a link", () => {
  const exactly = `https://example.com/${"a".repeat(380)}`;
  assert.equal(exactly.length, 400);
  const tooLong = `${exactly}b`;
  const rows = tableByCaption(
    auditBlockTiers(input({ week: week({ open: [rule({ urls: [exactly], count: 1 }), rule({ rule: "h1_missing", level: "warning", urls: [tooLong], count: 1 })], fixed: [], fresh: [] }), broken: null }), null)[0],
    CAPTION.open,
  )!;
  assert.deepEqual(elementsOf(rows[1][4]).map((e) => e.type), ["link"]);
  assert.deepEqual(elementsOf(rows[2][4]).map((e) => e.type), ["text"]);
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
    assert.equal(rows[1][4].type, "raw_text");
    assert.equal(rows[1][4].text, "ดูตารางลิงก์เสีย");
  }
  const matrix = tableByCaption(withBroken, CAPTION.matrix)!;
  assert.equal(matrix[1][0].text, "หน้ามีลิงก์ไปหน้าเสีย");
  const without = auditBlockTiers(input({ week: w, broken: null }), null)[0];
  for (const caption of [CAPTION.open, CAPTION.fresh]) {
    const rows = tableByCaption(without, caption)!;
    assert.equal(rows[1][4].type, "rich_text");
    assert.equal(elementsOf(rows[1][4])[0].url, "https://example.com/p1");
  }
});

test("matrix: every rule once, ทั้งหมดตอนนี้ = ยังมีอยู่ + ใหม่สัปดาห์นี้", () => {
  const rows = tableByCaption(auditBlockTiers(input(), null)[0], CAPTION.matrix)!;
  const body = rows.slice(1);
  assert.equal(body.length, 4);
  for (const r of body) {
    assert.equal(r.length, 6);
    assert.equal(r[2].value, (r[3].value as number) + (r[4].value as number));
  }
  const by = (title: string) => body.find((r) => r[0].text === title)!.slice(2).map((c) => c.value);
  // now, still there, new this week, fixed
  assert.deepEqual(by("ไม่มี title หรือ title ว่าง"), [4, 3, 1, 0]);
  assert.deepEqual(by("ไม่มี meta description"), [5, 0, 5, 0]);
  assert.deepEqual(by("URL ที่ redirect (3XX)"), [4, 4, 0, 0]);
  assert.deepEqual(by("ไม่มี H1"), [0, 0, 0, 2]);
  // Errors first.
  assert.equal(body[0][1].text, "Error");
});

test("broken table: link, status, pages, new flag, advice; external URLs show the host", () => {
  const rows = tableByCaption(
    auditBlockTiers(input({ week: emptyWeek(), broken: report([target({ isNew: true }), target({ url: "https://other.org/x?y=1", httpStatus: 500 })]) }), null)[0],
    CAPTION.broken,
  )!;
  assert.deepEqual(rows[0].map((c) => c.text), ["ลิงก์เสีย", "สถานะ", "อยู่ในหน้า", "ใหม่", "แนะนำให้ทำ"]);
  assert.equal(rows[1][1].text, "404");
  assert.equal(rows[1][3].text, "ใหม่");
  assert.equal(rows[2][3].text, "-");
  assert.equal(elementsOf(rows[1][0])[0].text, "/gone");
  assert.equal(elementsOf(rows[2][0])[0].text, "other.org/x?y=1");
  assert.equal(elementsOf(rows[2][0])[0].url, "https://other.org/x?y=1");
  assert.equal(elementsOf(rows[1][2])[0].text, "/blog/post-1");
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
  assert.ok(mrkdwn(t1).includes("ไม่พบลิงก์เสีย"));
  assert.ok(!mrkdwn(t1b).includes("ไม่พบลิงก์เสีย"));
});

test("part 4 heading: open total with percent per level, or the no-problem text", () => {
  const text = mrkdwn(auditBlockTiers(input({ errors: 50, warnings: 50, notices: 0 }), null)[0]);
  assert.ok(text.includes("*4. รายงานทั้งหมด*\nปัญหาที่เปิดอยู่ตอนนี้ 100 รายการ: Errors 50 (50%) · Warnings 50 (50%) · Notices 0 (0%)"));
  const none = mrkdwn(auditBlockTiers(input({ errors: 0, warnings: 0, notices: 0 }), null)[0]);
  assert.ok(none.includes("ไม่พบปัญหาที่เปิดอยู่ตอนนี้"));
});

// ---------- tiers 2 and 3 ----------

test("tier 2 has the fields section, the text bars and no card", () => {
  const t2 = auditBlockTiers(input(), "https://mars.example.com")[1];
  assert.equal(find(t2, "section").filter((b) => b.fields).length, 1);
  const bars = sectionTexts(t2)[0];
  assert.match(bars, /^█+ ยังมีอยู่ 7\n█+ แก้แล้ว 2\n█+ ใหม่สัปดาห์นี้ 6$/);
});

test("tier 3: exactly one legacy table (the matrix as raw_text), no data table, broken links as text", () => {
  const t3 = auditBlockTiers(input(), "https://mars.example.com")[2];
  const json = JSON.stringify(t3);
  assert.equal(find(t3, "table").length, 1);
  assert.ok(!json.includes('"type":"data_table"'));
  assert.ok(!json.includes('"raw_number"'));
  const [rows] = tables(t3, "table");
  checkTable(rows, true);
  assert.deepEqual(rows[0].map((c) => c.text), ["ปัญหา", "ระดับ", "ทั้งหมดตอนนี้", "ยังมีอยู่", "ใหม่สัปดาห์นี้", "แก้แล้ว"]);
  const title = rows.slice(1).find((r) => r[0].text === "ไม่มี title หรือ title ว่าง")!;
  assert.deepEqual(title.slice(2).map((c) => c.text), ["4", "3", "1", "0"]);
  const broken = sectionTexts(t3).find((s) => s.startsWith("*ลิงก์เสีย (ต้องแก้ที่หน้าไหน)*"))!;
  assert.ok(broken, "broken links text section");
  assert.ok(broken.includes("1. `404` <https://example.com/gone|/gone> · อยู่ในหน้า <https://example.com/blog/post-1|/blog/post-1>"), broken);
});

test("tier 3 with rules and no broken links: matrix only, no broken links section", () => {
  const t3 = auditBlockTiers(input({ broken: null }), null)[2];
  assert.equal(find(t3, "table").length, 1);
  assert.ok(!sectionTexts(t3).some((s) => s.startsWith("*ลิงก์เสีย (")));
});

test("tier 3 without any rule but with broken links: the one table is the broken links table", () => {
  const t3 = auditBlockTiers(input({ week: emptyWeek(), broken: report([target()]) }), null)[2];
  const [rows] = tables(t3, "table");
  assert.equal(find(t3, "table").length, 1);
  assert.deepEqual(rows[0].map((c) => c.text), ["ลิงก์เสีย", "สถานะ", "อยู่ในหน้า", "ใหม่", "แนะนำให้ทำ"]);
  assert.ok(!sectionTexts(t3).some((s) => s.startsWith("*ลิงก์เสีย (")));
  checkTable(rows, true);
});

test("without any rule and any broken link no table is sent in any tier", () => {
  for (const t of auditBlockTiers(input({ week: emptyWeek(), broken: null }), null)) {
    assert.equal(find(t, "data_table").length + find(t, "table").length, 0);
  }
});

test("tables: header row of raw_text, equal width, no empty cell, in every tier", () => {
  for (const tiers of [auditBlockTiers(input(), null), brokenLinksBlockTiers(report([target()]), null)]) {
    for (const t of tables(tiers[0], "data_table")) checkTable(t, false);
    for (const t of tables(tiers[1], "data_table")) checkTable(t, false);
    for (const t of tables(tiers[2], "table")) checkTable(t, true);
  }
});

// ---------- fields, context, lengths ----------

test("figures: the fields of tiers 2 and 3, with the changes", () => {
  const fields = (o: Partial<AuditMessageInput>) => fieldsOf(auditBlockTiers(input(o), null)[1]);
  const base = fields({});
  assert.deepEqual(base, [
    "*Health score*\n87 (ขึ้น 2)",
    "*Errors*\n12 (เพิ่ม 3)",
    "*Warnings*\n40",
    "*Notices*\n8",
    "*ยังมีอยู่*\n7",
    "*แก้แล้ว*\n2",
    "*ใหม่สัปดาห์นี้*\n6",
    "*URL ที่ตรวจ*\n512",
    "*ลิงก์เสีย*\n1",
  ]);
  assert.ok(base.length <= 10);
  assert.deepEqual(fieldsOf(auditBlockTiers(input(), null)[2]), base);
  assert.equal(fields({ healthScore: 80, previousHealthScore: 85 })[0], "*Health score*\n80 (ลง 5)");
  assert.equal(fields({ healthScore: 85, previousHealthScore: 85 })[0], "*Health score*\n85 (เท่าเดิม)");
  assert.equal(fields({ healthScore: 85, previousHealthScore: null })[0], "*Health score*\n85");
  assert.equal(fields({ errors: 5, previousErrors: 9 })[1], "*Errors*\n5 (ลด 4)");
  assert.equal(fields({ errors: 1500, previousErrors: 1500 })[1], "*Errors*\n1,500");
  assert.equal(fields({ broken: null })[8], "*ลิงก์เสีย*\n0");
});

test("the layout fallback of tier 1 has the same fields", () => {
  const tiers = auditBlockTiers(input(), null);
  const layout = find(tiers[0], "layout")[0] as { fallback: SlackBlock[] };
  assert.deepEqual(fieldsOf(layout.fallback), fieldsOf(tiers[1]));
});

test("context: last block of every tier with the compare date, gone note, truncation, site URL and report link", () => {
  const tiers = auditBlockTiers(input({ week: week({ gone: 7 }), truncated: true }), "mars.example.com/");
  for (const t of tiers) {
    assert.equal(t[t.length - 1].type, "context");
    const texts = contextTexts(t);
    assert.ok(texts.length <= 10);
    assert.equal(texts[0], "สัปดาห์นี้ = เทียบกับการสแกนวันที่ 2026-12-07");
    assert.ok(texts[1].includes("7") && texts[1].includes("ไม่นับว่าแก้แล้ว"));
    assert.equal(texts[2], "สแกนไม่ครบทุกหน้า (ถึงจำนวนสูงสุดของการสแกน 1 รอบ)");
    assert.equal(texts[texts.length - 2], "https://example.com");
    assert.equal(texts[texts.length - 1], "<https://mars.example.com/website-monitor/links/m1|เปิดรายงานใน Mars>");
  }
});

test("context: no gone note, no truncation note, no report link when there is nothing to say", () => {
  // Every row lists all its URLs: nothing to explain.
  const listed = week({ open: [rule({ count: 3 })], fixed: [rule({ rule: "h1_missing", level: "warning", count: 1, urls: ["https://example.com/h"] })], fresh: [] });
  for (const t of auditBlockTiers(input({ week: listed }), null)) {
    assert.deepEqual(contextTexts(t), ["สัปดาห์นี้ = เทียบกับการสแกนวันที่ 2026-12-07", "https://example.com"]);
  }
  for (const t of auditBlockTiers(input({ week: emptyWeek(null) }), null)) {
    assert.equal(contextTexts(t)[0], "สแกนครั้งแรกของเว็บนี้ ทุกปัญหานับเป็นปัญหาใหม่");
  }
});

test("context: the site URL is escaped", () => {
  const tiers = auditBlockTiers(input({ monitor: { ...monitor, url: "https://example.com/?a=1&b=<2>" } }), null);
  for (const t of tiers) assert.ok(contextTexts(t).includes("https://example.com/?a=1&amp;b=&lt;2&gt;"));
});

test("no report link without appUrl", () => {
  assert.ok(!all(auditBlockTiers(input(), null)).includes("website-monitor"));
  assert.ok(!all(brokenLinksBlockTiers(report([target()]), null)).includes("website-monitor"));
  assert.ok(all(auditBlockTiers(input(), "https://mars.example.com")).includes("https://mars.example.com/website-monitor/links/m1|"));
});

test("length limits: header, cards, sections, chart titles", () => {
  const name = "N".repeat(400);
  for (const tiers of [
    auditBlockTiers(input({ monitor: { ...monitor, name } }), null),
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
    }
    const layout = find(tiers[0], "layout")[0] as { label: string; rows: { items: { block: { title: { text: string }; subtitle: { text: string } } }[] }[] };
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
  const tiers = auditBlockTiers(worstCase(), "https://mars.example.com");
  for (const t of [tiers[0], tiers[1]]) {
    const dts = tables(t, "data_table");
    assert.equal(dts.length, 5);
    let total = 0;
    for (const rows of dts) {
      total += tableChars(rows);
      checkTable(rows, false);
    }
    assert.ok(total <= 20000, `data table characters ${total}`);
    checkDataTableBlocks(t);
    const ctx = JSON.stringify(t[t.length - 1]);
    assert.ok(ctx.includes(`แสดง ${tableByCaption(t, CAPTION.open)!.length - 1} จาก 40 รายการ`), ctx);
    assert.ok(ctx.includes(`แสดง ${tableByCaption(t, CAPTION.fixed)!.length - 1} จาก 40 รายการ`), ctx);
    assert.ok(ctx.includes(`แสดง ${tableByCaption(t, CAPTION.fresh)!.length - 1} จาก 40 รายการ`), ctx);
    assert.ok(ctx.includes(`แสดง ${tableByCaption(t, CAPTION.matrix)!.length - 1} จาก 120 รายการ`), ctx);
    assert.ok(ctx.includes(`แสดง ${tableByCaption(t, CAPTION.broken)!.length - 1} จาก 60 รายการ`), ctx);
    assert.ok(tableByCaption(t, CAPTION.open)!.length - 1 < 40);
    assert.ok(contextTexts(t).length <= 10);
  }
});

test("worst case: the legacy table of tier 3 stays within 10,000 characters and the broken links text is cut by whole lines", () => {
  const t3 = auditBlockTiers(worstCase(), "https://mars.example.com")[2];
  const legacy = tables(t3, "table");
  assert.equal(legacy.length, 1);
  assert.ok(tableChars(legacy[0]) <= 10000, String(tableChars(legacy[0])));
  checkTable(legacy[0], true);
  assert.ok(JSON.stringify(t3[t3.length - 1]).includes(`แสดง ${legacy[0].length - 1} จาก 120 รายการ`));
  const text = sectionTexts(t3).find((s) => s.startsWith("*ลิงก์เสีย ("))!;
  assert.ok(text.length <= 3000, String(text.length));
  assert.ok(text.endsWith("… ดูทั้งหมดในรายงาน"));
  for (const l of text.split("\n")) assert.equal((l.match(/</g) ?? []).length, (l.match(/>/g) ?? []).length);
  for (const s of sectionTexts(t3)) assert.ok(s.length <= 3000);
});

test("worst case: block counts, headings and no tags in every tier", () => {
  const tiers = auditBlockTiers(worstCase(), "https://mars.example.com");
  for (const t of tiers) {
    assert.ok(t.length <= 50);
    assertHeadingsInOrder(mrkdwn(t));
  }
  const json = all(tiers);
  assert.ok(!json.includes("<@"));
  assert.ok(!json.includes("<!"));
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
  const tiers = auditBlockTiers(heaviestCase(), "https://mars.example.com");
  assert.ok(tiers.length === 3 || tiers.length === 4);
  for (const t of tiers.slice(0, -1)) {
    const dts = tables(t, "data_table");
    assert.equal(dts.length, 5);
    let total = 0;
    for (const rows of dts) total += tableChars(rows);
    assert.ok(total <= 20000, `data table characters ${total}`);
    checkDataTableBlocks(t);
    for (const caption of [CAPTION.open, CAPTION.fixed, CAPTION.fresh]) {
      for (const r of tableByCaption(t, caption)!.slice(1)) {
        assert.ok(elementsOf(r[r.length - 1]).filter((e) => e.type === "link").length >= 3);
      }
    }
    for (const r of tableByCaption(t, CAPTION.broken)!.slice(1)) assert.ok(elementsOf(r[2]).filter((e) => e.type === "link").length >= 3);
    const ctx = contextTexts(t).join("\n");
    assert.ok(ctx.includes(`แสดง ${tableByCaption(t, CAPTION.broken)!.length - 1} จาก 200 รายการ`), ctx);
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

test("broken links builder: 500 targets", () => {
  const targets = Array.from({ length: 500 }, (_, i) =>
    target({ url: long(i), inlinkCount: 3, sources: [1, 2, 3].map((n) => ({ url: long(n * 1000 + i), anchor: "a", area: "content" })) }),
  );
  const tiers = brokenLinksBlockTiers(report(targets), "https://mars.example.com");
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
  assert.ok(rows.length - 1 >= 80, String(rows.length - 1));
  assert.ok(tableChars(rows) <= 18500);
  checkTable(rows, false);
  assert.ok(JSON.stringify(find(tiers[0], "context")[0]).includes(`แสดง ${rows.length - 1} จาก 400 รายการ`));
});

test("broken links builder: every loaded page of a broken link is listed; the extra tier keeps 3 in a cell", () => {
  const pages = Array.from({ length: 50 }, (_, i) => ({ url: `https://example.com/p${i}`, anchor: "a", area: "content" }));
  const tiers = brokenLinksBlockTiers(report([target({ inlinkCount: 80, sources: pages })]), "https://mars.example.com");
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
  const listed = brokenLinksBlockTiers(report([target({ inlinkCount: 50, sources: pages })]), "https://mars.example.com");
  assert.ok(!all([listed[0], listed[1]]).includes("บางแถวแสดง URL ไม่ครบ"));
});

// ---------- broken links builder ----------

test("broken links builder: link first, status second", () => {
  for (const tiers of [brokenLinksBlockTiers(report([target({ isNew: true })]), null)]) {
    const [d] = tables(tiers[0], "data_table");
    assert.deepEqual(d[0].map((c) => c.text), ["ลิงก์เสีย", "สถานะ", "อยู่ในหน้า", "ใหม่", "แนะนำให้ทำ"]);
    assert.equal(elementsOf(d[1][0])[0].text, "/gone");
    assert.equal(d[1][1].text, "404");
    assert.equal(d[1][3].text, "ใหม่");
    const [legacy] = tables(tiers[2], "table");
    assert.deepEqual(legacy[0].map((c) => c.text), ["ลิงก์เสีย", "สถานะ", "อยู่ในหน้า", "ใหม่", "แนะนำให้ทำ"]);
    assert.equal(legacy[1][1].text, "404");
  }
});

test("broken links builder: figures, tiers and the report link", () => {
  const tiers = brokenLinksBlockTiers(report([target({ isNew: true })]), "https://mars.example.com/");
  assert.deepEqual(tiers[0].map((b) => b.type), ["header", "layout", "data_table", "context"]);
  assert.deepEqual(tiers[1].map((b) => b.type), ["header", "section", "data_table", "context"]);
  assert.deepEqual(tiers[2].map((b) => b.type), ["header", "section", "table", "context"]);
  assert.equal((tiers[0][0].text as { text: string }).text, "BROKEN LINKS · Shop <A&B>");
  assert.deepEqual((tiers[1][1].fields as { text: string }[]).map((f) => f.text), [
    "*ลิงก์เสีย*\n1",
    "*ใหม่*\n1",
    "*แก้แล้ว*\n0",
    "*หน้าที่ได้รับผล*\n2",
    "*หน้าที่สแกน*\n100",
  ]);
  const layout = tiers[0][1] as { rows: { items: unknown[] }[] };
  assert.deepEqual(layout.rows.map((r) => r.items.length), [3, 2]);
  const ctx = (find(tiers[0], "context")[0].elements as { text: string }[]).map((e) => e.text);
  assert.deepEqual(ctx, ["https://example.com", "<https://mars.example.com/website-monitor/m1|Open in Mars>"]);
  const t23 = JSON.stringify([tiers[1], tiers[2]]);
  for (const bad of ["layout", "card", "data_visualization"]) assert.ok(!t23.includes(`"type":"${bad}"`), bad);
  assert.ok(!JSON.stringify(tiers[2]).includes('"type":"data_table"'));
});

test("scan messages never tag anyone", () => {
  const mixed = [
    auditBlockTiers(input(), "https://mars.example.com"),
    auditBlockTiers(input({ week: emptyWeek(), broken: null }), null),
    brokenLinksBlockTiers(report([target({ isNew: true })]), "https://mars.example.com"),
  ];
  for (const tiers of mixed) assert.ok(!all(tiers).includes("<@"));
});
