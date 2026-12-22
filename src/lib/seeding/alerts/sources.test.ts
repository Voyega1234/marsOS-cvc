import { test } from "node:test";
import assert from "node:assert/strict";
import { isGotoLink, newsTask, parseDfsTimestamp, readNewsResponse, readWebResponse, webTask } from "./sources";
import { ALERT_DEPTH, ALERT_NEWS_MAX_USD, ALERT_WEB_MAX_USD } from "./types";

const NOW = new Date("2026-12-22T00:00:00Z");

test("task bodies", () => {
  assert.deepEqual(newsTask("q"), {
    keyword: "q",
    location_code: 2764,
    language_code: "th",
    depth: ALERT_DEPTH,
    search_param: "&tbs=qdr:w",
    resolve_goto_urls: true,
  });
  assert.deepEqual(webTask("q"), newsTask("q"));
});

test("a google.com/goto link that was not resolved is not a page", () => {
  assert.equal(isGotoLink("https://google.com/goto?url=abc&gsessionid=1"), true);
  assert.equal(isGotoLink("https://www.google.co.th/goto?url=abc"), true);
  assert.equal(isGotoLink("https://www.google.com/search?q=goto"), false);
  assert.equal(isGotoLink("https://example.com/goto?url=abc"), false);
  assert.equal(isGotoLink("not a url"), false);
  const r = readNewsResponse(
    {
      tasks: [
        {
          status_code: 20000,
          result: [
            {
              items: [
                { type: "news_search", url: "https://google.com/goto?url=abc&gsessionid=1", title: "Redirect" },
                { type: "news_search", url: "https://example.com/news/1", title: "Real page" },
              ],
            },
          ],
        },
      ],
    },
    NOW,
  );
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.rows.map((x) => x.url), ["https://example.com/news/1"]);
});

test("parseDfsTimestamp", () => {
  assert.equal(parseDfsTimestamp("2026-12-21 08:00:00 +00:00")?.toISOString(), "2026-12-21T08:00:00.000Z");
  assert.equal(parseDfsTimestamp("2026-12-21 08:00:00 +07:00")?.toISOString(), "2026-12-21T01:00:00.000Z");
  assert.equal(parseDfsTimestamp("2026-12-21 08:00:00")?.toISOString(), "2026-12-21T08:00:00.000Z");
  assert.equal(parseDfsTimestamp("yesterday"), null);
  assert.equal(parseDfsTimestamp(null), null);
});

test("news: 20000 keeps news_search and top_stories rows inside the window", () => {
  const r = readNewsResponse(
    {
      cost: 0.0035,
      tasks: [
        {
          status_code: 20000,
          result: [
            {
              items: [
                { type: "news_search", url: "https://a.com/1", title: "A1", snippet: "s1", timestamp: "2026-12-21 08:00:00 +00:00" },
                { type: "news_search", url: "https://a.com/old", title: "Old", timestamp: "2026-12-01 08:00:00 +00:00" },
                { type: "news_search", url: "https://a.com/nodate", title: "No date" },
                { type: "news_search", url: "https://a.com/odd", title: "Odd date", timestamp: "sometime" },
                { type: "news_search", url: "ftp://a.com/x", title: "Bad url" },
                { type: "news_search", url: "https://a.com/notitle", title: "" },
                { type: "video", url: "https://a.com/v", title: "Video" },
                {
                  type: "top_stories",
                  items: [{ type: "top_stories_element", url: "https://b.com/2", title: "B2", timestamp: "2026-12-20 01:00:00 +00:00" }],
                },
              ],
            },
          ],
        },
      ],
    },
    NOW,
  );
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.deepEqual(
    r.rows.map((x) => x.url),
    ["https://a.com/1", "https://a.com/nodate", "https://a.com/odd", "https://b.com/2"],
  );
  assert.equal(r.rows[0].snippet, "s1");
  assert.equal(r.rows[0].source, "news");
  assert.equal(r.rows[0].publishedAt?.toISOString(), "2026-12-21T08:00:00.000Z");
  assert.equal(r.rows[1].publishedAt, null);
  assert.equal(r.costUsd, 0.0035);
});

test("news: 40102 is an empty success that is still billed", () => {
  const r = readNewsResponse({ cost: 0.002, tasks: [{ status_code: 40102, status_message: "No Search Results." }] }, NOW);
  assert.deepEqual(r, { ok: true, rows: [], costUsd: 0.002 });
});

test("news: another status is a failure with the billed cost", () => {
  const r = readNewsResponse({ cost: 0.001, tasks: [{ status_code: 40501, status_message: "Invalid Field" }] }, NOW);
  assert.deepEqual(r, { ok: false, error: "Invalid Field", costUsd: 0.001 });
  const none = readNewsResponse({}, NOW);
  assert.equal(none.ok, false);
  if (!none.ok) assert.equal(none.error, "DataForSEO ไม่ส่งผลลัพธ์กลับมา");
});

test("news: no cost falls back to the highest price", () => {
  const r = readNewsResponse({ tasks: [{ status_code: 20000, result: [{ items: [] }] }] }, NOW);
  assert.equal(r.costUsd, ALERT_NEWS_MAX_USD);
});

test("web: keeps organic rows, description becomes the snippet", () => {
  const r = readWebResponse({
    tasks: [
      {
        status_code: 20000,
        result: [
          {
            items: [
              { type: "organic", url: "https://c.com/p", title: "C", description: "desc" },
              { type: "paid", url: "https://ad.com", title: "Ad" },
              { type: "organic", url: "", title: "No url" },
              { type: "people_also_ask" },
            ],
          },
        ],
      },
    ],
  });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].snippet, "desc");
  assert.equal(r.rows[0].source, "web");
  assert.equal(r.rows[0].publishedAt, null);
  assert.equal(r.costUsd, ALERT_WEB_MAX_USD);
});

test("web: 40102 and errors", () => {
  assert.deepEqual(readWebResponse({ cost: 0.004, tasks: [{ status_code: 40102 }] }), { ok: true, rows: [], costUsd: 0.004 });
  const bad = readWebResponse({ tasks: [{ status_code: 50000, status_message: "Internal Error" }] });
  assert.deepEqual(bad, { ok: false, error: "Internal Error", costUsd: 0 });
});
