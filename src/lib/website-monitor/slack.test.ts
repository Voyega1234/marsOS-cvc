import test from "node:test";
import assert from "node:assert/strict";
import { isBlockedAddress } from "./check";
import { blockedMeaning, downMeaning, messageFor, normalizeSlackMemberId } from "./slack";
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

test("normalizeSlackMemberId accepts the usual spellings and rejects the rest", () => {
  assert.equal(normalizeSlackMemberId("U012ABCDEF"), "U012ABCDEF");
  assert.equal(normalizeSlackMemberId("  @U012ABCDEF "), "U012ABCDEF");
  assert.equal(normalizeSlackMemberId("<@u012abcdef>"), "U012ABCDEF");
  assert.equal(normalizeSlackMemberId("W0123456"), "W0123456");
  assert.equal(normalizeSlackMemberId("C012ABCDEF"), null);
  assert.equal(normalizeSlackMemberId("U01"), null);
  assert.equal(normalizeSlackMemberId("somchai@example.com"), null);
  assert.equal(normalizeSlackMemberId("<!channel>"), null);
  assert.equal(normalizeSlackMemberId(""), null);
});

test("messageFor tags the owners with the tag only (no name, no greeting), before the link", () => {
  const monitor = { id: "m1", name: "Shop", url: "https://shop.example" };
  const event = { type: "up", durationSec: 120 } as const;
  const plain = messageFor(event, monitor, "mars.example.com");
  assert.equal(messageFor(event, monitor, "mars.example.com", []), plain);

  const one = messageFor(event, monitor, "mars.example.com", [{ memberId: "U012ABCDEF", name: "กิ๊ก" }]).split("\n");
  assert.equal(one[one.length - 2], "<@U012ABCDEF>");
  assert.match(one[one.length - 1], /Open in Mars/);

  // Repeats and invalid ids are dropped; no name goes into the message, however it is typed.
  const many = messageFor(event, monitor, null, [
    { memberId: "U012ABCDEF", name: "กิ๊ก" },
    { memberId: "<@u012abcdef>", name: "กิ๊กอีกคน" },
    { memberId: "bad id", name: "ไม่มีตัวตน" },
    { memberId: "W0123456", name: "พี่บอย" },
    { memberId: "U0PREFIX01", name: "คุณเอ" },
  ]).split("\n");
  assert.equal(many[many.length - 1], "<@U012ABCDEF> <@W0123456> <@U0PREFIX01>");

  // A name in Latin letters is left out the same way as a Thai name.
  const latin = messageFor(event, monitor, null, [{ memberId: "U06CAFEQ621", name: "Giggs" }]).split("\n");
  assert.equal(latin[latin.length - 1], "<@U06CAFEQ621>");
  const mixed = messageFor(event, monitor, null, [
    { memberId: "U06CAFEQ621", name: "Giggs" },
    { memberId: "U012ABCDEF", name: "กิ๊ก" },
  ]).split("\n");
  assert.equal(mixed[mixed.length - 1], "<@U06CAFEQ621> <@U012ABCDEF>");

  // A name is typed by a user: it never reaches the message, so it cannot smuggle in a channel-wide tag or a link.
  const sneaky = messageFor(event, monitor, null, [{ memberId: "U012ABCDEF", name: "<!channel>" }]);
  assert.match(sneaky, /\n<@U012ABCDEF>$/);
  assert.ok(!sneaky.includes("channel"));
  for (const text of [one.join("\n"), many.join("\n"), latin.join("\n"), mixed.join("\n")]) assert.doesNotMatch(text, /พี่|ครับ|กิ๊ก|Giggs|บอย|คุณเอ/);

  assert.equal(messageFor(event, monitor, null, [{ memberId: "nope", name: "x" }]), messageFor(event, monitor, null));
  const down = messageFor({ type: "down", cause: "timeout", detail: "x", httpStatus: null, since: new Date("2026-01-01T07:05:09Z") }, monitor, null, [{ memberId: "U012ABCDEF", name: "กิ๊ก" }]);
  assert.match(down, /Since: .*\n<@U012ABCDEF>$/);
});

test("downMeaning follows the owner's status table", () => {
  const warn = [401, 403, 429];
  for (const s of warn) assert.equal(downMeaning("http_4xx", s).level, "warn", `status ${s}`);
  assert.match(downMeaning("http_4xx", 403).text ?? "", /ไฟร์วอลล์บล็อก/);
  assert.match(downMeaning("http_4xx", 429).text ?? "", /ยิงถี่เกินไป/);
  assert.deepEqual(downMeaning("http_4xx", 404), { level: "down", text: "ไม่พบหน้า" });
  assert.match(downMeaning("http_5xx", 500).text ?? "", /PHP หรือฐานข้อมูล/);
  for (const s of [502, 503, 504]) assert.match(downMeaning("http_5xx", s).text ?? "", /server ล่ม/, `status ${s}`);
  for (const s of [520, 521, 522, 523, 524, 525, 526]) assert.match(downMeaning("http_5xx", s).text ?? "", /Cloudflare/, `status ${s}`);
  assert.match(downMeaning("http_5xx", 507).text ?? "", /5xx/);
  assert.match(downMeaning("http_4xx", 418).text ?? "", /4xx/);
  for (const c of ["timeout", "dns", "refused", "reset", "tls"] as const) {
    const m = downMeaning(c, null);
    assert.equal(m.level, "down", c);
    assert.match(m.text ?? "", /^ไม่มีรหัสตอบกลับ/, c);
  }
  assert.match(downMeaning("keyword", 200).text ?? "", /keyword/);
  // A redirect failure carries the 3xx status of the last hop: the cause decides, not the status.
  assert.match(downMeaning("redirect", 301).text ?? "", /redirect/);
  assert.deepEqual(downMeaning("unknown", null), { level: "down", text: null });
});

test("DOWN message says what the problem is; 401, 403 and 429 are yellow, the rest red", () => {
  const monitor = { id: "m1", name: "Shop", url: "https://shop.example/" };
  const since = new Date("2026-01-01T07:05:09Z");
  const blocked = messageFor({ type: "down", cause: "http_4xx", detail: "HTTP 403 (Forbidden)", httpStatus: 403, since }, monitor, null);
  assert.deepEqual(blocked.split("\n"), [
    ":large_yellow_circle: *WARNING* Shop (https://shop.example/)",
    "Cause: HTTP 403 (Forbidden)",
    "อาการ: เว็บยังทำงานอยู่ แต่ติดสิทธิ์ หรือโดนไฟร์วอลล์บล็อก",
    "Since: 2026-01-01 14:05:09 (Asia/Bangkok)",
  ]);
  const gateway = messageFor({ type: "down", cause: "http_5xx", detail: "HTTP 502 (Bad Gateway)", httpStatus: 502, since }, monitor, null);
  assert.deepEqual(gateway.split("\n"), [
    ":red_circle: *DOWN* Shop (https://shop.example/)",
    "Cause: HTTP 502 (Bad Gateway)",
    "อาการ: server ล่ม รับโหลดไม่ไหว หรือ timeout",
    "Since: 2026-01-01 14:05:09 (Asia/Bangkok)",
  ]);
  const odd = messageFor({ type: "down", cause: "unknown", detail: "Unexpected error", httpStatus: null, since }, monitor, null);
  assert.equal(odd.split("\n").length, 3);
});

test("blocked warning: yellow, says the site is still counted as Up, text follows the status", () => {
  const monitor = { id: "m1", name: "Shop <b>", url: "https://shop.example/" };
  const since = new Date("2026-01-01T07:05:09Z");
  const text = messageFor(
    { type: "blocked", detail: "Monitor blocked: HTTP 403 (Forbidden), server <x>", httpStatus: 403, since },
    monitor,
    "mars.example.com",
    [{ memberId: "U0TESTTEST1", name: "กิ๊ก" }],
  );
  const lines = text.split("\n");
  assert.equal(lines[0], ":large_yellow_circle: *WARNING* Shop &lt;b&gt; (https://shop.example/)");
  assert.equal(lines[1], "Cause: Monitor blocked: HTTP 403 (Forbidden), server &lt;x&gt;");
  assert.equal(lines[2], "อาการ: เว็บยังทำงานอยู่ แต่ติดสิทธิ์ หรือโดนไฟร์วอลล์บล็อก");
  assert.match(lines[3], /ยังนับว่าเว็บ Up/);
  assert.match(lines[3], /MarsWebsiteMonitor\/1\.0/);
  assert.equal(lines[4], "Since: 2026-01-01 14:05:09 (Asia/Bangkok)");
  assert.equal(lines[5], "<@U0TESTTEST1>");
  assert.equal(lines[6], "<https://mars.example.com/website-monitor/m1|Open in Mars>");
  assert.doesNotMatch(text, /DOWN/);

  assert.equal(blockedMeaning(401), blockedMeaning(403));
  assert.match(blockedMeaning(429), /ยิงถี่เกินไป/);
  assert.match(blockedMeaning(503), /ระบบกันบอต/);
  assert.match(blockedMeaning(null), /ระบบกันบอต/);
  const rate = messageFor({ type: "blocked", detail: "Monitor blocked: HTTP 429 (Too Many Requests)", httpStatus: 429, since }, monitor, null);
  assert.match(rate, /อาการ: เว็บยังทำงานอยู่ แต่จำกัดจำนวนคำขอ \(ยิงถี่เกินไป\)/);
});
