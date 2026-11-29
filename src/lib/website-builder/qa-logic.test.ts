/** Run: npx tsx src/lib/website-builder/qa-logic.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { EMPTY_QA } from "./deploy-types";
import {
  approvalBlocker, compareFacts, diffExcerpts, extractFacts, parseQaState, parseVisualReport, structuralPageOk,
} from "./qa-logic";

const MARSOS =
  '<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow">' +
  "<title>หน้าแรก</title><style>.x{color:red}</style></head><body>" +
  '<div data-elementor-type="wp-page" class="elementor"><h1>สวัสดี &amp; ยินดีต้อนรับ</h1><p>ข้อความ   แรก</p>' +
  '<h2>บริการ</h2><p>รายละเอียด<b>บริการ</b></p><img src="/a.png" alt="โลโก้"><script>var a=1;</script>' +
  '<a class="elementor-button elementor-button-link" href="/x"><span class="elementor-button-text">ติดต่อเรา</span></a>' +
  "<p>ท้ายหน้า</p></div></body></html>";

const WP = (inner: string, head = "") =>
  '<!DOCTYPE html><html><head><meta charset="utf-8">' + head + "<title>หน้าแรก | My Site</title></head><body>" +
  '<header><nav><a href="/">Home</a><h2>เมนูธีม</h2></nav></header><main>' + inner + "</main><footer>© theme footer</footer></body></html>";

const INNER =
  '<div data-elementor-type="wp-page" class="elementor"><h1>สวัสดี &#038; ยินดีต้อนรับ</h1><p>ข้อความ แรก</p>\n' +
  '<h2>บริการ</h2>\n<p>รายละเอียด <b>บริการ</b></p><img src="/a.png" alt="โลโก้" loading="lazy"><noscript><img src="/a.png" alt="x"></noscript>' +
  '<a class="elementor-button elementor-button-link" href="/x"><span class="elementor-button-text">ติดต่อเรา</span></a>' +
  "<p>ท้ายหน้า</p></div>";

test("extractFacts reads headings, text, images, buttons and head data", () => {
  const f = extractFacts(MARSOS, "body");
  assert.deepEqual(f.headings, [{ level: 1, text: "สวัสดี & ยินดีต้อนรับ" }, { level: 2, text: "บริการ" }]);
  assert.equal(f.text.indexOf("var a"), -1);
  assert.equal(f.text.indexOf("color:red"), -1);
  assert.deepEqual(f.images, { count: 1, alts: ["โลโก้"] });
  assert.deepEqual(f.buttons, ["ติดต่อเรา"]);
  assert.equal(f.title, "หน้าแรก");
  assert.match(f.robots, /noindex/);
});

test("the WordPress scope ignores the theme header and footer", () => {
  const f = extractFacts(WP(INNER), "elementor");
  assert.equal(f.headings.length, 2);
  assert.equal(f.text.indexOf("theme footer"), -1);
  assert.equal(f.images.count, 1);
  const noEl = extractFacts(WP("<p>x</p>"), "elementor");
  assert.equal(noEl.text, "x");
  const bodyOnly = extractFacts("<html><body><p>only body</p></body></html>", "elementor");
  assert.equal(bodyOnly.text, "only body");
});

test("compareFacts: an equal page passes every check; PREVIEW needs noindex", () => {
  const e = extractFacts(MARSOS, "body");
  const a = extractFacts(WP(INNER, '<meta name="robots" content="noindex, nofollow">'), "elementor");
  const checks = compareFacts(e, a, { kind: "PREVIEW", seo: { title: "หน้าแรก", metadesc: "" } });
  assert.deepEqual(checks.filter((c) => !c.ok), []);
  assert.deepEqual(checks.map((c) => c.key), ["h1", "headings", "text", "images", "buttons", "title", "noindex"]);
  assert.equal(structuralPageOk(checks, 200), true);
  assert.equal(structuralPageOk(checks, 404), false);
});

test("compareFacts: noindex rules for PREVIEW and FINAL", () => {
  const e = extractFacts(MARSOS, "body");
  const open = extractFacts(WP(INNER), "elementor");
  const find = (cs: ReturnType<typeof compareFacts>) => cs.find((c) => c.key === "noindex")!;
  assert.equal(find(compareFacts(e, open, { kind: "PREVIEW", seo: null })).ok, false);
  assert.equal(find(compareFacts(e, open, { kind: "FINAL", seo: null })).ok, true);
  assert.equal(find(compareFacts(e, open, { kind: "FINAL", seo: { noindex: true } })).ok, false);
  const closed = extractFacts(WP(INNER, '<meta name="robots" content="noindex">'), "elementor");
  assert.equal(find(compareFacts(e, closed, { kind: "FINAL", seo: null })).ok, false);
  assert.equal(find(compareFacts(e, closed, { kind: "FINAL", seo: { noindex: true } })).ok, true);
});

test("compareFacts: a changed heading fails with a short excerpt", () => {
  const e = extractFacts(MARSOS, "body");
  const changed = INNER.replace("<h2>บริการ</h2>", "<h2>บริการใหม่</h2>");
  const a = extractFacts(WP(changed, '<meta name="robots" content="noindex">'), "elementor");
  const checks = compareFacts(e, a, { kind: "PREVIEW", seo: null });
  const heads = checks.find((c) => c.key === "headings")!;
  assert.equal(heads.ok, false);
  assert.match(heads.actual, /บริการใหม่/);
  assert.ok(heads.expected.length <= 200 && heads.actual.length <= 200);
  assert.equal(checks.find((c) => c.key === "text")!.ok, false);
});

test("compareFacts: images, buttons, title, description", () => {
  const e = extractFacts(MARSOS, "body");
  const noImg = extractFacts(WP(INNER.replace(/<img[^>]*>/, "") .replace(/<noscript>.*?<\/noscript>/, ""), '<meta name="robots" content="noindex">'), "elementor");
  assert.equal(compareFacts(e, noImg, { kind: "PREVIEW", seo: null }).find((c) => c.key === "images")!.ok, false);
  const noBtn = extractFacts(WP(INNER.replace(/<a class.*?<\/a>/, ""), '<meta name="robots" content="noindex">'), "elementor");
  assert.equal(compareFacts(e, noBtn, { kind: "PREVIEW", seo: null }).find((c) => c.key === "buttons")!.ok, false);
  const a = extractFacts(WP(INNER, '<meta name="robots" content="noindex"><meta name="description" content="คำอธิบาย &amp; อื่น">'), "elementor");
  const ok = compareFacts(e, a, { kind: "PREVIEW", seo: { title: "หน้าแรก", metadesc: "คำอธิบาย & อื่น" } });
  assert.equal(ok.find((c) => c.key === "description")!.ok, true);
  const bad = compareFacts(e, a, { kind: "PREVIEW", seo: { title: "ชื่ออื่น", metadesc: "ต่างกัน" } });
  assert.equal(bad.find((c) => c.key === "title")!.ok, false);
  assert.equal(bad.find((c) => c.key === "description")!.ok, false);
});

test("diffExcerpts stays short for a long text", () => {
  const base = "ก".repeat(2000);
  const d = diffExcerpts(base + "X" + base, base + "Y" + base);
  assert.ok(d.a.length <= 170 && d.b.length <= 170);
  assert.ok(d.a.indexOf("X") >= 0 && d.b.indexOf("Y") >= 0);
});

const IDS = ["p1", "p2"];
function goodReport() {
  const shots = (r: number) => [1440, 768, 390].map((viewport) => ({ viewport, diffRatio: r, marsosHeight: 1000, wpHeight: 1010, note: null }));
  return {
    format: 1, ranAt: "2026-11-29T10:00:00.000Z", deploymentId: "d1", threshold: 0.05, ok: false,
    pages: [{ pageId: "p1", title: "A", shots: shots(0.01) }, { pageId: "p2", title: "B", shots: shots(0.02) }],
  };
}

test("parseVisualReport accepts a good report and recomputes ok", () => {
  const r = parseVisualReport(goodReport(), "d1", IDS);
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.report.ok, true);
    assert.equal(r.report.pages[0].shots.length, 3);
  }
  const lying = goodReport();
  lying.pages[0].shots[0].diffRatio = 0.5;
  const r2 = parseVisualReport({ ...lying, ok: true }, "d1", IDS);
  assert.ok(r2.ok && r2.report.ok === false);
  const missing = goodReport();
  missing.pages[1].shots.pop();
  const r3 = parseVisualReport({ ...missing, ok: true }, "d1", IDS);
  assert.ok(r3.ok && r3.report.ok === false);
  const nul = goodReport();
  (nul.pages[0].shots[1] as { diffRatio: number | null }).diffRatio = null;
  const r4 = parseVisualReport(nul, "d1", IDS);
  assert.ok(r4.ok && r4.report.ok === false);
});

test("parseVisualReport refuses bad input", () => {
  const bad = (mut: (r: ReturnType<typeof goodReport>) => unknown) => {
    const r = parseVisualReport(mut(goodReport()), "d1", IDS);
    assert.equal(r.ok, false);
  };
  assert.equal(parseVisualReport(null, "d1", IDS).ok, false);
  assert.equal(parseVisualReport(goodReport(), "other", IDS).ok, false);
  bad((r) => ({ ...r, format: 2 }));
  bad((r) => ({ ...r, threshold: 1.5 }));
  bad((r) => ({ ...r, threshold: "0.1" }));
  bad((r) => ({ ...r, ranAt: "not a date" }));
  bad((r) => { r.pages[0].pageId = "unknown"; return r; });
  bad((r) => { r.pages[1].pageId = "p1"; return r; });
  bad((r) => { (r.pages[0].shots[0] as { viewport: number }).viewport = 1024; return r; });
  bad((r) => { r.pages[0].shots[0].diffRatio = 1.2; return r; });
  bad((r) => { r.pages[0].shots[0].diffRatio = NaN; return r; });
  bad((r) => { r.pages[0].shots[1].viewport = 1440; return r; });
  bad((r) => ({ ...r, pages: new Array(201).fill(r.pages[0]) }));
});

test("parseVisualReport caps strings", () => {
  const r = goodReport();
  r.pages[0].title = "t".repeat(500);
  (r.pages[0].shots[0] as { note: string | null }).note = "n".repeat(900);
  const out = parseVisualReport(r, "d1", IDS);
  assert.ok(out.ok);
  if (out.ok) {
    assert.equal(out.report.pages[0].title.length, 200);
    assert.equal(out.report.pages[0].shots[0].note!.length, 300);
  }
});

test("parseQaState is lenient", () => {
  assert.deepEqual(parseQaState(""), EMPTY_QA);
  assert.deepEqual(parseQaState("{}"), EMPTY_QA);
  assert.deepEqual(parseQaState("not json"), EMPTY_QA);
  assert.deepEqual(parseQaState('{"structural":{"format":9}}'), EMPTY_QA);
  const s = parseQaState(JSON.stringify({
    structural: { format: 1, ranAt: "x", ok: true, pages: [] },
    approval: { approvedAt: "2026-11-29T00:00:00Z", approvedById: "u", approvedByName: "N", note: null },
  }));
  assert.equal(s.structural?.ok, true);
  assert.equal(s.approval?.approvedByName, "N");
  assert.equal(s.visual, null);
});

test("approvalBlocker", () => {
  const ok = { format: 1 as const, ranAt: "x", ok: true, pages: [] };
  assert.ok(approvalBlocker(EMPTY_QA, null));
  assert.ok(approvalBlocker({ ...EMPTY_QA, structural: { ...ok, ok: false } }, null));
  assert.equal(approvalBlocker({ ...EMPTY_QA, structural: ok }, null), null);
  const vis = { format: 1 as const, ranAt: "x", deploymentId: "d", threshold: 0.1, ok: false, pages: [] };
  assert.ok(approvalBlocker({ structural: ok, visual: vis, approval: null }, "  "));
  assert.equal(approvalBlocker({ structural: ok, visual: vis, approval: null }, "ยอมรับได้ เพราะฟอนต์ต่างกัน"), null);
});
