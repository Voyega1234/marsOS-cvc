/** Run: npx tsx --test "src/lib/website-monitor/links/"*.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { hasAssetExtension, isSameSite, normalizeUrl, pathOf, shouldSkipUrl, siteKey, urlHash } from "./url";

const BASE = "https://Example.com/blog/post/";

test("normalizeUrl resolves relative links, drops the fragment, lower-cases the host, keeps the query", () => {
  assert.equal(normalizeUrl("../other#top", BASE), "https://example.com/blog/other");
  assert.equal(normalizeUrl("/a?b=1&c=2#x", BASE), "https://example.com/a?b=1&c=2");
  assert.equal(normalizeUrl("HTTPS://WWW.Example.COM/Path", BASE), "https://www.example.com/Path");
  assert.equal(normalizeUrl("//cdn.example.com/x", BASE), "https://cdn.example.com/x");
  assert.equal(normalizeUrl("https://example.com", BASE), "https://example.com/");
});

test("normalizeUrl ignores non-http schemes, credentials and over-long URLs", () => {
  for (const h of ["mailto:a@b.com", "tel:+66", "javascript:void(0)", "data:text/html,x", "sms:123", "line://ti/p/x", "ftp://example.com/f", "", "   "]) {
    assert.equal(normalizeUrl(h, BASE), null, h);
  }
  assert.equal(normalizeUrl("https://user:pw@example.com/", BASE), null);
  assert.equal(normalizeUrl(`/${"a".repeat(2001)}`, BASE), null);
  assert.notEqual(normalizeUrl(`/${"a".repeat(1900)}`, BASE), null);
});

test("www and the bare host are the same site", () => {
  assert.equal(siteKey("WWW.Example.com"), "example.com");
  assert.equal(isSameSite("https://www.example.com/x", "example.com"), true);
  assert.equal(isSameSite("https://example.com/x", "www.example.com"), true);
  assert.equal(isSameSite("https://blog.example.com/x", "example.com"), false);
  assert.equal(isSameSite("not a url", "example.com"), false);
});

test("urlHash is the md5 hex of the URL", () => {
  assert.match(urlHash("https://example.com/"), /^[0-9a-f]{32}$/);
  assert.notEqual(urlHash("https://example.com/a"), urlHash("https://example.com/b"));
  assert.equal(urlHash("a"), "0cc175b9c0f1b6a831c399e269772661");
});

test("shouldSkipUrl skips admin, login, feeds, carts, logout and share intents", () => {
  const skip = [
    "https://example.com/wp-admin/post.php",
    "https://example.com/wp-login.php?action=logout",
    "https://example.com/wp-json/wp/v2/posts",
    "https://example.com/feed",
    "https://example.com/blog/feed/",
    "https://example.com/xmlrpc.php",
    "https://example.com/post/?replytocom=12",
    "https://example.com/shop/?add-to-cart=5",
    "https://example.com/cart/",
    "https://example.com/checkout",
    "https://example.com/my-account/orders",
    "https://example.com/logout",
    "https://example.com/?action=logout",
    "https://example.com/post/?share=facebook",
    "https://www.facebook.com/sharer/sharer.php?u=x",
    "https://twitter.com/intent/tweet?text=x",
    "https://x.com/intent/post",
    "https://www.linkedin.com/shareArticle?mini=true",
    "https://api.whatsapp.com/send?text=x",
    "https://wa.me/?text=x",
    "https://social-plugins.line.me/lineit/share?url=x",
  ];
  for (const s of skip) assert.equal(shouldSkipUrl(new URL(s)), true, s);
  const keep = [
    "https://example.com/feedback",
    "https://example.com/blog/feeding-cats/",
    "https://example.com/cartoons",
    "https://example.com/about?x=1",
    "https://www.facebook.com/examplepage",
    "https://twitter.com/example",
  ];
  for (const s of keep) assert.equal(shouldSkipUrl(new URL(s)), false, s);
});

test("hasAssetExtension recognises files, not pages", () => {
  for (const p of ["/a.jpg", "/a.PNG", "/files/x.pdf", "/x.zip", "/v.mp4", "/s.css", "/s.js"]) assert.equal(hasAssetExtension(p), true, p);
  for (const p of ["/", "/about", "/blog/post.html", "/page.php", "/jsx"]) assert.equal(hasAssetExtension(p), false, p);
});

test("pathOf shows path and query", () => {
  assert.equal(pathOf("https://example.com/a/b?x=1"), "/a/b?x=1");
  assert.equal(pathOf("https://example.com"), "/");
});
