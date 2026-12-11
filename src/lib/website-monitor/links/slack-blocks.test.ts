import test from "node:test";
import assert from "node:assert/strict";
import type { SlackBlock } from "../slack";
import type { AuditMessageInput, AuditMessageRule } from "./audit-model";
import { auditBlockTiers, brokenLinksBlockTiers } from "./slack-blocks";
import type { BrokenLinksReport, MessageTarget } from "./message";

const monitor = { id: "m1", name: "Shop <A&B>", url: "https://example.com" };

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
    newByRule: [rule(), rule({ rule: "description_missing", level: "warning", count: 5 })],
    fixedIssues: 4,
    broken: report([target({ isNew: true })]),
    truncated: false,
    ...over,
  };
}

const long = (i: number) => `https://example.com/${"x".repeat(120)}-${i}`;

function find(blocks: SlackBlock[], type: string): SlackBlock[] {
  return blocks.filter((b) => b.type === type);
}

function tables(blocks: SlackBlock[], type: "data_table" | "table"): SlackBlock[][][] {
  return find(blocks, type).map((b) => b.rows as SlackBlock[][]);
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

const all = (tiers: SlackBlock[][]) => JSON.stringify(tiers);

test("both builders return three tiers", () => {
  assert.equal(auditBlockTiers(input(), "https://mars.example.com").length, 3);
  assert.equal(brokenLinksBlockTiers(report([target()]), "https://mars.example.com").length, 3);
});

test("audit tier 1: header, layout with fallback, pie, two data tables, context", () => {
  const [t1] = auditBlockTiers(input(), "https://mars.example.com");
  assert.deepEqual(
    t1.map((b) => b.type),
    ["header", "layout", "data_visualization", "data_table", "data_table", "context"],
  );
  assert.equal((t1[0].text as { text: string }).text, "SITE AUDIT · Shop <A&B>");
  const layout = t1[1] as { rows: { items: { block: SlackBlock }[] }[]; fallback: SlackBlock[]; label: string; is_label_visible: boolean };
  assert.equal(layout.rows.length, 2);
  assert.deepEqual(layout.rows.map((r) => r.items.length), [3, 3]);
  assert.equal(layout.label, "สรุปผล");
  assert.equal(layout.is_label_visible, false);
  assert.equal(layout.fallback.length, 1);
  assert.equal(layout.fallback[0].type, "section");
  const first = layout.rows[0].items[0].block as { title: { text: string }; subtitle: { text: string } };
  assert.equal(first.title.text, "87 (ขึ้น 2)");
  assert.equal(first.subtitle.text, "Health score");
  const pie = t1[2] as { title: string; chart: { type: string; segments: { label: string; value: number }[] } };
  assert.equal(pie.title, "สัดส่วนปัญหา");
  assert.deepEqual(pie.chart.segments, [
    { label: "Errors", value: 12 },
    { label: "Warnings", value: 40 },
    { label: "Notices", value: 8 },
  ]);
});

test("figures: score, errors change, counts", () => {
  const fields = (o: Partial<AuditMessageInput>) =>
    (auditBlockTiers(input(o), null)[1][1].fields as { text: string }[]).map((f) => f.text);
  const base = fields({});
  assert.deepEqual(base, [
    "*Health score*\n87 (ขึ้น 2)",
    "*Errors*\n12 (เพิ่ม 3)",
    "*Warnings*\n40",
    "*Notices*\n8",
    "*URL ที่ตรวจ*\n512",
    "*ลิงก์เสีย*\n1",
  ]);
  assert.equal(fields({ healthScore: 80, previousHealthScore: 85 })[0], "*Health score*\n80 (ลง 5)");
  assert.equal(fields({ healthScore: 85, previousHealthScore: 85 })[0], "*Health score*\n85 (เท่าเดิม)");
  assert.equal(fields({ healthScore: 85, previousHealthScore: null })[0], "*Health score*\n85");
  assert.equal(fields({ errors: 5, previousErrors: 9 })[1], "*Errors*\n5 (ลด 4)");
  assert.equal(fields({ errors: 1500, previousErrors: 1500 })[1], "*Errors*\n1,500");
  assert.equal(fields({ broken: null })[5], "*ลิงก์เสีย*\n0");
});

test("tier 2 has fields and no layout, card or chart; tier 3 has exactly one legacy table", () => {
  const tiers = auditBlockTiers(input(), "https://mars.example.com");
  const t2 = JSON.stringify(tiers[1]);
  for (const bad of ['"layout"', '"card"', '"data_visualization"']) assert.ok(!t2.includes(`"type":${bad}`), bad);
  assert.equal(find(tiers[1], "section").length, 1);
  assert.equal(find(tiers[1], "data_table").length, 2);
  const t3 = tiers[2];
  const t3json = JSON.stringify(t3);
  assert.equal(find(t3, "table").length, 1);
  for (const bad of ["data_table", "layout", "data_visualization", "card"]) assert.ok(!t3json.includes(`"type":"${bad}"`), bad);
  // Issues table plus the broken links as one text section.
  assert.equal(find(t3, "section").length, 2);
  const text = (find(t3, "section")[1].text as { text: string }).text;
  assert.ok(text.includes("1. `404` <https://example.com/gone|/gone> · อยู่ในหน้า <https://example.com/blog/post-1|/blog/post-1>"), text);
});

test("tables: header row of raw_text, equal width, no empty cell", () => {
  for (const tiers of [auditBlockTiers(input(), null), brokenLinksBlockTiers(report([target()]), null)]) {
    for (const t of tables(tiers[0], "data_table")) checkTable(t, false);
    for (const t of tables(tiers[1], "data_table")) checkTable(t, false);
    for (const t of tables(tiers[2], "table")) checkTable(t, true);
  }
  // Empty example list and missing fix give "-".
  const odd = auditBlockTiers(input({ newByRule: [rule({ rule: "no_such_rule", urls: [] })], broken: null }), null);
  const rows = tables(odd[0], "data_table")[0];
  assert.equal((rows[1][1] as { text: string }).text, "no_such_rule");
  assert.equal((rows[1][3] as { text: string }).text, "-");
  assert.equal((rows[1][4] as { text: string }).text, "-");
  checkTable(rows, false);
});

test("issues row: level, title, number, fix and up to 3 example links with the rest counted", () => {
  const rows = tables(auditBlockTiers(input({ newByRule: [rule({ count: 9 })], broken: null }), null)[0], "data_table")[0];
  assert.deepEqual(rows[0].map((c) => c.text), ["ระดับ", "ปัญหา", "จำนวน URL", "แนะนำให้ทำ", "ตัวอย่าง URL"]);
  const row = rows[1];
  assert.equal(row[0].text, "Error");
  assert.equal(row[2].type, "raw_number");
  assert.equal(row[2].value, 9);
  assert.equal(row[2].text, "9");
  const els = (row[4].elements as { elements: { type: string; url?: string; text: string }[] }[])[0].elements;
  assert.deepEqual(
    els.map((e) => e.type),
    ["link", "text", "link", "text", "link", "text"],
  );
  assert.equal(els[0].url, "https://example.com/a");
  assert.equal(els[0].text, "/a");
  assert.equal(els[5].text, " และอีก 6");
});

test("a URL that is not http(s) becomes plain text, not a link", () => {
  const rows = tables(auditBlockTiers(input({ newByRule: [rule({ urls: ["ftp://example.com/x"], count: 1 })], broken: null }), null)[0], "data_table")[0];
  const els = (rows[1][4].elements as { elements: { type: string }[] }[])[0].elements;
  assert.deepEqual(els.map((e) => e.type), ["text"]);
});

test("links_to_broken is left out when broken targets exist, kept when they do not", () => {
  const linking = rule({ rule: "links_to_broken", count: 2 });
  const withBroken = auditBlockTiers(input({ newByRule: [linking] }), null);
  assert.equal(tables(withBroken[0], "data_table").length, 1);
  assert.equal((tables(withBroken[0], "data_table")[0][0][0] as { text: string }).text, "สถานะ");
  const without = auditBlockTiers(input({ newByRule: [linking], broken: null }), null);
  const rows = tables(without[0], "data_table")[0];
  assert.equal(rows[0][0].text, "ระดับ");
  assert.equal(rows[1][2].value, 2);
});

test("broken table: status, link, pages, new flag, advice; external URLs show the host", () => {
  const rows = tables(
    auditBlockTiers(
      input({ newByRule: [], broken: report([target({ isNew: true }), target({ url: "https://other.org/x?y=1", httpStatus: 500 })]) }),
      null,
    )[0],
    "data_table",
  )[0];
  assert.deepEqual(rows[0].map((c) => c.text), ["สถานะ", "ลิงก์เสีย", "อยู่ในหน้า", "ใหม่", "แนะนำให้ทำ"]);
  assert.equal(rows[1][0].text, "404");
  assert.equal(rows[1][3].text, "ใหม่");
  assert.equal(rows[2][3].text, "-");
  const link = (cell: SlackBlock) => (cell.elements as { elements: { type: string; url: string; text: string }[] }[])[0].elements[0];
  assert.equal(link(rows[1][1]).text, "/gone");
  assert.equal(link(rows[2][1]).text, "other.org/x?y=1");
  assert.equal(link(rows[2][1]).url, "https://other.org/x?y=1");
  assert.equal(link(rows[1][2]).text, "/blog/post-1");
});

test("broken table: more pages than shown, template wording, no source", () => {
  const many = Array.from({ length: 5 }, (_, i) => ({ url: `https://example.com/p${i}`, anchor: "a", area: "content" }));
  const menu = Array.from({ length: 12 }, (_, i) => ({ url: `https://example.com/m${i}`, anchor: "Old", area: i % 2 ? "menu" : "footer" }));
  const rows = tables(
    auditBlockTiers(
      input({
        newByRule: [],
        broken: report([
          target({ url: "https://example.com/a", inlinkCount: 7, sources: many }),
          target({ url: "https://example.com/b", inlinkCount: 12, sources: menu }),
          target({ url: "https://example.com/c", inlinkCount: 0, sources: [{ url: "", anchor: null, area: "none" }] }),
        ]),
      }),
      null,
    )[0],
    "data_table",
  )[0];
  const by = (path: string) => rows.slice(1).find((r) => (r[1].elements as { elements: { text: string }[] }[])[0].elements[0].text === path)!;
  const els = (by("/a")[2].elements as { elements: { type: string; text: string }[] }[])[0].elements;
  assert.equal(els.filter((e) => e.type === "link").length, 3);
  assert.equal(els[els.length - 1].text, " และอีก 4 หน้า");
  assert.equal(by("/b")[2].type, "raw_text");
  assert.equal(by("/b")[2].text, "เมนู/ส่วนท้ายของเว็บ (12 หน้า) แก้ที่ template ครั้งเดียว");
  assert.equal(by("/c")[2].text, "ไม่มีหน้าไหนลิงก์มา (พบจาก sitemap)");
  // Below the threshold the pages are listed one by one.
  const few = tables(
    auditBlockTiers(input({ newByRule: [], broken: report([target({ inlinkCount: 9, sources: menu.slice(0, 9) })]) }), null)[0],
    "data_table",
  )[0];
  assert.equal(few[1][2].type, "rich_text");
});

test("nothing new: a text section instead of tables, in every tier", () => {
  for (const [errors, text] of [
    [12, "ไม่พบปัญหาใหม่ในรอบนี้ ยังมี Errors 12 รายการที่ยังไม่ได้แก้"],
    [0, "ไม่พบปัญหาใหม่ในรอบนี้ ไม่พบปัญหาระดับ Error"],
  ] as const) {
    const tiers = auditBlockTiers(input({ newByRule: [], broken: null, errors, previousErrors: errors }), null);
    for (const t of tiers) {
      const sections = find(t, "section").filter((b) => b.text);
      assert.equal(sections.length, 1);
      assert.equal((sections[0].text as { text: string }).text, text);
      assert.equal(find(t, "data_table").length + find(t, "table").length, 0);
    }
  }
});

test("pie chart needs at least two non-zero levels", () => {
  const types = (o: Partial<AuditMessageInput>) => auditBlockTiers(input(o), null)[0].map((b) => b.type);
  assert.ok(!types({ errors: 5, warnings: 0, notices: 0 }).includes("data_visualization"));
  assert.ok(!types({ errors: 0, warnings: 0, notices: 0 }).includes("data_visualization"));
  assert.ok(types({ errors: 0, warnings: 3, notices: 2 }).includes("data_visualization"));
  const pie = auditBlockTiers(input({ errors: 0, warnings: 3, notices: 2 }), null)[0].find((b) => b.type === "data_visualization") as {
    chart: { segments: { label: string }[] };
  };
  assert.deepEqual(pie.chart.segments.map((s) => s.label), ["Warnings", "Notices"]);
});

test("context: fixed count, truncated, site url escaped, report link", () => {
  const ctx = (tiers: SlackBlock[][]) => (find(tiers[0], "context")[0].elements as { type: string; text: string }[]).map((e) => e.text);
  const full = ctx(auditBlockTiers(input({ truncated: true }), "mars.example.com/"));
  assert.deepEqual(full, [
    "แก้แล้วรอบนี้ 4 รายการ",
    "สแกนไม่ครบทุกหน้า (ถึงจำนวนสูงสุดของการสแกน 1 รอบ)",
    "https://example.com",
    "<https://mars.example.com/website-monitor/links/m1|เปิดรายงานใน Mars>",
  ]);
  const bare = ctx(auditBlockTiers(input({ fixedIssues: 0 }), null));
  assert.deepEqual(bare, ["https://example.com"]);
  const escaped = auditBlockTiers(input({ fixedIssues: 0, monitor: { ...monitor, url: "https://example.com/?a=1&b=<2>" } }), null);
  assert.equal(ctx(escaped)[0], "https://example.com/?a=1&amp;b=&lt;2&gt;");
});

test("no report link without appUrl", () => {
  assert.ok(!all(auditBlockTiers(input(), null)).includes("website-monitor"));
  assert.ok(!all(brokenLinksBlockTiers(report([target()]), null)).includes("website-monitor"));
  assert.ok(all(auditBlockTiers(input(), "https://mars.example.com")).includes("https://mars.example.com/website-monitor/links/m1|"));
});

test("500 rules and 500 targets with long URLs stay inside the budgets and say what was cut", () => {
  const rules = Array.from({ length: 500 }, (_, i) =>
    rule({ rule: i % 2 ? "title_missing" : "description_missing", level: i % 2 ? "error" : "warning", count: 900 - i, urls: [long(i), long(i + 1), long(i + 2)] }),
  );
  const targets = Array.from({ length: 500 }, (_, i) =>
    target({
      url: long(i),
      inlinkCount: 500 - i,
      sources: [1, 2, 3].map((n) => ({ url: long(n * 1000 + i), anchor: "a", area: "content" })),
    }),
  );
  const tiers = auditBlockTiers(input({ newByRule: rules, broken: report(targets) }), "https://mars.example.com");
  const [dIssues, dBroken] = tables(tiers[0], "data_table");
  assert.ok(tableChars(dIssues) <= 8000, String(tableChars(dIssues)));
  assert.ok(dIssues.length - 1 <= 30);
  assert.ok(tableChars(dBroken) <= 9000, String(tableChars(dBroken)));
  assert.ok(dBroken.length - 1 <= 40);
  checkTable(dIssues, false);
  checkTable(dBroken, false);
  const ctx1 = JSON.stringify(find(tiers[0], "context")[0]);
  assert.ok(ctx1.includes(`ปัญหาใหม่: แสดง ${dIssues.length - 1} จาก 500 รายการ ดูทั้งหมดในรายงาน`), ctx1);
  assert.ok(ctx1.includes(`ลิงก์เสีย: แสดง ${dBroken.length - 1} จาก 500 รายการ ดูทั้งหมดในรายงาน`), ctx1);
  const [legacy] = tables(tiers[2], "table");
  assert.ok(tableChars(legacy) <= 9000, String(tableChars(legacy)));
  assert.ok(legacy.length - 1 <= 30);
  checkTable(legacy, true);
  assert.ok(JSON.stringify(find(tiers[2], "context")[0]).includes("แสดง"));
  // The broken links text of tier 3 is cut by whole lines.
  const text = (find(tiers[2], "section")[1].text as { text: string }).text;
  assert.ok(text.length <= 2800, String(text.length));
  assert.ok(text.endsWith("… ดูทั้งหมดในรายงาน"));
  for (const l of text.split("\n")) assert.equal((l.match(/</g) ?? []).length, (l.match(/>/g) ?? []).length);
});

test("broken links builder: 500 targets", () => {
  const targets = Array.from({ length: 500 }, (_, i) =>
    target({ url: long(i), inlinkCount: 3, sources: [1, 2, 3].map((n) => ({ url: long(n * 1000 + i), anchor: "a", area: "content" })) }),
  );
  const tiers = brokenLinksBlockTiers(report(targets), "https://mars.example.com");
  const [rows] = tables(tiers[0], "data_table");
  assert.ok(tableChars(rows) <= 9000);
  assert.ok(rows.length - 1 <= 40);
  checkTable(rows, false);
  const [legacy] = tables(tiers[2], "table");
  assert.ok(tableChars(legacy) <= 9000);
  assert.ok(legacy.length - 1 <= 30);
  checkTable(legacy, true);
  for (const t of [tiers[0], tiers[1]]) assert.ok(JSON.stringify(find(t, "context")[0]).includes("ดูทั้งหมดในรายงาน"));
  assert.ok(JSON.stringify(find(tiers[2], "context")[0]).includes("ดูทั้งหมดในรายงาน"));
});

test("a single row is kept even when it alone is over the budget", () => {
  const huge = "https://example.com/" + "y".repeat(1990);
  const rows = tables(
    auditBlockTiers(input({ newByRule: [rule({ urls: [huge, huge, huge] })], broken: null }), null)[0],
    "data_table",
  )[0];
  assert.equal(rows.length, 2);
  checkTable(rows, false);
});

test("length limits: header, labels, cards", () => {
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
  const pie = find(auditBlockTiers(input(), null)[0], "data_visualization")[0] as { title: string; chart: { segments: { label: string; value: number }[] } };
  assert.ok(pie.title.length <= 50);
  for (const s of pie.chart.segments) {
    assert.ok(s.label.length <= 20);
    assert.ok(s.value > 0);
  }
});

test("a long cell text is cut to 300 characters", () => {
  const detail = target({ error: "x".repeat(10), httpStatus: null });
  const rows = tables(brokenLinksBlockTiers(report([detail]), null)[0], "data_table")[0];
  for (const c of rows[1]) if (c.type === "raw_text") assert.ok(String(c.text).length <= 300);
  const longRule = auditBlockTiers(input({ newByRule: [rule({ rule: "r".repeat(500) })], broken: null }), null);
  assert.equal(String(tables(longRule[0], "data_table")[0][1][1].text).length, 300);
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
    auditBlockTiers(input({ newByRule: [], broken: null }), null),
    brokenLinksBlockTiers(report([target({ isNew: true })]), "https://mars.example.com"),
  ];
  for (const tiers of mixed) assert.ok(!all(tiers).includes("<@"));
});
