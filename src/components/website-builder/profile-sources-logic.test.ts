import test from "node:test";
import assert from "node:assert/strict";
import type { ExtractedSource, ImportedItem, ImportSourceKind } from "@/lib/website-builder/profile-import/types";
import {
  MAX_LINKS, NOTES_MAX, URLS_MAX, appendNotes, combineSuggestions, draftPatchFromAnalysis, hasSuggestion, kindLabel,
  localDateString, mergeSourceUrls, needsReview, normalizeLink, parseLinkLines, pendingLinks, checkDesignImages, sourceNoteLine, unitLabel,
} from "./profile-sources-logic";

function src(over: Partial<ExtractedSource> = {}): ExtractedSource {
  return { kind: "docx", label: "brief.docx", url: null, text: "ข้อความ", truncated: false, units: 12, ...over };
}
function item(suggestions: Record<string, unknown>, source: Partial<ExtractedSource> = {}): ImportedItem {
  return { source: src(source), suggestions: { unknown: [], ...suggestions } as ImportedItem["suggestions"] };
}

test("kindLabel and unitLabel cover every kind", () => {
  const expected: Record<ImportSourceKind, [string, string]> = {
    docx: ["Word", "ย่อหน้า"], pptx: ["PowerPoint", "สไลด์"], xlsx: ["Excel", "แถว"], csv: ["CSV", "แถว"],
    google_doc: ["Google Docs", "ย่อหน้า"], google_sheet: ["Google Sheets", "แถว"],
    google_slides: ["Google Slides", "สไลด์"], web_page: ["หน้าเว็บ", "หน้า"],
  };
  for (const [kind, [k, u]] of Object.entries(expected)) {
    assert.equal(kindLabel(kind as ImportSourceKind), k);
    assert.equal(unitLabel(kind as ImportSourceKind), u);
  }
});

test("parseLinkLines splits, trims, de-duplicates and caps at 5", () => {
  assert.deepEqual(parseLinkLines(""), { urls: [], tooMany: false });
  assert.deepEqual(parseLinkLines("  https://a.com \n\n https://b.com  https://a.com\n"), { urls: ["https://a.com", "https://b.com"], tooMany: false });
  const r = parseLinkLines("1\n2\n3\n4\n5\n6\n7");
  assert.deepEqual(r.urls, ["1", "2", "3", "4", "5"]);
  assert.equal(r.tooMany, true);
  assert.equal(parseLinkLines("1 2 3 4 5").tooMany, false);
  assert.equal(MAX_LINKS, 5);
  // duplicates do not count towards "too many"
  assert.equal(parseLinkLines("a\na\na\na\na\na").tooMany, false);
});

test("combineSuggestions: first non-empty text, merged lists, unknown empty", () => {
  const out = combineSuggestions([
    item({ businessSummary: "  ", toneOfVoice: "สุภาพ", services: ["ออกแบบเว็บ", " SEO "], brandColors: [{ name: "น้ำเงิน", value: "#0A1B2C" }] }),
    item({ businessSummary: "สรุปจากไฟล์ที่สอง", toneOfVoice: "เป็นกันเอง", services: ["seo", "โฆษณา"], brandFonts: ["Kanit"], brandColors: [{ name: "x", value: "#0a1b2c" }, { name: "แดง", value: "#ff0000" }] }),
  ]);
  assert.equal(out.businessSummary, "สรุปจากไฟล์ที่สอง");
  assert.equal(out.toneOfVoice, "สุภาพ");
  assert.deepEqual(out.services, ["ออกแบบเว็บ", "SEO", "โฆษณา"]);
  assert.deepEqual(out.brandFonts, ["Kanit"]);
  assert.deepEqual(out.brandColors, [{ name: "น้ำเงิน", value: "#0A1B2C" }, { name: "แดง", value: "#ff0000" }]);
  assert.deepEqual(out.unknown, []);
  assert.equal("targetAudience" in out, false);
  assert.equal("sellingPoints" in out, false);
});

test("combineSuggestions caps lists and colours at 30", () => {
  const many = Array.from({ length: 45 }, (_, i) => `s${i}`);
  const colors = Array.from({ length: 45 }, (_, i) => ({ name: `c${i}`, value: `#${String(100000 + i)}` }));
  const out = combineSuggestions([item({ services: many, brandColors: colors })]);
  assert.equal(out.services?.length, 30);
  assert.equal(out.brandColors?.length, 30);
  assert.deepEqual(combineSuggestions([]), { unknown: [] });
});

test("hasSuggestion", () => {
  assert.equal(hasSuggestion({ unknown: [] }), false);
  assert.equal(hasSuggestion({ businessSummary: "   " }), false);
  assert.equal(hasSuggestion({ services: [] }), false);
  assert.equal(hasSuggestion({ services: ["a"] }), true);
  assert.equal(hasSuggestion({ toneOfVoice: "สุภาพ" }), true);
  assert.equal(hasSuggestion({ brandColors: [{ name: "a", value: "#fff" }] }), true);
});

test("draftPatchFromAnalysis keeps only ticked keys with a value", () => {
  const a = { businessSummary: "สรุป", services: ["a", "b"], brandColors: [{ name: "n", value: "#111111" }], toneOfVoice: "" };
  assert.deepEqual(draftPatchFromAnalysis(a, ["businessSummary", "brandColors", "toneOfVoice", "brandFonts"]), {
    businessSummary: "สรุป", brandColors: [{ name: "n", value: "#111111" }],
  });
  assert.deepEqual(draftPatchFromAnalysis(a, []), {});
  const p = draftPatchFromAnalysis(a, ["services"]);
  assert.deepEqual(p.services, ["a", "b"]);
  assert.notEqual(p.services, a.services);
});

test("sourceNoteLine", () => {
  assert.equal(sourceNoteLine(src(), "2026-11-29"), "[นำเข้า 2026-11-29] brief.docx (Word, 12 ย่อหน้า)");
  assert.equal(
    sourceNoteLine(src({ kind: "web_page", label: "example.com/about", units: 3 }), "2026-01-02"),
    "[นำเข้า 2026-01-02] example.com/about (หน้าเว็บ, 3 หน้า)",
  );
});

test("localDateString pads month and day", () => {
  assert.equal(localDateString(new Date(2026, 0, 5, 10)), "2026-01-05");
  assert.equal(localDateString(new Date(2026, 10, 29, 23, 59)), "2026-11-29");
});

test("appendNotes appends with a blank line and attaches full text under its line", () => {
  assert.deepEqual(appendNotes("", ["L1"], []), { value: "L1", cut: false });
  assert.deepEqual(appendNotes("โน้ตเดิม", ["L1", "L2"], []), { value: "โน้ตเดิม\n\nL1\n\nL2", cut: false });
  assert.deepEqual(appendNotes("เดิม", ["L1", "L2"], ["เนื้อหา 1", "เนื้อหา 2"]), {
    value: "เดิม\n\nL1\nเนื้อหา 1\n\nL2\nเนื้อหา 2", cut: false,
  });
});

test("appendNotes does not add a line twice", () => {
  const once = appendNotes("", ["L1"], ["เนื้อหา"]).value;
  const twice = appendNotes(once, ["L1"], ["เนื้อหา"]);
  assert.equal(twice.value, once);
  assert.equal(twice.cut, false);
  assert.equal(appendNotes("", ["L1", "L1"], []).value, "L1");
});

test("appendNotes never exceeds 60,000 and never shortens existing notes", () => {
  const existing = "ก".repeat(NOTES_MAX - 100);
  const r = appendNotes(existing, ["บรรทัด"], ["x".repeat(500)]);
  assert.ok(r.value.length <= NOTES_MAX);
  assert.ok(r.value.startsWith(existing));
  assert.equal(r.cut, true);
  assert.ok(r.value.includes("บรรทัด"));

  const full = "z".repeat(NOTES_MAX);
  const r2 = appendNotes(full, ["new line"], []);
  assert.equal(r2.value, full);
  assert.equal(r2.cut, true);

  // existing notes already over the limit stay untouched
  const over = "y".repeat(NOTES_MAX + 10);
  assert.equal(appendNotes(over, ["a"], []).value, over);

  // a short line survives even when the first full text eats the room
  const r3 = appendNotes("", ["A", "B"], ["t".repeat(NOTES_MAX * 2), "u"]);
  assert.ok(r3.value.length <= NOTES_MAX);
  assert.ok(r3.value.includes("\n\nB"));
  assert.equal(r3.cut, true);
});

test("appendNotes: exactly fitting is not a cut", () => {
  const existing = "a".repeat(NOTES_MAX - 4);
  assert.deepEqual(appendNotes(existing, ["L"], []), { value: `${existing}\n\nL`, cut: false });
});

test("mergeSourceUrls", () => {
  assert.deepEqual(mergeSourceUrls(["https://a.com"], [null, "", "https://b.com", "https://a.com", "ftp://x.com", "not a url", " http://c.com "]), [
    "https://a.com", "https://b.com", "http://c.com",
  ]);
  assert.deepEqual(mergeSourceUrls([], ["https://" + "a".repeat(300)]), []);
  assert.deepEqual(mergeSourceUrls([], ["https://" + "a".repeat(292)]).length, 1);
  const existing = Array.from({ length: 29 }, (_, i) => `https://e${i}.com`);
  const merged = mergeSourceUrls(existing, ["https://n1.com", "https://n2.com"]);
  assert.equal(merged.length, URLS_MAX);
  assert.equal(merged[0], "https://e0.com");
  assert.equal(merged[29], "https://n1.com");
});

test("needsReview positives", () => {
  assert.equal(needsReview("ดูเพิ่มเติมที่ https://example.com"), true);
  assert.equal(needsReview("เว็บ www.example.com"), true);
  assert.equal(needsReview("ติดต่อ info@example.com"), true);
  assert.equal(needsReview("โทร 081-234-5678"), true);
  assert.equal(needsReview("โทร 02 123 4567"), true);
  assert.equal(needsReview(["ปกติ", "โทร 0812345678"]), true);
  assert.equal(needsReview([{ name: "สี", value: "https://x.com" }]), true);
});

test("needsReview negatives", () => {
  assert.equal(needsReview(undefined), false);
  assert.equal(needsReview(""), false);
  assert.equal(needsReview("ออกแบบเว็บไซต์สำหรับธุรกิจขนาดเล็ก"), false);
  assert.equal(needsReview("ก่อตั้งปี 2015 มีลูกค้า 1200 ราย"), false);
  assert.equal(needsReview(["SEO", "โฆษณา"]), false);
  assert.equal(needsReview([{ name: "น้ำเงิน", value: "#0a1b2c" }]), false);
  assert.equal(needsReview("1234567"), false);
});

test("normalizeLink: trim, fragment, trailing slash, host case", () => {
  assert.equal(normalizeLink("  HTTPS://Shop.Example.COM/About/#top "), "https://shop.example.com/About");
  assert.equal(normalizeLink("https://shop.example/"), "https://shop.example");
  assert.equal(normalizeLink("https://shop.example/a?x=1"), "https://shop.example/a?x=1");
});

test("pendingLinks: links already read (by inputUrl or url) are not pending", () => {
  const items = [
    item({}, { kind: "web_page", url: "https://shop.example/final", inputUrl: "https://shop.example/" }),
    item({}, { kind: "google_doc", url: "https://docs.google.com/document/d/ID", inputUrl: "https://docs.google.com/document/d/ID/edit#heading=h.1" }),
    item({}),
  ];
  const text = "https://SHOP.example\nhttps://shop.example/final/\nhttps://docs.google.com/document/d/ID/edit\nhttps://docs.google.com/document/d/ID\nhttps://new.example/page";
  assert.deepEqual(pendingLinks(text, items), ["https://new.example/page"]);
  assert.deepEqual(pendingLinks("", items), []);
  assert.deepEqual(pendingLinks("https://a.example https://b.example", []), ["https://a.example", "https://b.example"]);
});

test("checkDesignImages: slice count and character limits", () => {
  const head = "data:image/jpeg;base64,";
  const mk = (n: number) => head + "A".repeat(n - head.length);
  assert.equal(checkDesignImages([], [mk(100), mk(100)]), null);
  assert.match(checkDesignImages([mk(100), mk(100), mk(100), mk(100)], [mk(100), mk(100)]) ?? "", /ไม่เกิน 5 ส่วน/);
  assert.match(checkDesignImages([], [mk(700_001)]) ?? "", /ใหญ่เกินไป/);
  assert.match(checkDesignImages([mk(700_000), mk(700_000), mk(700_000)], [mk(700_000), mk(700_000)]) ?? "", /ใหญ่เกินไป/);
  assert.equal(checkDesignImages([mk(700_000), mk(700_000)], [mk(700_000), mk(700_000)]), null);
});
