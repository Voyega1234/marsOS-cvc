import { test } from "node:test";
import assert from "node:assert/strict";
import { domainOf, toItems, urlKeyOf } from "./items";
import { buildTargets } from "../mentions";
import type { RawAlertRow } from "./sources";

test("urlKeyOf ignores scheme, www, hash, tracking and a trailing slash", () => {
  const key = "example.com/a/b?id=2&z=1";
  assert.equal(urlKeyOf("https://www.Example.com/a/b/?z=1&utm_source=x&id=2#top"), key);
  assert.equal(urlKeyOf("http://example.com/a/b?fbclid=1&id=2&z=1&gclid=2&igshid=3"), key);
  assert.equal(urlKeyOf("https://example.com/"), "example.com");
  assert.equal(urlKeyOf("https://example.com"), "example.com");
  assert.equal(urlKeyOf("ftp://example.com/a"), null);
  assert.equal(urlKeyOf("not a url"), null);
});

test("domainOf", () => {
  assert.equal(domainOf("https://www.Example.com/a"), "example.com");
  assert.equal(domainOf("mailto:a@b.c"), null);
});

const row = (url: string, title: string, snippet: string | null = null): RawAlertRow => ({
  url,
  title,
  snippet,
  publishedAt: null,
  source: "news",
});

const targets = buildTargets({
  brandName: "Acme",
  brandAliases: [],
  competitors: [{ name: "Rival", aliases: [] }],
});

test("toItems keeps the first of a duplicate urlKey and flags brand hits", () => {
  const items = toItems(
    [
      row("https://news.example.org/a?utm_source=x", "Acme wins", "and Rival loses"),
      row("https://www.news.example.org/a/", "Duplicate"),
      row("https://other.example.org/b", "Only Rival here"),
      row("https://other.example.org/c", "Nothing"),
      row("https://pantip.com/topic/123", "Pantip topic"),
      row("javascript:alert(1)", "Bad"),
    ],
    { kind: "brand", term: "Acme", targets },
  );
  assert.equal(items.length, 4);
  assert.equal(items[0].title, "Acme wins");
  assert.deepEqual(items[0].names, ["Acme", "Rival"]);
  assert.equal(items[0].brandHit, true);
  assert.equal(items[0].domain, "news.example.org");
  assert.equal(items[1].brandHit, false);
  assert.deepEqual(items[1].names, ["Rival"]);
  assert.deepEqual(items[2].names, []);
  assert.equal(items[3].platform, "pantip");
  assert.equal(items[0].platform, "web");
});

test("toItems for a url term drops the term's own host and its subdomains", () => {
  const items = toItems(
    [
      row("https://www.mysite.com/page", "Own"),
      row("https://blog.mysite.com/page", "Own subdomain"),
      row("https://notmysite.com/page", "Other site"),
      row("https://mysite.com.evil.net/page", "Look-alike"),
    ],
    { kind: "url", term: "mysite.com", targets },
  );
  assert.deepEqual(
    items.map((i) => i.domain),
    ["notmysite.com", "mysite.com.evil.net"],
  );
});

test("toItems cuts long titles and snippets", () => {
  const [item] = toItems([row("https://a.example.com/x", "t".repeat(400), "s".repeat(900))], { kind: "keyword", term: "k", targets: [] });
  assert.equal(item.title.length, 300);
  assert.equal(item.snippet?.length, 500);
});
