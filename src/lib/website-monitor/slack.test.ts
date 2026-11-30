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

test("Domain expiry text: days left, and a different line once it has expired", () => {
  const monitor = { id: "m1", name: "Shop", url: "https://shop.example" };
  const soon = messageFor({ type: "domain", domain: "shop.example", daysLeft: 14, expiresAt: new Date("2026-01-15T07:05:09Z") }, monitor, null);
  assert.match(soon, /:warning: \*DOMAIN\* Shop \(https:\/\/shop\.example\)/);
  assert.match(soon, /Domain shop\.example expires in 14 days \(2026-01-15 14:05:09 \(Asia\/Bangkok\)\)/);
  const one = messageFor({ type: "domain", domain: "shop.example", daysLeft: 1, expiresAt: new Date("2026-01-15T07:05:09Z") }, monitor, null);
  assert.match(one, /expires in 1 day \(/);
  const gone = messageFor({ type: "domain", domain: "shop.example", daysLeft: -2, expiresAt: new Date("2026-01-15T07:05:09Z") }, monitor, null);
  assert.match(gone, /Domain shop\.example expired on 2026-01-15 14:05:09 \(Asia\/Bangkok\)/);
});
