import test from "node:test";
import assert from "node:assert/strict";
import type { SlackBlock } from "../slack";
import type { AuditMessageInput, AuditMessageRule, AuditWeekReport } from "./audit-model";
import { AUDIT_RULES, AUDIT_RULE_BY_ID } from "./audit-types";
import { auditCauseOf } from "./audit-cause";
import { brokenAdvice, brokenCause } from "./labels";
import { auditBlockTiers, brokenLinksBlockTiers } from "./slack-blocks";
import { esc, type BrokenLinksReport, type MessageTarget } from "./message";

const monitor = { id: "m1", name: "Shop <A&B>", url: "https://example.com" };
const SINCE = new Date("2026-12-06T18:30:00Z");

const APP = "https://mars.example.com";
const REPORT = `${APP}/website-monitor/links/m1`;
const SINCE_LINE = "ปัญหาใหม่ / ปัญหาเดิม / แก้แล้ว = เทียบกับการสแกนวันที่ 2026-12-07";
const BROKEN_HEADER = ["Broken Link", "สถานะ", "อยู่ในหน้า", "ใหม่", "สาเหตุ", "แนะนำให้ทำ"];
const AUDIT_HEADER = ["กลุ่ม", "ปัญหา / ลิงก์", "ระดับ / จำนวน", "URL ที่พบ / อยู่ในหน้า"];
const AUDIT_CAPTION = "Broken Links และปัญหาแยกตามประเภทปัญหา";
const GROUP = { broken: "Broken Links", fresh: "ปัญหาใหม่", open: "ปัญหาเดิม", fixed: "ปัญหาที่ได้รับการแก้ไขแล้ว", all: "ปัญหาทั้งหมด" };
const GROUP_ORDER = [GROUP.broken, GROUP.fresh, GROUP.open, GROUP.fixed, GROUP.all];
const HEALTHY_LINE = ":white_check_mark: *เว็บปกติ ไม่มีปัญหาที่ต้องแก้*";
const NO_ROWS_TEXT = "ไม่พบ Broken Links และไม่พบปัญหา";
const SEE_BROKEN = "ดูแถวกลุ่ม Broken Links";
const TAG_MARKS = ["<@", "<!subteam", "<!channel", "<!here", "<!everyone"];
const AUDIT_TAG_MARKS = [...TAG_MARKS, "@channel", "@here"];
const WATCH_TITLE = "*ข้อควรระวัง: สาเหตุและแนะนำให้ทำ*";
const FORBIDDEN_BLOCKS = ["layout", "card", "data_visualization", "divider", "image", "actions"];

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

/** Nothing to fix: warnings and notices only. */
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

/** A site with nothing at all to list: no broken link, an empty week. */
function emptyInput(over: Partial<AuditMessageInput> = {}): AuditMessageInput {
  return input({ errors: 0, warnings: 0, notices: 0, broken: null, week: emptyWeek(), ...over });
}

/** Every URL of every row is loaded: one rule open with its 3 URLs, one broken link with its one page. */
function quietInput(over: Partial<AuditMessageInput> = {}): AuditMessageInput {
  return input({ week: week({ open: [rule()], fixed: [], fresh: [] }), ...over });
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

/** Characters of a cell, measured like the code does: the text, plus the URL of a link. */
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

function contextTexts(blocks: SlackBlock[]): string[] {
  const last = blocks[blocks.length - 1];
  assert.equal(last.type, "context");
  return (last.elements as { text: string }[]).map((e) => e.text);
}

type Layout = {
  label: string;
  is_label_visible: boolean;
  rows: { items: { block: { type: string; title: { text: string }; subtitle: { text: string } } }[] }[];
  fallback: SlackBlock[];
};
const layoutOf = (blocks: SlackBlock[]) => find(blocks, "layout")[0] as unknown as Layout;

const elementsOf = (cell: SlackBlock) => (cell.elements as { elements: { type: string; url?: string; text: string }[] }[])[0].elements;
const all = (tiers: SlackBlock[][]) => JSON.stringify(tiers);

// ---------- helpers of the site audit tests ----------

/** The text of a cell: the text of a plain cell, the text of every element of a rich text cell. */
function cellText(c: SlackBlock): string {
  if (c.type === "rich_text") return elementsOf(c).map((e) => e.text).join("");
  return String(c.text);
}

/** The data rows (without the header) of the one data table of a tier. */
function auditRows(tier: SlackBlock[]): SlackBlock[][] {
  const dts = tables(tier, "data_table");
  assert.equal(dts.length, 1, "exactly one data table");
  return dts[0].slice(1);
}

/** The data rows of the legacy table of a tier. */
function legacyRows(tier: SlackBlock[]): SlackBlock[][] {
  const ts = tables(tier, "table");
  assert.equal(ts.length, 1, "exactly one legacy table");
  return ts[0].slice(1);
}

const inGroup = (rows: SlackBlock[][], group: string) => rows.filter((r) => cellText(r[0]) === group);
const groupsOf = (rows: SlackBlock[][]) => rows.map((r) => cellText(r[0])).filter((g, i, a) => i === 0 || a[i - 1] !== g);
const linkUrls = (cell: SlackBlock) => elementsOf(cell).filter((e) => e.type === "link").map((e) => e.url);
/** The summary section of an audit tier (the third block): line 1 in words, line 2 the five totals. */
const summaryOf = (tier: SlackBlock[]) => (tier[2].text as { text: string }).text;
const leadOf = (tier: SlackBlock[]) => summaryOf(tier).split("\n")[0];
const totalsOf = (tier: SlackBlock[]) => summaryOf(tier).split("\n")[1];
/** The texts of the about line (the second block). */
const aboutOf = (tier: SlackBlock[]) => (tier[1].elements as { text: string }[]).map((e) => e.text);
/** The notes under the table: the elements of the second context block; none when there is no such block. */
function notesOf(tier: SlackBlock[]): string[] {
  const ctx = find(tier, "context");
  return ctx.length > 1 ? (ctx[1].elements as { text: string }[]).map((e) => e.text) : [];
}
/** The text of the details section (causes and what to do), null when the tier has none. */
function detailsOf(tier: SlackBlock[]): string | null {
  const texts = tier.filter((b) => b.type === "section").map((b) => String((b.text as { text: string }).text));
  return texts.find((x) => x.startsWith("*สาเหตุและแนะนำให้ทำ*") || x.startsWith(WATCH_TITLE)) ?? null;
}
const bulletsOf = (text: string | null): string[] => (text ? text.split("\n").filter((l) => l.startsWith("• ")) : []);
/** The text of the report-link section (the last block), null when the tier has none. */
function reportLinkOf(tier: SlackBlock[]): string | null {
  const last = tier[tier.length - 1];
  const text = last.type === "section" ? String((last.text as { text: string }).text) : "";
  return text.startsWith("→ ") ? text : null;
}
/** The bullet of one kind of broken link in the details section. */
function brokenBullet(status: string, n: number, httpStatus: number | null, error: string | null): string {
  return `• *Broken Links ${esc(status)}* (${n} ลิงก์): ${esc(brokenCause(httpStatus, error))} *แนะนำให้ทำ:* ${esc(brokenAdvice(httpStatus, error))}`;
}
/** The bullet of one rule that is open now in the details section. */
function ruleBullet(id: string, level: string, now: number): string {
  const def = AUDIT_RULE_BY_ID[id];
  return `• *${esc(def.title)}* (${level} · ${now.toLocaleString("en-US")} URL): ${esc(auditCauseOf(id) ?? "")} *แนะนำให้ทำ:* ${esc(def.fix ?? "")}`;
}
const tab = (name?: string) => (name ? `${REPORT}?issues=${name}` : REPORT);

/** Every kind of site the audit message is built for, with and without an app URL. */
function everyKind(): SlackBlock[][][] {
  const kinds = [input(), healthyInput(), emptyInput(), input({ week: emptyWeek(null), broken: null }), input({ truncated: true, week: week({ gone: 4 }) })];
  return kinds.flatMap((k) => [auditBlockTiers(k, APP), auditBlockTiers(k, null)]);
}

/** Every rule of the audit open once, with no broken link: far more bullets than the details section can list. */
function allRulesInput(over: Partial<AuditMessageInput> = {}): AuditMessageInput {
  const rules = AUDIT_RULES.map((def) => rule({ rule: def.id, level: def.level, count: 1, urls: ["https://example.com/a"] }));
  return input({ broken: null, week: week({ open: rules, fixed: [], fresh: [] }), ...over });
}

/** 120 broken links with 40 source pages each; 43 rules in open with 900 URLs each, 20 in fresh, 25 in fixed. */
function heavyInput(): AuditMessageInput {
  const levels = ["error", "warning", "notice"] as const;
  const rules = (part: string, n: number, base: number) =>
    Array.from({ length: n }, (_, i) =>
      rule({ rule: `${part}_rule_${i}`, level: levels[i % 3], count: 2000 - i, urls: Array.from({ length: 100 }, (_, k) => u390(base + i * 100 + k)) }),
    );
  const targets = Array.from({ length: 120 }, (_, i) =>
    target({
      url: long(i),
      inlinkCount: 900 - i,
      sources: Array.from({ length: 40 }, (_, k) => ({ url: u390(50000 + i * 40 + k), anchor: "a", area: "content" })),
    }),
  );
  return input({
    week: week({ open: rules("open", 43, 0), fresh: rules("fresh", 20, 10000), fixed: rules("fixed", 25, 20000), gone: 9 }),
    broken: report(targets),
    truncated: true,
  });
}

// ---------- site audit: shape of the message ----------

const BLOCKS_WITH_PROBLEMS = ["header", "context", "section", "data_table", "context", "section", "section"];

test("audit: a site with problems and a gone note has 7 blocks in every tier, in the new order", () => {
  const tiers = auditBlockTiers(input({ week: week({ gone: 4 }) }), APP);
  assert.equal(tiers.length, 2);
  assert.deepEqual(tiers[0].map((b) => b.type), BLOCKS_WITH_PROBLEMS);
  assert.deepEqual(tiers[1].map((b) => b.type), ["header", "context", "section", "table", "context", "section", "section"]);
  for (const t of tiers) {
    assert.ok(notesOf(t)[0].startsWith("อีก 4 รายการหายไป"));
    assert.ok(detailsOf(t) !== null);
    assert.equal(reportLinkOf(t), `→ <${REPORT}|เปิดรายงานใน Mars>`);
  }
});

test("audit: a healthy site with warnings and no notes has no notes block", () => {
  const quiet = healthyInput({ week: healthyWeek({ open: [rule({ rule: "redirect_3xx", level: "notice", count: 1, urls: ["https://example.com/r"] })], fixed: [], fresh: [] }) });
  const tiers = auditBlockTiers(quiet, APP);
  assert.equal(tiers.length, 2);
  assert.deepEqual(tiers[0].map((b) => b.type), ["header", "context", "section", "data_table", "section", "section"]);
  assert.deepEqual(tiers[1].map((b) => b.type), ["header", "context", "section", "table", "section", "section"]);
  for (const t of tiers) {
    assert.equal(find(t, "context").length, 1);
    assert.deepEqual(notesOf(t), []);
    assert.ok(leadOf(t).includes("Warning 9 · Notice 4"), leadOf(t));
    assert.ok(detailsOf(t)!.startsWith(WATCH_TITLE));
  }
});

test("audit: an empty audit is one tier of header, about line, summary, the nothing-found text and the report link", () => {
  const tiers = auditBlockTiers(emptyInput(), APP);
  assert.equal(tiers.length, 1);
  assert.deepEqual(tiers[0].map((b) => b.type), ["header", "context", "section", "section", "section"]);
  assert.equal((tiers[0][3].text as { text: string }).text, NO_ROWS_TEXT);
  assert.equal(reportLinkOf(tiers[0]), `→ <${REPORT}|เปิดรายงานใน Mars>`);
  assert.equal(detailsOf(tiers[0]), null);
  // Without an app URL there is no report link either.
  const bare = auditBlockTiers(emptyInput(), null);
  assert.equal(bare.length, 1);
  assert.deepEqual(bare[0].map((b) => b.type), ["header", "context", "section", "section"]);
});

test("audit: without an app URL there is no report-link section and the names are bold", () => {
  for (const app of [null, ""]) {
    const tiers = auditBlockTiers(input(), app);
    for (const t of tiers) {
      assert.equal(reportLinkOf(t), null);
      assert.ok(!all([t]).includes("เปิดรายงานใน Mars"));
      assert.ok(!all([t]).includes("?issues="));
      assert.ok(totalsOf(t).startsWith("*Broken Links* 1 · *ปัญหาใหม่* 6"), totalsOf(t));
    }
    // header, about, summary, table, notes (the hidden-URLs note has no link), details.
    assert.deepEqual(tiers[0].map((b) => b.type), ["header", "context", "section", "data_table", "context", "section"]);
  }
});

test("audit: every tier has the same header, about line, summary, details and report link", () => {
  const urls = Array.from({ length: 8 }, (_, i) => `https://example.com/page-${i}`);
  const tiers = auditBlockTiers(input({ week: week({ open: [rule({ count: 8, urls })] }) }), APP);
  assert.equal(tiers.length, 3);
  const detail = (t: SlackBlock[]) => t.find((b) => b.type === "section" && String((b.text as { text: string }).text).startsWith("*สาเหตุ"));
  for (const t of tiers) {
    for (const i of [0, 1, 2]) assert.deepEqual(t[i], tiers[0][i]);
    assert.deepEqual(detail(t), detail(tiers[0]));
    assert.deepEqual(t[t.length - 1], tiers[0][tiers[0].length - 1]);
    assert.ok(t.length <= 50);
  }
});

test("audit: exactly one table per tier and no layout, card, chart, divider, image or actions block", () => {
  for (const tiers of [...everyKind(), auditBlockTiers(heavyInput(), APP), auditBlockTiers(allRulesInput(), APP)]) {
    const json = all(tiers);
    for (const bad of FORBIDDEN_BLOCKS) assert.ok(!json.includes(`"type":"${bad}"`), bad);
    assert.ok(!json.includes('"fields"'));
    const noRows = tiers.length === 1 && tiers[0].every((b) => b.type !== "data_table" && b.type !== "table");
    for (const t of tiers) {
      assert.equal(find(t, "data_table").length + find(t, "table").length, noRows ? 0 : 1);
      assert.deepEqual(t.slice(0, 3).map((b) => b.type), ["header", "context", "section"]);
      assert.equal(t.filter((b) => b.type === "header").length, 1);
    }
  }
});

test("audit: a site with problems has the data table in the first tiers and the legacy table in the last tier", () => {
  const tiers = auditBlockTiers(input(), APP);
  for (const t of tiers.slice(0, -1)) {
    assert.equal(find(t, "data_table").length, 1);
    assert.equal(find(t, "table").length, 0);
  }
  const last = tiers[tiers.length - 1];
  assert.equal(find(last, "data_table").length, 0);
  assert.equal(tables(last, "table").length, 1);
});

test("audit: the header is plain text SITE AUDIT with the name of the monitor", () => {
  for (const tiers of everyKind()) {
    for (const t of tiers) {
      assert.equal(t[0].type, "header");
      assert.deepEqual(t[0].text, { type: "plain_text", text: "SITE AUDIT · Shop <A&B>", emoji: true });
    }
  }
});

test("audit: the message never tags anyone", () => {
  for (const tiers of [...everyKind(), auditBlockTiers(heavyInput(), APP), auditBlockTiers(allRulesInput(), APP), auditBlockTiers(allRulesInput(), null)]) {
    const json = all(tiers);
    for (const mark of AUDIT_TAG_MARKS) assert.ok(!json.includes(mark), mark);
    assert.ok(!json.includes("<!"));
  }
});

// ---------- site audit: the about line ----------

test("about: one element with the site URL and the compare date", () => {
  for (const tiers of [auditBlockTiers(input(), APP), auditBlockTiers(input(), null), auditBlockTiers(emptyInput(), APP)]) {
    for (const t of tiers) {
      assert.equal(t[1].type, "context");
      assert.deepEqual(t[1].elements, [{ type: "mrkdwn", text: `https://example.com · ${SINCE_LINE}` }]);
    }
  }
});

test("about: the first scan of a site says so instead of a compare date", () => {
  for (const t of auditBlockTiers(input({ week: week({ since: null }) }), null)) {
    assert.deepEqual(aboutOf(t), ["https://example.com · สแกนครั้งแรกของเว็บนี้ ทุกปัญหานับเป็นปัญหาใหม่"]);
  }
  assert.deepEqual(aboutOf(auditBlockTiers(emptyInput({ week: emptyWeek(null) }), null)[0]), ["https://example.com · สแกนครั้งแรกของเว็บนี้ ทุกปัญหานับเป็นปัญหาใหม่"]);
});

test("about: the site URL is escaped", () => {
  const tiers = auditBlockTiers(quietInput({ monitor: { ...monitor, url: "https://example.com/?a=1&b=<2>" } }), null);
  for (const t of tiers) assert.deepEqual(aboutOf(t), [`https://example.com/?a=1&amp;b=&lt;2&gt; · ${SINCE_LINE}`]);
});

// ---------- site audit: the summary ----------

test("summary: line 2 has the five totals in order, each name a link to its tab of the report", () => {
  // 1 broken link; 6 new; 7 already there; 2 fixed; 12 + 40 + 8 open now.
  const expected = [
    `<${tab()}|Broken Links> 1`,
    `<${tab("new")}|ปัญหาใหม่> 6`,
    `<${tab("existing")}|ปัญหาเดิม> 7`,
    `<${tab("fixed")}|ปัญหาที่ได้รับการแก้ไขแล้ว> 2`,
    `<${tab("all")}|ปัญหาทั้งหมด> 60`,
  ].join(" · ");
  for (const t of auditBlockTiers(input(), APP)) assert.equal(totalsOf(t), expected);
  // The app URL may come with a trailing slash or without the scheme.
  for (const app of [`${APP}/`, "mars.example.com/"]) for (const t of auditBlockTiers(input(), app)) assert.equal(totalsOf(t), expected);
});

test("summary: without an app URL the names are bold and there is no link", () => {
  const expected = "*Broken Links* 1 · *ปัญหาใหม่* 6 · *ปัญหาเดิม* 7 · *ปัญหาที่ได้รับการแก้ไขแล้ว* 2 · *ปัญหาทั้งหมด* 60";
  for (const app of [null, ""]) {
    for (const t of auditBlockTiers(input(), app)) {
      assert.equal(totalsOf(t), expected);
      assert.ok(!all([t]).includes("?issues="));
    }
  }
});

test("summary: the total of all problems is errors + warnings + notices of the input; thousands are separated", () => {
  const text = totalsOf(auditBlockTiers(input({ errors: 1000, warnings: 2000, notices: 3, week: week({ open: [rule({ count: 12345 })] }) }), null)[0]);
  assert.ok(text.endsWith("*ปัญหาทั้งหมด* 3,003"), text);
  assert.ok(text.includes("*ปัญหาเดิม* 12,345"), text);
  assert.ok(leadOf(auditBlockTiers(input({ errors: 1000 }), null)[0]).includes("*ปัญหาระดับ Error 1,000 รายการ*"));
});

test("summary: the Broken Links total is the number of broken links, 0 without any", () => {
  const two = report([target(), target({ url: "https://example.com/gone-2" })]);
  assert.ok(totalsOf(auditBlockTiers(input({ broken: two }), null)[0]).startsWith("*Broken Links* 2 · "));
  assert.ok(totalsOf(auditBlockTiers(input({ broken: null }), null)[0]).startsWith("*Broken Links* 0 · "));
  assert.ok(totalsOf(auditBlockTiers(input({ broken: report([]) }), null)[0]).startsWith("*Broken Links* 0 · "));
});

test("summary: a site with a broken link and an Error count says both, then the warnings and notices as something to watch", () => {
  for (const app of [APP, null]) {
    for (const t of auditBlockTiers(input(), app)) {
      assert.equal(leadOf(t), "ตอนนี้พบ *Broken Links 1 ลิงก์* และ *ปัญหาระดับ Error 12 รายการ* ที่ต้องแก้ ส่วน Warning 40 · Notice 8 เป็นข้อควรระวัง");
      assert.equal(summaryOf(t).split("\n").length, 2);
    }
  }
  const two = report([target(), target({ url: "https://example.com/gone-2" })]);
  assert.ok(leadOf(auditBlockTiers(input({ broken: two }), null)[0]).startsWith("ตอนนี้พบ *Broken Links 2 ลิงก์* และ "));
});

test("summary: without warnings and notices the line ends after what has to be fixed", () => {
  const plain = input({ warnings: 0, notices: 0 });
  for (const t of auditBlockTiers(plain, null)) assert.equal(leadOf(t), "ตอนนี้พบ *Broken Links 1 ลิงก์* และ *ปัญหาระดับ Error 12 รายการ* ที่ต้องแก้");
  // Only the one that is above 0.
  assert.ok(leadOf(auditBlockTiers(input({ notices: 0 }), null)[0]).endsWith(" ส่วน Warning 40 เป็นข้อควรระวัง"));
  assert.ok(leadOf(auditBlockTiers(input({ warnings: 0 }), null)[0]).endsWith(" ส่วน Notice 8 เป็นข้อควรระวัง"));
});

test("summary: only a broken link, or only Error problems, names only that part", () => {
  const onlyBroken = input({ errors: 0, warnings: 0, notices: 0 });
  assert.equal(leadOf(auditBlockTiers(onlyBroken, null)[0]), "ตอนนี้พบ *Broken Links 1 ลิงก์* ที่ต้องแก้");
  assert.equal(leadOf(auditBlockTiers(input({ errors: 0 }), null)[0]), "ตอนนี้พบ *Broken Links 1 ลิงก์* ที่ต้องแก้ ส่วน Warning 40 · Notice 8 เป็นข้อควรระวัง");
  const onlyErrors = input({ broken: null, warnings: 0, notices: 0 });
  assert.equal(leadOf(auditBlockTiers(onlyErrors, null)[0]), "ตอนนี้พบ *ปัญหาระดับ Error 12 รายการ* ที่ต้องแก้");
  assert.equal(leadOf(auditBlockTiers(input({ broken: null }), null)[0]), "ตอนนี้พบ *ปัญหาระดับ Error 12 รายการ* ที่ต้องแก้ ส่วน Warning 40 · Notice 8 เป็นข้อควรระวัง");
});

test("summary: neither a broken link nor an Error count, but an Error rule is open: only that something has to be fixed", () => {
  const w = healthyWeek({ open: [rule({ rule: "title_missing", level: "error", count: 1 })] });
  const n = healthyInput({ week: w });
  assert.equal(leadOf(auditBlockTiers(n, null)[0]), "ตอนนี้พบปัญหาที่ต้องแก้ ส่วน Warning 9 · Notice 4 เป็นข้อควรระวัง");
  assert.equal(leadOf(auditBlockTiers({ ...n, warnings: 0, notices: 0 }, null)[0]), "ตอนนี้พบปัญหาที่ต้องแก้");
});

test("summary: a healthy site says so, with Warning and Notice as something to watch only when above 0", () => {
  const lead = (over: Partial<AuditMessageInput>) => leadOf(auditBlockTiers(healthyInput(over), null)[0]);
  assert.equal(lead({}), `${HEALTHY_LINE} มีข้อควรระวัง Warning 9 · Notice 4`);
  assert.equal(lead({ notices: 0 }), `${HEALTHY_LINE} มีข้อควรระวัง Warning 9`);
  assert.equal(lead({ warnings: 0 }), `${HEALTHY_LINE} มีข้อควรระวัง Notice 4`);
  assert.equal(lead({ warnings: 0, notices: 0 }), HEALTHY_LINE);
  assert.equal(leadOf(auditBlockTiers(emptyInput(), APP)[0]), HEALTHY_LINE);
});

test("summary: the healthy line comes first only for a site with no Error problem and no broken link", () => {
  for (const t of auditBlockTiers(healthyInput(), null)) {
    const lines = summaryOf(t).split("\n");
    assert.equal(lines.length, 2);
    assert.ok(lines[0].startsWith(HEALTHY_LINE));
    assert.equal(lines[1], "*Broken Links* 0 · *ปัญหาใหม่* 2 · *ปัญหาเดิม* 9 · *ปัญหาที่ได้รับการแก้ไขแล้ว* 2 · *ปัญหาทั้งหมด* 13");
  }
  // A broken link, an Error count, or an open Error rule: not healthy.
  const notHealthy = [
    healthyInput({ broken: report([target()]) }),
    healthyInput({ errors: 1 }),
    healthyInput({ week: healthyWeek({ open: [rule({ rule: "title_missing", level: "error", count: 1 })] }) }),
    input(),
  ];
  for (const n of notHealthy) {
    for (const t of auditBlockTiers(n, null)) {
      assert.ok(!all([t]).includes("white_check_mark"), summaryOf(t));
      assert.ok(leadOf(t).startsWith("ตอนนี้พบ"), leadOf(t));
      assert.equal(summaryOf(t).split("\n").length, 2);
    }
  }
});

// ---------- site audit: the table ----------

test("table: caption, page size and the four header cells", () => {
  const [t1] = auditBlockTiers(input(), APP);
  const block = find(t1, "data_table")[0];
  assert.equal(block.caption, AUDIT_CAPTION);
  assert.equal(block.page_size, 10);
  const rows = block.rows as SlackBlock[][];
  assert.deepEqual(rows[0].map((c) => c.text), AUDIT_HEADER);
  assert.equal(AUDIT_HEADER.length, 4);
  for (const c of rows[0]) assert.equal(c.type, "raw_text");
  checkTable(rows, false);
  for (const r of rows) assert.equal(r.length, 4);
});

test("table: every row of every tier has exactly 4 cells and no cell is a number cell", () => {
  for (const tiers of [...everyKind(), auditBlockTiers(heavyInput(), APP), auditBlockTiers(allRulesInput(), null)]) {
    assert.ok(!all(tiers).includes("raw_number"));
    for (const t of tiers) {
      for (const type of ["data_table", "table"] as const) {
        for (const rows of tables(t, type)) for (const r of rows) assert.equal(r.length, 4);
      }
    }
  }
});

test("table: the groups come in the order Broken Links, new, already there, fixed, all problems, each row naming its group", () => {
  for (const t of auditBlockTiers(input(), null)) {
    const rows = t.some((b) => b.type === "table") ? legacyRows(t) : auditRows(t);
    assert.deepEqual(groupsOf(rows), GROUP_ORDER);
    // Row counts: 1 broken link, 2 new, 2 already there, 1 fixed, one per rule open now (title, description, redirect).
    assert.deepEqual(GROUP_ORDER.map((g) => inGroup(rows, g).length), [1, 2, 2, 1, 3]);
  }
});

test("table: a group with nothing in it has no row; the others keep their order", () => {
  const rows = auditRows(auditBlockTiers(input({ broken: null, week: week({ fresh: [], fixed: [] }) }), null)[0]);
  assert.deepEqual(groupsOf(rows), [GROUP.open, GROUP.all]);
  const brokenOnly = auditRows(auditBlockTiers(input({ errors: 0, warnings: 0, notices: 0, week: emptyWeek() }), null)[0]);
  assert.deepEqual(groupsOf(brokenOnly), [GROUP.broken]);
});

test("Broken Links row: link, status with how many pages hold it, and those pages as links", () => {
  const sources = [
    { url: "https://example.com/blog/post-1", anchor: "a", area: "content" },
    { url: "https://example.com/blog/post-2", anchor: "b", area: "content" },
  ];
  const rows = auditRows(auditBlockTiers(input({ week: emptyWeek(), broken: report([target({ inlinkCount: 2, sources })]) }), null)[0]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].length, 4);
  const [group, link, status, pages] = rows[0];
  assert.equal(cellText(group), GROUP.broken);
  assert.deepEqual(elementsOf(link), [{ type: "link", url: "https://example.com/gone", text: "/gone" }]);
  assert.deepEqual(status, { type: "raw_text", text: "404 · 2 หน้า" });
  assert.deepEqual(linkUrls(pages), sources.map((s) => s.url));
});

test("Broken Links row: a new link says so after the status; pages not loaded are counted; an external URL shows its host", () => {
  const rows = auditRows(
    auditBlockTiers(
      input({
        week: emptyWeek(),
        broken: report([target({ isNew: true, inlinkCount: 5, url: "https://other.example.org/x", httpStatus: null, error: "timeout" })]),
      }),
      null,
    )[0],
  );
  assert.equal(elementsOf(rows[0][1])[0].text, "other.example.org/x");
  assert.equal(rows[0][2].text, "หมดเวลา · ใหม่ · 5 หน้า");
  const els = elementsOf(rows[0][3]);
  assert.equal(els[els.length - 1].text, " และอีก 4 หน้า");
  const old = auditRows(auditBlockTiers(input({ week: emptyWeek(), broken: report([target({ isNew: false })]) }), null)[0]);
  assert.equal(old[0][2].text, "404 · 1 หน้า");
  assert.ok(!String(old[0][2].text).includes("ใหม่"));
  const fresh = auditRows(auditBlockTiers(input({ week: emptyWeek(), broken: report([target({ isNew: true })]) }), null)[0]);
  assert.equal(fresh[0][2].text, "404 · ใหม่ · 1 หน้า");
});

test("Broken Links row: the new ones and the ones on most pages come first", () => {
  const rows = auditRows(
    auditBlockTiers(
      input({
        week: emptyWeek(),
        broken: report([
          target({ url: "https://example.com/few", inlinkCount: 1 }),
          target({ url: "https://example.com/many", inlinkCount: 9 }),
          target({ url: "https://example.com/fresh", inlinkCount: 1, isNew: true }),
        ]),
      }),
      null,
    )[0],
  );
  assert.deepEqual(rows.map((r) => elementsOf(r[1])[0].text), ["/fresh", "/many", "/few"]);
});

test("Broken Links row: a link in the menu or footer of many pages is one fix in the template; no source page says so", () => {
  const menu = Array.from({ length: 12 }, (_, i) => ({ url: `https://example.com/p${i}`, anchor: "a", area: "menu" }));
  const rows = auditRows(auditBlockTiers(input({ week: emptyWeek(), broken: report([target({ inlinkCount: 12, sources: menu })]) }), null)[0]);
  assert.equal(rows[0][3].type, "raw_text");
  assert.equal(rows[0][3].text, "เมนู/ส่วนท้ายของเว็บ (12 หน้า) แก้ที่ template ครั้งเดียว");
  assert.equal(rows[0][2].text, "404 · 12 หน้า");
  const none = auditRows(auditBlockTiers(input({ week: emptyWeek(), broken: report([target({ sources: [] })]) }), null)[0]);
  assert.equal(none[0][3].type, "raw_text");
  assert.equal(none[0][3].text, "ไม่มีหน้าไหนลิงก์มา (พบจาก sitemap)");
});

test("new and already-there rows: group, title, level and URL count in one cell, URLs with the rest counted", () => {
  const rows = auditRows(auditBlockTiers(input(), null)[0]);
  const fresh = inGroup(rows, GROUP.fresh);
  // Same rule order as the week: description_missing (5, only 3 URLs loaded), then title_missing (1).
  const [d, t] = fresh;
  assert.equal(cellText(d[0]), GROUP.fresh);
  assert.equal(cellText(d[1]), AUDIT_RULE_BY_ID.description_missing.title);
  assert.deepEqual(d[2], { type: "raw_text", text: "Warning · 5 URL" });
  assert.deepEqual(linkUrls(d[3]), ["https://example.com/a", "https://example.com/b?x=1", "https://example.com/c"]);
  assert.equal(elementsOf(d[3]).pop()!.text, " และอีก 2");
  assert.equal(t[2].text, "Error · 1 URL");
  // All URLs of the rule are listed: no "และอีก".
  const open = inGroup(rows, GROUP.open);
  assert.equal(cellText(open[0][0]), GROUP.open);
  assert.equal(cellText(open[0][3]), "/a, /b?x=1, /c");
  assert.equal(open[0][2].text, "Error · 3 URL");
  assert.equal(open[1][2].text, "Notice · 4 URL");
  assert.equal(cellText(open[1][3]), "/r และอีก 3");
});

test("fixed rows: group, title, level and count in one cell, and the URLs", () => {
  const rows = auditRows(auditBlockTiers(input(), null)[0]);
  const [f] = inGroup(rows, GROUP.fixed);
  assert.equal(f.length, 4);
  assert.equal(cellText(f[0]), GROUP.fixed);
  assert.equal(cellText(f[1]), AUDIT_RULE_BY_ID.h1_missing.title);
  assert.equal(f[2].text, "Warning · 2 URL");
  assert.equal(cellText(f[3]), "/h และอีก 1");
});

test("the count in a level cell has thousands separators", () => {
  const w = week({ open: [rule({ count: 12345, urls: ["https://example.com/a"] })], fixed: [], fresh: [] });
  const rows = auditRows(auditBlockTiers(input({ broken: null, week: w }), null)[0]);
  assert.equal(inGroup(rows, GROUP.open)[0][2].text, "Error · 12,345 URL");
  assert.equal(inGroup(rows, GROUP.all)[0][2].text, "Error · 12,345 URL");
  assert.equal(cellText(inGroup(rows, GROUP.open)[0][3]), "/a และอีก 12,344");
});

test("a rule the code does not know shows its id and its own level as it is, '-' when no URL was loaded, and has no bullet", () => {
  const odd = rule({ rule: "no_such_rule", level: "warning", count: 2, urls: [] });
  const tier = auditBlockTiers(input({ broken: null, week: week({ open: [odd], fixed: [], fresh: [] }) }), null)[0];
  const rows = auditRows(tier);
  const [r] = inGroup(rows, GROUP.open);
  assert.equal(r[1].text, "no_such_rule");
  assert.equal(r[2].text, "Warning · 2 URL");
  assert.equal(r[3].text, "-");
  const [a] = inGroup(rows, GROUP.all);
  assert.equal(a[1].text, "no_such_rule");
  assert.equal(a[2].text, "Warning · 2 URL");
  checkTable(tables(tier, "data_table")[0], false);
  assert.equal(detailsOf(tier), null);
  // A level the code does not know shows as it is.
  const strange = rule({ rule: "no_such_rule", level: "critical" as AuditMessageRule["level"], count: 3, urls: [] });
  const rows2 = auditRows(auditBlockTiers(input({ broken: null, week: week({ open: [strange], fixed: [], fresh: [] }) }), null)[0]);
  assert.equal(inGroup(rows2, GROUP.open)[0][2].text, "critical · 3 URL");
  assert.equal(inGroup(rows2, GROUP.all)[0][2].text, "critical · 3 URL");
});

test("links_to_broken: with a broken report its rows say to see the Broken Links rows; without one they list their URLs", () => {
  const linking = rule({ rule: "links_to_broken", count: 2, urls: ["https://example.com/p1", "https://example.com/p2"] });
  const w = week({ open: [linking], fixed: [linking], fresh: [linking] });
  const withBroken = auditRows(auditBlockTiers(input({ week: w }), null)[0]);
  for (const g of [GROUP.fresh, GROUP.open]) {
    const [r] = inGroup(withBroken, g);
    assert.equal(cellText(r[1]), AUDIT_RULE_BY_ID.links_to_broken.title);
    assert.equal(r[2].text, "Error · 2 URL");
    assert.equal(r[3].type, "raw_text");
    assert.equal(r[3].text, SEE_BROKEN);
  }
  // A fixed one lists its URLs: those pages are not in the Broken Links rows any more.
  assert.deepEqual(linkUrls(inGroup(withBroken, GROUP.fixed)[0][3]), ["https://example.com/p1", "https://example.com/p2"]);
  const without = auditRows(auditBlockTiers(input({ week: w, broken: null }), null)[0]);
  for (const g of [GROUP.fresh, GROUP.open, GROUP.fixed]) {
    assert.deepEqual(linkUrls(inGroup(without, g)[0][3]), ["https://example.com/p1", "https://example.com/p2"]);
  }
  assert.ok(!JSON.stringify(without).includes(SEE_BROKEN));
});

test("all problems rows: one per rule open now, level and count of URLs open now, the split in the last cell", () => {
  // title_missing: 1 new + 3 already there; description_missing: 5 new; redirect_3xx: 4 already there; h1_missing: only fixed.
  const rows = auditRows(auditBlockTiers(input(), null)[0]);
  const all_ = inGroup(rows, GROUP.all);
  assert.equal(all_.length, 3);
  for (const r of all_) assert.equal(r.length, 4);
  assert.deepEqual(all_.map((r) => cellText(r[1])), [
    AUDIT_RULE_BY_ID.title_missing.title,
    AUDIT_RULE_BY_ID.description_missing.title,
    AUDIT_RULE_BY_ID.redirect_3xx.title,
  ]);
  assert.deepEqual(all_.map((r) => r[2]), [
    { type: "raw_text", text: "Error · 4 URL" },
    { type: "raw_text", text: "Warning · 5 URL" },
    { type: "raw_text", text: "Notice · 4 URL" },
  ]);
  assert.deepEqual(all_.map((r) => r[3].text), ["ใหม่ 1 · เดิม 3 · แก้แล้ว 0", "ใหม่ 5 · เดิม 0 · แก้แล้ว 0", "ใหม่ 0 · เดิม 4 · แก้แล้ว 0"]);
  // A rule that is only in fixed has no row in this group.
  assert.ok(!all_.some((r) => cellText(r[1]) === AUDIT_RULE_BY_ID.h1_missing.title));
});

test("all problems rows: a rule that is open and also has fixed URLs shows its fixed count", () => {
  const w = week({ open: [rule({ rule: "h1_missing", level: "warning", count: 2 })], fixed: [rule({ rule: "h1_missing", level: "warning", count: 6 })], fresh: [] });
  const [r] = inGroup(auditRows(auditBlockTiers(input({ broken: null, week: w }), null)[0]), GROUP.all);
  assert.equal(r[2].text, "Warning · 2 URL");
  assert.equal(r[3].text, "ใหม่ 0 · เดิม 2 · แก้แล้ว 6");
});

test("all problems rows: every rule of the audit open at once keeps one row each, none cut", () => {
  const tiers = auditBlockTiers(allRulesInput(), null);
  const rows = auditRows(tiers[0]);
  assert.equal(inGroup(rows, GROUP.open).length, AUDIT_RULES.length);
  assert.equal(inGroup(rows, GROUP.all).length, AUDIT_RULES.length);
  assert.ok(!notesOf(tiers[0]).join("\n").includes("แสดง"));
});

// ---------- site audit: nothing to list ----------

test("no row at all: no table, one tier, a section that says nothing was found", () => {
  for (const app of [APP, null]) {
    const tiers = auditBlockTiers(emptyInput(), app);
    assert.equal(tiers.length, 1);
    assert.equal((tiers[0][3].text as { text: string }).text, NO_ROWS_TEXT);
    assert.equal(tiers[0][3].type, "section");
    assert.ok(!all(tiers).includes('"type":"data_table"'));
    assert.ok(!all(tiers).includes('"type":"table"'));
    assert.deepEqual(notesOf(tiers[0]), []);
  }
  // The summary is still there: the healthy line and five zeros.
  assert.equal(summaryOf(auditBlockTiers(emptyInput(), null)[0]), `${HEALTHY_LINE}\n*Broken Links* 0 · *ปัญหาใหม่* 0 · *ปัญหาเดิม* 0 · *ปัญหาที่ได้รับการแก้ไขแล้ว* 0 · *ปัญหาทั้งหมด* 0`);
  // The first scan of a site, with nothing found, is the same.
  assert.equal(auditBlockTiers(emptyInput({ week: emptyWeek(null) }), null).length, 1);
  // A note of the scan still goes under it.
  const withNotes = auditBlockTiers(emptyInput({ truncated: true, week: { ...emptyWeek(), gone: 2 } }), null)[0];
  assert.deepEqual(withNotes.map((b) => b.type), ["header", "context", "section", "section", "context"]);
  assert.equal(notesOf(withNotes).length, 2);
});

// ---------- site audit: a site with nothing to fix ----------

test("healthy site: the healthy line, then the same table with its rows in the other groups", () => {
  for (const app of [APP, null]) {
    const tiers = auditBlockTiers(healthyInput(), app);
    for (const t of tiers) {
      assert.ok(leadOf(t).startsWith(HEALTHY_LINE));
      assert.ok(!all([t]).includes(":red_circle:"));
    }
    const rows = auditRows(tiers[0]);
    // No broken link; 1 new, 2 already there, 1 fixed; description_missing 7 (2 + 5) and redirect_3xx 4 open now.
    assert.deepEqual(groupsOf(rows), [GROUP.fresh, GROUP.open, GROUP.fixed, GROUP.all]);
    const [desc, redirect] = inGroup(rows, GROUP.all);
    assert.equal(desc.length, 4);
    assert.equal(desc[2].text, "Warning · 7 URL");
    assert.equal(desc[3].text, "ใหม่ 2 · เดิม 5 · แก้แล้ว 0");
    assert.equal(redirect[2].text, "Notice · 4 URL");
  }
});

// ---------- site audit: the details section ----------

test("details: the heading is the normal one for a site with something to fix and the watch one for a healthy site", () => {
  for (const t of auditBlockTiers(input(), APP)) assert.equal(detailsOf(t)!.split("\n")[0], "*สาเหตุและแนะนำให้ทำ*");
  for (const t of auditBlockTiers(healthyInput(), APP)) assert.equal(detailsOf(t)!.split("\n")[0], "*ข้อควรระวัง: สาเหตุและแนะนำให้ทำ*");
  // The same with no app URL.
  assert.equal(detailsOf(auditBlockTiers(input(), null)[0])!.split("\n")[0], "*สาเหตุและแนะนำให้ทำ*");
});

test("details: one Broken Links bullet per kind of failure with the number of links, then one bullet per rule open now in the order of the table", () => {
  const text = detailsOf(auditBlockTiers(input(), APP)[0])!;
  assert.deepEqual(text.split("\n"), [
    "*สาเหตุและแนะนำให้ทำ*",
    brokenBullet("404", 1, 404, null),
    ruleBullet("title_missing", "Error", 4),
    ruleBullet("description_missing", "Warning", 5),
    ruleBullet("redirect_3xx", "Notice", 4),
  ]);
});

test("details: two broken links with the same cause are one bullet with 2 links; a 404 and a timeout are two bullets", () => {
  const two = report([target({ url: "https://example.com/g1" }), target({ url: "https://example.com/g2" })]);
  const same = bulletsOf(detailsOf(auditBlockTiers(input({ week: emptyWeek(), broken: two }), null)[0]));
  assert.deepEqual(same, [brokenBullet("404", 2, 404, null)]);
  const mixed = report([
    target({ url: "https://example.com/g1", inlinkCount: 1 }),
    target({ url: "https://example.com/g2", inlinkCount: 5, httpStatus: null, error: "timeout" }),
    target({ url: "https://example.com/g3", inlinkCount: 2 }),
  ]);
  const bullets = bulletsOf(detailsOf(auditBlockTiers(input({ week: emptyWeek(), broken: mixed }), null)[0]));
  // The timeout has the most pages: it comes first.
  assert.deepEqual(bullets, [brokenBullet("หมดเวลา", 1, null, "timeout"), brokenBullet("404", 2, 404, null)]);
});

test("details: rule bullets follow the order of the rules (level, then most URLs) with level, count, cause and fix", () => {
  const w = week({
    open: [
      rule({ rule: "redirect_3xx", level: "notice", count: 30 }),
      rule({ rule: "h1_missing", level: "warning", count: 9 }),
      rule({ rule: "description_missing", level: "warning", count: 20 }),
      rule({ rule: "title_missing", level: "error", count: 1 }),
    ],
    fixed: [],
    fresh: [],
  });
  const bullets = bulletsOf(detailsOf(auditBlockTiers(input({ broken: null, week: w }), null)[0]));
  assert.deepEqual(bullets, [
    ruleBullet("title_missing", "Error", 1),
    ruleBullet("description_missing", "Warning", 20),
    ruleBullet("h1_missing", "Warning", 9),
    ruleBullet("redirect_3xx", "Notice", 30),
  ]);
  for (const b of bullets) {
    assert.ok(b.includes("*แนะนำให้ทำ:* "));
  }
});

test("details: the new and the already-there URLs of a rule count together in its bullet", () => {
  const w = week({ open: [rule({ rule: "h1_missing", level: "warning", count: 2 })], fixed: [], fresh: [rule({ rule: "h1_missing", level: "warning", count: 3 })] });
  assert.deepEqual(bulletsOf(detailsOf(auditBlockTiers(input({ broken: null, week: w }), null)[0])), [ruleBullet("h1_missing", "Warning", 5)]);
});

test("details: a rule that is only fixed has no bullet", () => {
  // h1_missing is only in fixed in the default week.
  for (const t of auditBlockTiers(input(), APP)) {
    const text = detailsOf(t)!;
    assert.ok(!text.includes(AUDIT_RULE_BY_ID.h1_missing.title));
    assert.equal(bulletsOf(text).length, 4);
  }
  const onlyFixed = input({ broken: null, errors: 0, warnings: 0, notices: 0, week: week({ open: [], fresh: [], fixed: [rule({ rule: "h1_missing", level: "warning", count: 2 })] }) });
  for (const t of auditBlockTiers(onlyFixed, APP)) {
    assert.equal(detailsOf(t), null);
    assert.ok(!all([t]).includes(AUDIT_RULE_BY_ID.h1_missing.fix ?? "no fix"));
  }
});

test("details: a healthy site lists what to watch, the warnings before the notices", () => {
  const text = detailsOf(auditBlockTiers(healthyInput(), APP)[0])!;
  assert.deepEqual(text.split("\n"), [
    "*ข้อควรระวัง: สาเหตุและแนะนำให้ทำ*",
    ruleBullet("description_missing", "Warning", 7),
    ruleBullet("redirect_3xx", "Notice", 4),
  ]);
});

test("details: there is no details section when nothing is open", () => {
  for (const app of [APP, null]) {
    for (const t of auditBlockTiers(emptyInput(), app)) assert.equal(detailsOf(t), null);
    const fixedOnly = input({ broken: null, errors: 0, warnings: 0, notices: 0, week: week({ open: [], fresh: [], fixed: [rule({ rule: "h1_missing", level: "warning", count: 2 })] }) });
    for (const t of auditBlockTiers(fixedOnly, app)) assert.equal(detailsOf(t), null);
  }
});

test("details: at most 8 bullets, whole bullets only, and a last line that counts the rest with a link to all problems", () => {
  const sixKinds = report([404, 410, 401, 403, 429, 500].map((s) => target({ url: `https://example.com/s${s}`, httpStatus: s })));
  const tiers = auditBlockTiers(allRulesInput({ broken: sixKinds }), APP);
  for (const t of tiers) {
    const lines = detailsOf(t)!.split("\n");
    // Heading, 8 bullets, the line with the rest: 6 kinds of broken link + 43 rules = 49 items, 41 left out.
    assert.equal(lines.length, 10);
    assert.equal(bulletsOf(lines.join("\n")).length, 8);
    assert.equal(lines[9], `และอีก ${AUDIT_RULES.length + 6 - 8} ข้อ ดูสาเหตุครบทุกข้อใน <${tab("all")}|ปัญหาทั้งหมด>`);
    assert.equal(lines[9], "และอีก 41 ข้อ ดูสาเหตุครบทุกข้อใน <" + tab("all") + "|ปัญหาทั้งหมด>");
    // The 6 kinds of broken link first, then the first rules of the table.
    for (const l of lines.slice(1, 7)) assert.ok(l.startsWith("• *Broken Links "), l);
    assert.equal(lines[7], ruleBullet("broken_css_js", "Error", 1));
    for (const l of lines.slice(1, 9)) assert.ok(l.includes(" *แนะนำให้ทำ:* ") && l.length > 40, l);
  }
});

test("details: the line with the rest has no link without an app URL", () => {
  for (const t of auditBlockTiers(allRulesInput(), null)) {
    const lines = detailsOf(t)!.split("\n");
    assert.equal(bulletsOf(lines.join("\n")).length, 8);
    assert.equal(lines[lines.length - 1], `และอีก ${AUDIT_RULES.length - 8} ข้อ ดูสาเหตุครบทุกข้อในรายงาน`);
    assert.ok(!lines.join("\n").includes("<http"));
  }
});

test("details: with 8 items or fewer there is no line with the rest", () => {
  const w = week({ open: AUDIT_RULES.slice(0, 7).map((d) => rule({ rule: d.id, level: d.level, count: 1 })), fixed: [], fresh: [] });
  const text = detailsOf(auditBlockTiers(input({ broken: report([target()]), week: w }), APP)[0])!;
  assert.equal(bulletsOf(text).length, 8);
  assert.ok(!text.includes("และอีก"));
});

test("details: the section never has more than 3,000 characters, bullets never more than 2,800", () => {
  const kinds = report([404, 410, 401, 403, 429, 500, 418].map((s) => target({ url: `https://example.com/s${s}`, httpStatus: s })));
  const inputs = [heavyInput(), allRulesInput(), allRulesInput({ broken: kinds }), input(), healthyInput()];
  for (const n of inputs) {
    for (const app of [APP, null]) {
      for (const t of auditBlockTiers(n, app)) {
        const text = detailsOf(t);
        if (text === null) continue;
        assert.ok(text.length <= 3000, `section ${text.length}`);
        const lines = text.split("\n");
        const body = lines.filter((l, i) => i === 0 || l.startsWith("• ")).join("\n");
        assert.ok(body.length <= 2800, `bullets ${body.length}`);
        assert.ok(bulletsOf(text).length <= 8);
        for (const b of find(t, "section")) assert.ok(String((b.text as { text: string }).text).length <= 3000);
      }
    }
  }
});

// ---------- site audit: the notes ----------

test("notes: no context block after the table when there is nothing to say", () => {
  for (const t of auditBlockTiers(quietInput(), APP)) {
    assert.equal(find(t, "context").length, 1);
    assert.deepEqual(notesOf(t), []);
    assert.equal(t[1].type, "context");
  }
  assert.deepEqual(auditBlockTiers(quietInput(), APP)[0].map((b) => b.type), ["header", "context", "section", "data_table", "section", "section"]);
});

test("notes: the gone line, the truncation note and the notes of the table, in that order", () => {
  const tiers = auditBlockTiers(input({ truncated: true, week: week({ gone: 4 }) }), APP);
  for (const t of tiers) {
    const notes = notesOf(t);
    assert.equal(notes[0], "อีก 4 รายการหายไปเพราะ URL ไม่ถูกสแกนอีก (ไม่นับว่าแก้แล้ว)");
    assert.equal(notes[1], "สแกนไม่ครบทุกหน้า (ถึงจำนวนสูงสุดของการสแกน 1 รอบ)");
    // Every tier, the legacy table too, says that some rows list fewer URLs than they stand for.
    assert.equal(notes.length, 3);
    assert.ok(notes[2].includes("บางแถวแสดง URL ไม่ครบ"), notes[2]);
    // The block after the table is the notes; the one in front of the table is the about line.
    assert.equal(find(t, "context").length, 2);
    const types = t.map((b) => b.type);
    assert.ok(types.lastIndexOf("context") > types.findIndex((x) => x === "data_table" || x === "table"));
  }
});

test("notes: only the gone line, only the truncation note", () => {
  for (const t of auditBlockTiers(quietInput({ week: week({ open: [rule()], fixed: [], fresh: [], gone: 4 }) }), APP)) {
    assert.deepEqual(notesOf(t), ["อีก 4 รายการหายไปเพราะ URL ไม่ถูกสแกนอีก (ไม่นับว่าแก้แล้ว)"]);
  }
  for (const t of auditBlockTiers(quietInput({ truncated: true }), APP)) {
    assert.deepEqual(notesOf(t), ["สแกนไม่ครบทุกหน้า (ถึงจำนวนสูงสุดของการสแกน 1 รอบ)"]);
  }
});

test("notes: the compare date, the site URL and the report link are not in the notes", () => {
  for (const t of auditBlockTiers(quietInput({ truncated: true, week: week({ open: [rule()], fixed: [], fresh: [], gone: 4 }) }), APP)) {
    const text = notesOf(t).join("\n");
    assert.ok(!text.includes(SINCE_LINE));
    assert.ok(!text.includes("https://example.com"));
    assert.ok(!text.includes("เปิดรายงานใน Mars"));
  }
});

test("notes: a note with the issues file when a rule stands for more URLs than were loaded; with the Broken Links file when a link has more pages", () => {
  // Rules: description_missing says 5 URLs and has 3. The broken link is on 1 page and the 1 page is loaded.
  const issues = notesOf(auditBlockTiers(input(), APP)[0]).join("\n");
  assert.ok(issues.includes("บางแถวแสดง URL ไม่ครบ"), issues);
  assert.ok(issues.includes("/audit/export?type=issues|"), issues);
  assert.ok(!issues.includes("type=broken-links"), issues);
  // Broken link on 30 pages, 1 loaded; every rule has all its URLs.
  const pages = notesOf(auditBlockTiers(quietInput({ broken: report([target({ inlinkCount: 30 })]) }), APP)[0]).join("\n");
  assert.ok(pages.includes("/audit/export?type=broken-links|"), pages);
  assert.ok(!pages.includes("type=issues"), pages);
  // Without an app URL the note has no link.
  const bare = notesOf(auditBlockTiers(input(), null)[0]).join("\n");
  assert.ok(bare.includes("บางแถวแสดง URL ไม่ครบ"));
  assert.ok(!bare.includes("export?type"));
  // Everything listed: no note.
  assert.ok(!all(auditBlockTiers(quietInput(), APP)).includes("บางแถวแสดง URL ไม่ครบ"));
});

// ---------- site audit: the report link ----------

test("report link: the last section is a link to the report, only with an app URL", () => {
  for (const app of [APP, `${APP}/`, "mars.example.com/"]) {
    for (const t of auditBlockTiers(input(), app)) {
      const last = t[t.length - 1];
      assert.equal(last.type, "section");
      assert.deepEqual(last.text, { type: "mrkdwn", text: `→ <${REPORT}|เปิดรายงานใน Mars>` });
    }
  }
  for (const app of [null, ""]) {
    for (const t of auditBlockTiers(input(), app)) assert.equal(reportLinkOf(t), null);
  }
});

// ---------- site audit: tiers ----------

test("tiers: with at most 3 URLs in every cell there are two tiers, the table and the legacy table", () => {
  const tiers = auditBlockTiers(input(), APP);
  assert.equal(tiers.length, 2);
  assert.equal(find(tiers[0], "data_table").length, 1);
  assert.equal(find(tiers[1], "table").length, 1);
});

test("tiers: a cell with more than 3 URLs adds a tier with at most 3 URLs in a cell and the rest counted", () => {
  const urls = Array.from({ length: 12 }, (_, i) => `https://example.com/page-${i}`);
  const pages = Array.from({ length: 9 }, (_, i) => ({ url: `https://example.com/src-${i}`, anchor: "a", area: "content" }));
  const tiers = auditBlockTiers(input({ week: week({ open: [rule({ count: 40, urls })], fixed: [], fresh: [] }), broken: report([target({ inlinkCount: 20, sources: pages })]) }), APP);
  assert.equal(tiers.length, 3);
  assert.deepEqual(tiers.map((t) => t[3].type), ["data_table", "data_table", "table"]);
  const full = auditRows(tiers[0]);
  assert.deepEqual(linkUrls(inGroup(full, GROUP.open)[0][3]), urls);
  assert.equal(elementsOf(inGroup(full, GROUP.open)[0][3]).pop()!.text, " และอีก 28");
  assert.deepEqual(linkUrls(inGroup(full, GROUP.broken)[0][3]), pages.map((p) => p.url));
  assert.equal(elementsOf(inGroup(full, GROUP.broken)[0][3]).pop()!.text, " และอีก 11 หน้า");
  const safe = auditRows(tiers[1]);
  assert.deepEqual(linkUrls(inGroup(safe, GROUP.open)[0][3]), urls.slice(0, 3));
  assert.equal(elementsOf(inGroup(safe, GROUP.open)[0][3]).pop()!.text, " และอีก 37");
  assert.deepEqual(linkUrls(inGroup(safe, GROUP.broken)[0][3]), pages.slice(0, 3).map((p) => p.url));
  assert.equal(elementsOf(inGroup(safe, GROUP.broken)[0][3]).pop()!.text, " และอีก 17 หน้า");
  // Same groups, same header, same caption in every tier.
  for (const t of tiers.slice(0, 2)) assert.equal(find(t, "data_table")[0].caption, AUDIT_CAPTION);
  assert.deepEqual(groupsOf(safe), groupsOf(full));
});

test("legacy table: the same rows as raw text, the same header and group order", () => {
  const tiers = auditBlockTiers(input(), APP);
  const last = tiers[tiers.length - 1];
  const [legacy] = tables(last, "table");
  assert.deepEqual(legacy[0].map((c) => c.text), AUDIT_HEADER);
  checkTable(legacy, true);
  const rows = legacy.slice(1);
  assert.deepEqual(groupsOf(rows), GROUP_ORDER);
  const data = auditRows(tiers[0]);
  assert.equal(rows.length, data.length);
  for (const r of rows) assert.equal(r.length, 4);
  assert.deepEqual(inGroup(rows, GROUP.broken)[0][2], { type: "raw_text", text: "404 · ใหม่ · 1 หน้า" });
  assert.deepEqual(inGroup(rows, GROUP.fresh)[0][2], { type: "raw_text", text: "Warning · 5 URL" });
  assert.equal(JSON.stringify(last).includes("raw_number"), false);
  for (let i = 0; i < rows.length; i++) {
    assert.equal(cellText(rows[i][1]), cellText(data[i][1]));
    assert.equal(cellText(rows[i][2]), cellText(data[i][2]));
  }
});

// ---------- site audit: cells ----------

test("a URL longer than 400 characters is written as text, not as a link; 400 is still a link", () => {
  const exactly = `https://example.com/${"a".repeat(380)}`;
  assert.equal(exactly.length, 400);
  const tooLong = `${exactly}b`;
  const w = week({ open: [rule({ urls: [exactly], count: 1 }), rule({ rule: "h1_missing", level: "warning", urls: [tooLong], count: 1 })], fixed: [], fresh: [] });
  const rows = inGroup(auditRows(auditBlockTiers(input({ week: w, broken: null }), null)[0]), GROUP.open);
  assert.deepEqual(elementsOf(rows[0][3]).map((e) => e.type), ["link"]);
  assert.deepEqual(elementsOf(rows[1][3]).map((e) => e.type), ["text"]);
  // A broken link and the page that holds it.
  const long400 = (c: string) => `https://example.com/${c.repeat(500)}`;
  const brokenRows = auditRows(
    auditBlockTiers(input({ week: emptyWeek(), broken: report([target({ url: long400("b"), sources: [{ url: long400("c"), anchor: null, area: "content" }] })]) }), null)[0],
  );
  assert.ok(elementsOf(brokenRows[0][1]).every((e) => e.type === "text"));
  assert.ok(elementsOf(brokenRows[0][3]).every((e) => e.type === "text"));
  assert.ok(!JSON.stringify(brokenRows).includes('"type":"link"'));
});

test("a URL that is not http(s) becomes plain text, not a link", () => {
  const w = week({ open: [rule({ urls: ["ftp://example.com/x"], count: 1 })], fixed: [], fresh: [] });
  const [row] = inGroup(auditRows(auditBlockTiers(input({ week: w, broken: null }), null)[0]), GROUP.open);
  assert.deepEqual(elementsOf(row[3]).map((e) => e.type), ["text"]);
});

test("a long cell text is cut to 300 characters; no cell is empty", () => {
  const w = week({ open: [rule({ rule: "x".repeat(500), urls: [] })], fixed: [], fresh: [] });
  const tiers = auditBlockTiers(input({ broken: null, week: w }), null);
  const rows = auditRows(tiers[0]);
  assert.equal(String(inGroup(rows, GROUP.open)[0][1].text).length, 300);
  assert.ok(String(inGroup(rows, GROUP.open)[0][1].text).endsWith("…"));
  checkTable(tables(tiers[0], "data_table")[0], false);
  checkTable(tables(tiers[tiers.length - 1], "table")[0], true);
});

// ---------- site audit: limits ----------

test("a very large audit: at most 150 data rows, 18,500 characters, 300 characters a cell, 50 blocks; every group keeps a row", () => {
  const big = heavyInput();
  const tiers = auditBlockTiers(big, APP);
  assert.ok(tiers.length >= 2);
  for (const t of tiers.slice(0, -1)) {
    assert.ok(t.length <= 50);
    const [rows] = tables(t, "data_table");
    assert.ok(rows.length - 1 <= 150, `rows ${rows.length - 1}`);
    assert.ok(tableChars(rows) <= 18500, `characters ${tableChars(rows)}`);
    checkTable(rows, false);
    for (const r of rows) assert.equal(r.length, 4);
    for (const r of rows) for (const c of r) if (c.type !== "rich_text") assert.ok(String(c.text).length <= 300);
    for (const g of GROUP_ORDER) assert.ok(inGroup(rows.slice(1), g).length >= 1, `group ${g} has no row`);
    assert.deepEqual(groupsOf(rows.slice(1)), GROUP_ORDER);
  }
  for (const t of tiers) assert.ok(t.length <= 7);
});

test("a very large audit: the notes say how many rows of each group are shown, and where every URL is", () => {
  const tiers = auditBlockTiers(heavyInput(), APP);
  const totals: Record<string, number> = { [GROUP.broken]: 120, [GROUP.fresh]: 20, [GROUP.open]: 43, [GROUP.fixed]: 25, [GROUP.all]: 63 };
  for (const t of tiers.slice(0, -1)) {
    const rows = auditRows(t);
    const notes = notesOf(t);
    // The gone line and the truncation note come first.
    assert.ok(notes[0].startsWith("อีก 9 รายการหายไป"), notes[0]);
    assert.ok(notes[1].startsWith("สแกนไม่ครบทุกหน้า"), notes[1]);
    const ctx = notes.join("\n");
    let cut = 0;
    for (const g of GROUP_ORDER) {
      const shown = inGroup(rows, g).length;
      if (shown < totals[g]) {
        cut++;
        assert.ok(ctx.includes(`${g}: แสดง ${shown} จาก ${totals[g]} รายการ ดูทั้งหมดในรายงาน`), `${g}: ${ctx}`);
      } else {
        assert.ok(!ctx.includes(`${g}: แสดง`), g);
      }
    }
    assert.ok(cut > 0, "this input cannot fit");
    assert.ok(ctx.includes("บางแถวแสดง URL ไม่ครบ"), ctx);
    assert.ok(ctx.includes("/audit/export?type=issues|"), ctx);
    assert.ok(ctx.includes("/audit/export?type=broken-links|"), ctx);
    assert.ok(ctx.includes("/api/website-monitor/links/m1/audit/export"), ctx);
  }
});

test("a very large audit: the legacy table has at most 30 data rows, the same header, rows of every group in the group order, and says what was cut", () => {
  const tiers = auditBlockTiers(heavyInput(), APP);
  const last = tiers[tiers.length - 1];
  assert.ok(last.length <= 50);
  const [legacy] = tables(last, "table");
  assert.ok(legacy.length - 1 <= 30, `rows ${legacy.length - 1}`);
  assert.ok(tableChars(legacy) <= 10000, `characters ${tableChars(legacy)}`);
  assert.deepEqual(legacy[0].map((c) => c.text), AUDIT_HEADER);
  checkTable(legacy, true);
  for (const r of legacy) assert.equal(r.length, 4);
  // A long first group does not leave the groups after it without a row.
  assert.deepEqual(groupsOf(legacy.slice(1)), GROUP_ORDER);
  assert.ok(notesOf(last).join("\n").includes(`ตาราง: แสดง ${legacy.length - 1} จาก `));
});

test("many short rows fill the room but never pass 150 data rows", () => {
  const targets = Array.from({ length: 400 }, (_, i) => target({ url: `https://example.com/g${i}`, inlinkCount: 1, sources: [{ url: `https://example.com/s${i}`, anchor: "a", area: "content" }] }));
  const rules = Array.from({ length: 300 }, (_, i) => rule({ rule: `open_rule_${i}`, level: "notice", count: 1, urls: [`https://example.com/o${i}`] }));
  const tiers = auditBlockTiers(input({ broken: report(targets), week: week({ open: rules, fixed: [], fresh: [] }) }), null);
  const [rows] = tables(tiers[0], "data_table");
  assert.ok(rows.length - 1 <= 150);
  assert.ok(rows.length - 1 >= 100, String(rows.length - 1));
  assert.ok(tableChars(rows) <= 18500);
  checkTable(rows, false);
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
    ...everyKind(),
    auditBlockTiers(heavyInput(), APP),
    brokenLinksBlockTiers(report([target({ isNew: true })]), APP),
  ];
  for (const tiers of mixed) {
    for (const mark of TAG_MARKS) assert.ok(!all(tiers).includes(mark), mark);
    assert.ok(!all(tiers).includes("<!"));
  }
});
