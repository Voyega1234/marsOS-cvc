import test from "node:test";
import assert from "node:assert/strict";
import { allFixedMessage, brokenLinksMessage, ownerLine, type BrokenLinksReport, type MessageTarget } from "./message";

const monitor = { id: "m1", name: "Shop <A&B>", url: "https://example.com" };

function target(over: Partial<MessageTarget> = {}): MessageTarget {
  return {
    url: "https://example.com/gone",
    httpStatus: 404,
    error: null,
    inlinkCount: 1,
    isNew: false,
    lastOkAt: null,
    sources: [{ url: "https://example.com/blog/post-1", anchor: "Read more", area: "content" }],
    ...over,
  };
}

function report(targets: MessageTarget[], over: Partial<BrokenLinksReport> = {}): BrokenLinksReport {
  return { monitor, targets, pagesAffected: 9, newCount: 2, fixedCount: 1, pagesScanned: 600, ...over };
}

test("message shape: head, summary, a numbered URL with its page to fix, Open in Mars", () => {
  const text = brokenLinksMessage(
    report([target({ isNew: true, lastOkAt: new Date("2026-01-01T05:00:00Z") })], { pagesAffected: 9 }),
    "mars.example.com",
  );
  const lines = text.split("\n");
  assert.equal(lines[0], ":link: *BROKEN LINKS* Shop &lt;A&amp;B&gt; (https://example.com)");
  assert.equal(lines[1], "พบลิงก์เสีย 1 ลิงก์ ใน 9 หน้า (ใหม่ 2, แก้แล้ว 1) จากการสแกน 600 หน้า");
  assert.equal(lines[2], "1. `404` <https://example.com/gone>  [ใหม่]");
  assert.equal(lines[3], "    เคยเปิดได้ล่าสุด 2026-01-01: URL นี้ถูกเปลี่ยนหรือถูกลบ");
  assert.equal(lines[4], '    ต้องแก้ที่: <https://example.com/blog/post-1|/blog/post-1> ข้อความลิงก์ "Read more" (เนื้อหา)');
  assert.equal(lines[lines.length - 1], "<https://mars.example.com/website-monitor/m1|Open in Mars>");
});

test("text from the site is escaped", () => {
  const text = brokenLinksMessage(
    report([target({ sources: [{ url: "https://example.com/p?a=1&b=2", anchor: "<b>Hi</b> & bye", area: "page" }] })]),
    null,
  );
  assert.ok(text.includes('ข้อความลิงก์ "&lt;b&gt;Hi&lt;/b&gt; &amp; bye" (หน้าเว็บ)'), text);
  assert.ok(text.includes("<https://example.com/p?a=1&amp;b=2|/p?a=1&amp;b=2>"), text);
  assert.ok(!text.includes("Open in Mars"));
});

test("no 'new' or 'fixed' part when both are zero; no last-OK line when unknown", () => {
  const text = brokenLinksMessage(report([target()], { newCount: 0, fixedCount: 0 }), null);
  assert.ok(text.includes("พบลิงก์เสีย 1 ลิงก์ ใน 9 หน้า จากการสแกน 600 หน้า"));
  assert.ok(!text.includes("เคยเปิดได้ล่าสุด"));
});

test("at most 3 source pages per URL, then 'และอีก N หน้า'", () => {
  const sources = Array.from({ length: 5 }, (_, i) => ({ url: `https://example.com/p${i}`, anchor: "a", area: "content" }));
  const text = brokenLinksMessage(report([target({ inlinkCount: 7, sources })]), null);
  assert.equal((text.match(/ต้องแก้ที่:/g) ?? []).length, 3);
  assert.ok(text.includes("    ...และอีก 4 หน้า"));
});

test("a URL in the menu or footer of 10+ pages says to fix the template once", () => {
  const sources = Array.from({ length: 12 }, (_, i) => ({ url: `https://example.com/p${i}`, anchor: "Old", area: i % 2 ? "menu" : "footer" }));
  const text = brokenLinksMessage(report([target({ inlinkCount: 12, sources })]), null);
  assert.ok(text.includes("อยู่ในเมนู/ส่วนท้ายของเว็บ (12 หน้า) แก้ที่เมนูหรือ template ครั้งเดียว"), text);
  assert.ok(!text.includes("ต้องแก้ที่:"));
  // 9 menu pages is below the threshold: listed one by one.
  const few = brokenLinksMessage(report([target({ inlinkCount: 9, sources: sources.slice(0, 9) })]), null);
  assert.ok(!few.includes("แก้ที่เมนูหรือ template"));
  assert.equal((few.match(/ต้องแก้ที่:/g) ?? []).length, 3);
});

test("new ones first, then by number of linking pages; at most 10 URLs and a 'และอีก N ลิงก์' line", () => {
  const targets = Array.from({ length: 13 }, (_, i) => target({ url: `https://example.com/t${i}`, inlinkCount: i + 1, isNew: i === 0 }));
  const text = brokenLinksMessage(report(targets), null);
  const urls = Array.from(text.matchAll(/^\d+\. `404` <(\S+)>/gm)).map((m) => m[1]);
  assert.equal(urls.length, 10);
  assert.equal(urls[0], "https://example.com/t0");
  assert.equal(urls[1], "https://example.com/t12");
  assert.equal(urls[2], "https://example.com/t11");
  assert.ok(text.includes("และอีก 3 ลิงก์"));
});

test("the message stays under about 3500 characters", () => {
  const sources = Array.from({ length: 3 }, (_, i) => ({ url: `https://example.com/${"x".repeat(60)}${i}`, anchor: "y".repeat(80), area: "content" }));
  const targets = Array.from({ length: 10 }, (_, i) => target({ url: `https://example.com/${"z".repeat(150)}${i}`, inlinkCount: 3, sources }));
  const text = brokenLinksMessage(report(targets), "mars.example.com");
  assert.ok(text.length <= 3700, String(text.length));
  assert.ok(text.includes("และอีก"));
});

test("a network failure shows its Thai reason; a sourceless URL says no page links to it", () => {
  const text = brokenLinksMessage(report([target({ httpStatus: null, error: "dns", sources: [{ url: "", anchor: null, area: "none" }], inlinkCount: 0 })]), null);
  assert.ok(text.includes("`ไม่พบโดเมน`"));
  assert.ok(text.includes("ไม่มีหน้าไหนลิงก์มา"));
});

test("owner line: tag, พี่ + name + ครับ, same rules as the uptime alerts", () => {
  assert.equal(ownerLine([{ memberId: "U012ABCDEF", name: "กิ๊ก" }]), "<@U012ABCDEF> พี่กิ๊กครับ");
  assert.equal(ownerLine([{ memberId: "U012ABCDEF", name: "Giggs" }]), "<@U012ABCDEF> พี่ Giggs ครับ");
  assert.equal(ownerLine([{ memberId: "U012ABCDEF", name: "พี่นิด" }, { memberId: "u012abcdef", name: "dup" }]), "<@U012ABCDEF> พี่นิดครับ");
  assert.equal(ownerLine([{ memberId: "bad id", name: "x" }]), null);
  const text = brokenLinksMessage(report([target()]), null, [{ memberId: "U012ABCDEF", name: "กิ๊ก" }]);
  assert.ok(text.split("\n").includes("<@U012ABCDEF> พี่กิ๊กครับ"));
});

test("allFixedMessage", () => {
  const text = allFixedMessage(monitor, 600, "https://mars.example.com/");
  assert.equal(text.split("\n")[1], "แก้ลิงก์เสียครบแล้ว ไม่พบลิงก์เสียจากการสแกน 600 หน้า");
  assert.ok(text.endsWith("<https://mars.example.com/website-monitor/m1|Open in Mars>"));
});
