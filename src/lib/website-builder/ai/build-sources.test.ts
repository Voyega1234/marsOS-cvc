/** Run: npx tsx --test src/lib/website-builder/ai/build-sources.test.ts  (pure: no network, no database) */
import test from "node:test";
import assert from "node:assert/strict";
import { EMPTY_CHANNELS } from "../sources/types";
import type { ChannelLinks } from "../sources/types";
import { allowedUrlsOf, allowedVideos, availableChannelKinds, collectUrls, contactText, numberSources, sourcesForPage } from "./build-sources";

const channels = (over: Partial<ChannelLinks> = {}): ChannelLinks => ({ ...EMPTY_CHANNELS, youtube: [], phones: [], emails: [], ...over });

test("numberSources: one counter across documents, file name heads a document without markers", () => {
  const n = numberSources([
    { name: "a.docx", text: "## [S1] Intro\nhello\n\n## [S2] Price\n- 100 baht" },
    { name: "notes.txt", text: "\nplain line one\nplain line two" },
    { name: "b.docx", text: "## [S1]\nno heading here" },
  ]);
  assert.deepEqual(Array.from(n.refs.keys()), ["S1", "S2", "S3", "S4"]);
  assert.match(n.text, /^# File: a\.docx\n## \[S1\] Intro\nhello\n## \[S2\] Price\n- 100 baht\n# File: notes\.txt\n## \[S3\] notes\.txt\nplain line one\nplain line two\n# File: b\.docx\n## \[S4\]\nno heading here$/);
  assert.equal(n.refs.get("S2"), "## [S2] Price\n- 100 baht");
  assert.equal(n.truncated, false);
});

test("numberSources: text before the first marker becomes its own section", () => {
  const n = numberSources([{ name: "a.docx", text: "preface\n## [S1] Real\nbody" }]);
  assert.equal(n.refs.get("S1"), "## [S1] a.docx\npreface");
  assert.equal(n.refs.get("S2"), "## [S2] Real\nbody");
});

test("numberSources: cut at the budget and flagged", () => {
  const n = numberSources([{ name: "a.docx", text: `## [S1] One\n${"x".repeat(500)}\n## [S2] Two\n${"y".repeat(500)}` }], 300);
  assert.equal(n.truncated, true);
  assert.ok(n.text.length <= 300, `length ${n.text.length}`);
  assert.deepEqual(Array.from(n.refs.keys()), ["S1"]);
});

test("numberSources: empty input", () => {
  const n = numberSources([{ name: "a.txt", text: "  \n\n" }]);
  assert.equal(n.text, "");
  assert.equal(n.refs.size, 0);
});

test("sourcesForPage: only the referenced sections, in order, once; falls back to the start", () => {
  const n = numberSources([{ name: "a.docx", text: "## [S1] One\na\n## [S2] Two\nb\n## [S3] Three\nc" }]);
  assert.equal(sourcesForPage(n, ["S3", "S1", "S3", "S9"]), "## [S3] Three\nc\n\n## [S1] One\na");
  assert.equal(sourcesForPage(n, []), n.text);
  assert.equal(sourcesForPage(n, ["S9"], 20), n.text.slice(0, 20));
});

test("collectUrls: finds links and drops trailing punctuation", () => {
  const got = collectUrls(["see https://example.test/shop?a=1, and (https://example.test/x).", "http://a.test/b!"]);
  assert.deepEqual(Array.from(got).sort(), ["http://a.test/b", "https://example.test/shop?a=1", "https://example.test/x"]);
});

test("allowed urls and videos: channel links count, video ids come from channels and source links", () => {
  const ch = channels({ youtube: ["https://youtu.be/abcdefghijk"], facebook: "https://facebook.com/shop", line: "https://line.me/R/ti/p/@shop" });
  const urls = allowedUrlsOf(["watch https://www.youtube.com/watch?v=ZYXWVUTSRQP and https://example.test/buy"], ch);
  assert.ok(urls.has("https://facebook.com/shop"));
  assert.ok(urls.has("https://example.test/buy"));
  const vids = allowedVideos(ch, urls);
  assert.deepEqual(Array.from(vids.keys()), ["abcdefghijk", "ZYXWVUTSRQP"]);
  assert.equal(vids.get("abcdefghijk"), "https://youtu.be/abcdefghijk");
});

test("availableChannelKinds and contactText", () => {
  const ch = channels({ facebook: "https://facebook.com/shop", phones: ["02-123-4567"], emails: ["hello@example.test"], address: "Bangkok" });
  assert.deepEqual(availableChannelKinds(ch), ["facebook", "phone", "email"]);
  assert.equal(contactText(ch), "Phone: 02-123-4567\nEmail: hello@example.test\nAddress: Bangkok");
  assert.deepEqual(availableChannelKinds(channels()), []);
  assert.equal(contactText(channels()), "");
});
