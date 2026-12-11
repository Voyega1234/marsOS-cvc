import test from "node:test";
import assert from "node:assert/strict";
import { isGzipSitemap, parseSitemap, robotsSitemaps } from "./sitemap";

test("robotsSitemaps reads Sitemap lines in any case", () => {
  const robots = "User-agent: *\nDisallow: /wp-admin/\nSitemap: https://example.com/sitemap.xml\nsitemap:https://example.com/news.xml\r\n";
  assert.deepEqual(robotsSitemaps(robots), ["https://example.com/sitemap.xml", "https://example.com/news.xml"]);
});

test("parseSitemap reads urlset and index, CDATA and entities", () => {
  const set = `<?xml version="1.0"?><urlset><url><loc>https://example.com/a?x=1&amp;y=2</loc></url><url><loc><![CDATA[https://example.com/b]]></loc></url></urlset>`;
  assert.deepEqual(parseSitemap(set), { kind: "urlset", locs: ["https://example.com/a?x=1&y=2", "https://example.com/b"] });
  const idx = `<sitemapindex><sitemap><loc>https://example.com/p1.xml</loc></sitemap></sitemapindex>`;
  assert.deepEqual(parseSitemap(idx), { kind: "index", locs: ["https://example.com/p1.xml"] });
  assert.deepEqual(parseSitemap("not xml"), { kind: "urlset", locs: [] });
});

test("isGzipSitemap", () => {
  assert.equal(isGzipSitemap("https://example.com/sitemap.xml.gz"), true);
  assert.equal(isGzipSitemap("https://example.com/sitemap.xml"), false);
});
