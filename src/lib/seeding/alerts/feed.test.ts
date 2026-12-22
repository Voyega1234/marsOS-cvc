import { test } from "node:test";
import assert from "node:assert/strict";
import { isAlertFeedUrl, parseAlertFeed } from "./feed";

const FEED = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:idx="urn:atom-extension:indexing">
  <id>tag:google.com,2005:reader/user/01/state/com.google/alerts/123</id>
  <title>Google Alert - &quot;Acme Care&quot; ครีมกันแดด</title>
  <link href="https://www.google.com/alerts/feeds/01/123" rel="self"/>
  <updated>2026-12-21T10:00:00Z</updated>
  <entry>
    <id>tag:google.com,2013:googlealerts/feed:1</id>
    <title type="html">&lt;b&gt;Acme Care&lt;/b&gt; รีวิว &amp;#39;ใหม่&amp;#39; &amp;amp; ดี</title>
    <link href="https://www.google.com/url?rct=j&amp;sa=t&amp;url=https://news.example.com/a%3Fid%3D1&amp;ct=ga&amp;cd=abc&amp;usg=XYZ"/>
    <published>2026-12-21T08:30:00Z</published>
    <updated>2026-12-21T08:30:00Z</updated>
    <content type="html">เนื้อหา &lt;b&gt;Acme Care&lt;/b&gt; ดีมาก&lt;br&gt;อีกบรรทัด &amp;quot;ok&amp;quot;</content>
    <author><name></name></author>
  </entry>
  <entry>
    <id>tag:google.com,2013:googlealerts/feed:2</id>
    <title type="html">Plain page</title>
    <link href="https://direct.example.org/page"/>
    <published>not a date</published>
    <content type="html"></content>
  </entry>
  <entry>
    <title type="html">No link here</title>
    <published>2026-12-21T08:30:00Z</published>
  </entry>
</feed>`;

test("parseAlertFeed unwraps the redirect, strips HTML and reads the feed title", () => {
  const r = parseAlertFeed(FEED);
  assert.equal(r.title, '"Acme Care" ครีมกันแดด');
  assert.equal(r.rows.length, 2);
  const [a, b] = r.rows;
  assert.equal(a.url, "https://news.example.com/a?id=1");
  assert.equal(a.title, "Acme Care รีวิว 'ใหม่' & ดี");
  assert.equal(a.snippet, 'เนื้อหา Acme Care ดีมาก อีกบรรทัด "ok"');
  assert.equal(a.publishedAt?.toISOString(), "2026-12-21T08:30:00.000Z");
  assert.equal(a.source, "rss");
  assert.equal(b.url, "https://direct.example.org/page");
  assert.equal(b.snippet, null);
  assert.equal(b.publishedAt, null);
});

test("parseAlertFeed refuses a document that is not a feed", () => {
  assert.throws(() => parseAlertFeed("<html><body>sign in</body></html>"), /Google Alerts/);
});

test("parseAlertFeed of an empty feed", () => {
  const r = parseAlertFeed('<feed xmlns="http://www.w3.org/2005/Atom"><title>Google Alert - q</title></feed>');
  assert.deepEqual(r, { title: "q", rows: [] });
});

test("isAlertFeedUrl accepts Google Alerts feeds only", () => {
  assert.equal(isAlertFeedUrl("https://www.google.com/alerts/feeds/123/456"), true);
  assert.equal(isAlertFeedUrl("http://www.google.com/alerts/feeds/123/456"), false);
  assert.equal(isAlertFeedUrl("https://www.google.com.evil.com/alerts/feeds/1"), false);
  assert.equal(isAlertFeedUrl("https://www.google.com@evil.com/alerts/feeds/1"), false);
  assert.equal(isAlertFeedUrl("https://www.google.com/other/feeds/1"), false);
  assert.equal(isAlertFeedUrl("https://evil.com/?u=https://www.google.com/alerts/feeds/1"), false);
  assert.equal(isAlertFeedUrl("https://www.google.com/alerts/feeds/" + "1".repeat(600)), false);
  assert.equal(isAlertFeedUrl(null), false);
});
