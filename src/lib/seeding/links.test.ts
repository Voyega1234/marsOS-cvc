import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_LINKS, cleanLinks, formatLinkLines, linkInText, linkUrl, linksOf, parseLinkLines, placeLink } from "./links";

const A = "https://example.com/guide?utm_source=pantip&utm_medium=seeding";
const HOME = "https://example.com";

test("linkUrl keeps a plain address exactly as typed and refuses the rest", () => {
  assert.equal(linkUrl(`  ${A} `), A);
  assert.equal(linkUrl("https://example.com/บทความ"), "https://example.com/บทความ");
  for (const bad of ["example.com", "javascript:alert(1)", "https://u:p@example.com", "https://a b.com", "https://localhost", "", null, 4, `https://example.com/${"x".repeat(600)}`]) {
    assert.equal(linkUrl(bad), null, String(bad));
  }
});

test("cleanLinks drops junk and duplicates and stops at the cap", () => {
  assert.deepEqual(cleanLinks([{ url: A, label: "  คู่มือ   เลือกซื้อ " }, { url: A }, { url: "ftp://x.co" }, null, "x"]), [{ url: A, label: "คู่มือ เลือกซื้อ" }]);
  assert.equal(cleanLinks(Array.from({ length: 30 }, (_, i) => ({ url: `${HOME}/${i}` }))).length, MAX_LINKS);
  assert.deepEqual(cleanLinks(undefined), []);
});

test("the form text goes both ways and names the lines it could not read", () => {
  const { links, bad } = parseLinkLines(`${A} | คู่มือ\n\n${HOME}\nexample.com | x`);
  assert.deepEqual(links, [{ url: A, label: "คู่มือ" }, { url: HOME, label: "" }]);
  assert.deepEqual(bad, ["example.com | x"]);
  assert.deepEqual(parseLinkLines(formatLinkLines(links)).links, links);
});

test("linksOf reads the links beside the weights and accepts old rows", () => {
  assert.deepEqual(linksOf({ rank: 1, comments: 1, competitor: 1, links: [{ url: HOME, label: "" }] }), [{ url: HOME, label: "" }]);
  assert.deepEqual(linksOf({ rank: 1 }), []);
  assert.deepEqual(linksOf(null), []);
});

test("linkInText finds the deepest project link", () => {
  const links = [{ url: HOME, label: "" }, { url: A, label: "" }];
  assert.equal(linkInText(`ดูที่ ${A} ครับ`, links), A);
  assert.equal(linkInText(`ดูที่ ${HOME} ครับ`, links), HOME);
  assert.equal(linkInText("ไม่มีลิงก์", links), null);
  assert.equal(linkInText(null, links), null);
});

test("placeLink puts the address once, apart from the Thai text around it", () => {
  const [h, o, b] = placeLink(
    [
      { tone: "helpful", text: "ข้อมูล [LINK] ล้วน" },
      { tone: "option", text: "อ่านต่อที่[LINK]ได้เลย [link]" },
      { tone: "brand", text: "ทีมงานเอง" },
    ],
    A,
  );
  assert.equal(h.text, "ข้อมูล ล้วน");
  assert.equal(o.text, `อ่านต่อที่ ${A} ได้เลย`);
  assert.equal(b.text, `ทีมงานเอง\n${A}`);
});

test("placeLink without a link only clears a stray mark", () => {
  assert.deepEqual(placeLink([{ tone: "brand", text: "ดูที่ [LINK]" }, { tone: "option", text: "ปกติ" }], null), [
    { tone: "brand", text: "ดูที่" },
    { tone: "option", text: "ปกติ" },
  ]);
});
