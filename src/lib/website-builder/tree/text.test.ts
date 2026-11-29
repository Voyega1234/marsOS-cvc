/** Run: npx tsx src/lib/website-builder/tree/text.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { findTextViolations, isAllowedUrl, sanitizeText } from "./text";

test("inline: allowed tags and attributes are clean", () => {
  assert.deepEqual(findTextViolations("Hello <strong>world</strong><br>ok <em>x</em>", "inline"), []);
  assert.deepEqual(findTextViolations('<a href="https://example.com/a?b=1&amp;c=2" target="_blank">link</a>', "inline"), []);
  assert.deepEqual(findTextViolations('<a href="/contact">c</a> <a href="#top">t</a> <a href="mailto:a@b.co">m</a> <a href="tel:+66123">p</a>', "inline"), []);
  assert.deepEqual(findTextViolations("เว็บไซต์ที่ลูกค้าแก้เองได้ 1 < 2", "inline"), []);
});

test("inline: forbidden tags, attributes and structure are violations", () => {
  const bad = [
    "<script>alert(1)</script>",
    "<p>paragraph</p>", // block tag is rich only
    '<span onclick="x()">a</span>',
    '<span class="a">a</span>',
    '<span style="color:red">a</span>',
    '<span id="a">a</span>',
    '<span data-x="1">a</span>',
    '<img src="x">',
    "<iframe src=x></iframe>",
    "<!-- note -->",
    "<strong>unclosed",
    "</em>",
    "<strong><em>cross</strong></em>",
    "<br/>x<span/>",
    "<a href=\"x\" rel=\"nofollow\">a</a>",
    '<a href="x" target="_self">a</a>',
    "a\u0000b",
    "<h1>x</h1>",
  ];
  for (const html of bad) assert.notDeepEqual(findTextViolations(html, "inline"), [], html);
});

test("urls: javascript:, data:, vbscript:, entity tricks, whitespace and protocol-relative are rejected", () => {
  const bad = [
    "javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html;base64,AAA", "vbscript:x", "java\tscript:alert(1)",
    " javascript:alert(1)", "//evil.example.com", "ftp://example.com", "https:/x", "", "https://exa mple.com",
  ];
  for (const url of bad) assert.equal(isAllowedUrl(url), false, JSON.stringify(url));
  assert.equal(isAllowedUrl("&#106;avascript:alert(1)", true), false);
  assert.equal(isAllowedUrl("javascript&colon;alert(1)", true), false);
  assert.equal(isAllowedUrl("https://example.com/a?x=1&amp;y=2", true), true);
  for (const url of ["https://example.com", "http://example.com/a", "/a/b", "a/b", "#x", "mailto:a@b.co", "tel:+6612"]) {
    assert.equal(isAllowedUrl(url), true, url);
  }
});

test("rich: p, lists and h3/h4 are allowed; h1/h2 are never allowed", () => {
  assert.deepEqual(findTextViolations("<p>a</p><ul><li>b</li></ul><blockquote>q</blockquote><h3>t</h3><h4>u</h4>", "rich"), []);
  assert.notDeepEqual(findTextViolations("<h2>x</h2>", "rich"), []);
  assert.notDeepEqual(findTextViolations("<h1>x</h1>", "rich"), []);
  assert.notDeepEqual(findTextViolations("<table><tr><td>x</td></tr></table>", "rich"), []);
});

test("plain: any tag-like markup is a violation, a bare < is not", () => {
  assert.deepEqual(findTextViolations("5 < 6 & 7 > 3", "plain"), []);
  assert.notDeepEqual(findTextViolations("<b>x</b>", "plain"), []);
});

test("sanitizeText: removes what is not allowed and reports it", () => {
  const r = sanitizeText('<p onclick="x()">Hi <script>alert(1)</script><strong>there</strong></p>', "inline");
  assert.equal(r.value, "Hi <strong>there</strong>");
  assert.ok(r.removed.includes("tag:p"));
  assert.ok(r.removed.includes("tag:script"));
  assert.deepEqual(sanitizeText("<p onclick=x>a</p>", "rich"), { value: "<p>a</p>", removed: ["attr:onclick"] });
});

test("sanitizeText: unsafe links are unwrapped, safe ones kept, target kept only as _blank", () => {
  assert.equal(sanitizeText('<a href="javascript:alert(1)">x</a>', "inline").value, "x");
  assert.equal(sanitizeText('<a href="https://a.co" target="_blank" class="c">x</a>', "inline").value, '<a href="https://a.co" target="_blank">x</a>');
  assert.equal(sanitizeText('<a href="https://a.co" target="_top">x</a>', "inline").value, '<a href="https://a.co">x</a>');
});

test("sanitizeText: comments, unclosed and stray tags are fixed; plain drops all tags", () => {
  assert.equal(sanitizeText("a<!-- c -->b", "inline").value, "ab");
  assert.equal(sanitizeText("<strong>a", "inline").value, "<strong>a</strong>");
  assert.equal(sanitizeText("a</em>b", "inline").value, "ab");
  assert.equal(sanitizeText("<b>bold</b> text", "plain").value, "bold text");
  assert.equal(sanitizeText("<h2>x</h2>", "rich").value, "x");
});

test("sanitizeText output always passes findTextViolations", () => {
  const samples = [
    '<p onclick="x()">a<script>b</script></p>', "<<script>script>alert(1)<</script>/script>", "<a href=javascript:x>y</a>",
    "<b><i>x</b></i>", "<img src=x onerror=alert(1)>", "text <unclosed", '<a href="x" href="y">d</a>', "<svg><script>1</script></svg>ok",
  ];
  for (const cls of ["plain", "inline", "rich"] as const) {
    for (const s of samples) {
      const once = sanitizeText(s, cls).value;
      assert.deepEqual(findTextViolations(once, cls), [], `${cls}: ${s} -> ${once}`);
      assert.equal(sanitizeText(once, cls).value, once, `idempotent ${cls}: ${s}`);
    }
  }
});
