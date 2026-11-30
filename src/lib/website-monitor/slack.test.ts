import test from "node:test";
import assert from "node:assert/strict";
import { isBlockedAddress } from "./check";
import { messageFor } from "./slack";
import { sqlUtc } from "./util";

test("Slack text from a monitor is escaped, the app link is not", () => {
  const text = messageFor(
    { type: "down", cause: "timeout", detail: "HTTP 500 <!channel> & more", httpStatus: 500, since: new Date("2026-01-01T07:05:09Z") },
    { id: "m1", name: "Shop <b>", url: "https://shop.example/?a=1&b=2" },
    "mars.example.com",
  );
  assert.match(text, /Shop &lt;b&gt; \(https:\/\/shop\.example\/\?a=1&amp;b=2\)/);
  assert.match(text, /Cause: HTTP 500 &lt;!channel&gt; &amp; more/);
  assert.match(text, /Since: 2026-01-01 14:05:09 \(Asia\/Bangkok\)/);
  assert.match(text, /<https:\/\/mars\.example\.com\/website-monitor\/m1\|Open in Mars>/);
});

test("sqlUtc gives UTC text without a zone", () => {
  assert.equal(sqlUtc(new Date("2026-01-01T14:05:09.123Z")), "2026-01-01 14:05:09.123");
});

test("IPv4-compatible IPv6 addresses are blocked", () => {
  assert.equal(isBlockedAddress("::7f00:1"), true);
  assert.equal(isBlockedAddress("::1"), true);
  assert.equal(isBlockedAddress("::"), true);
  assert.equal(isBlockedAddress("2606:4700:4700::1111"), false);
});
