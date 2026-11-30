/** Run: npx tsx --test src/lib/website-monitor/urls.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeMonitorUrl, splitUrls } from "./urls";

test("splitUrls", () => {
  assert.deepEqual(splitUrls("a.com, b.com\nc.com   d.com"), ["a.com", "b.com", "c.com", "d.com"]);
});

test("normalizeMonitorUrl accepts and cleans", () => {
  assert.equal(normalizeMonitorUrl("Example.COM"), "https://example.com/");
  assert.equal(normalizeMonitorUrl("http://example.com/a?b=1#top"), "http://example.com/a?b=1");
  assert.equal(normalizeMonitorUrl("1.1.1.1"), "https://1.1.1.1/");
});

test("normalizeMonitorUrl rejects unsafe or malformed input", () => {
  for (const s of ["localhost", "http://127.0.0.1", "http://169.254.169.254/", "ftp://example.com", "javascript:alert(1)", "intranet", "http://[::1]/", "https://user:pw@example.com", ""]) {
    assert.equal(normalizeMonitorUrl(s), null, s);
  }
});
