import test from "node:test";
import assert from "node:assert/strict";
import type { AuditMessageInput, AuditMessageRule } from "./audit-model";
import { auditMessage } from "./audit-message";
import { MAX_MESSAGE_CHARS, type BrokenLinksReport, type MessageTarget } from "./message";

const monitor = { id: "m1", name: "Shop <A&B>", url: "https://example.com" };

function rule(over: Partial<AuditMessageRule> = {}): AuditMessageRule {
  return {
    rule: "title_missing",
    level: "error",
    count: 3,
    urls: ["https://example.com/a", "https://example.com/b?x=1", "https://example.com/c"],
    ...over,
  };
}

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

function brokenReport(targets: MessageTarget[], over: Partial<BrokenLinksReport> = {}): BrokenLinksReport {
  return { monitor, targets, pagesAffected: 2, newCount: 0, fixedCount: 0, pagesScanned: 100, ...over };
}

function input(over: Partial<AuditMessageInput> = {}): AuditMessageInput {
  return {
    monitor,
    healthScore: 87,
    previousHealthScore: 85,
    errors: 12,
    previousErrors: 9,
    warnings: 40,
    notices: 8,
    internalUrls: 512,
    newByRule: [rule(), rule({ rule: "description_missing", level: "warning", count: 5 })],
    fixedIssues: 4,
    broken: brokenReport([target({ isNew: true })]),
    truncated: false,
    ...over,
  };
}

test("full form: header, owner line, new problems, broken links, fixed count and report link", () => {
  const text = auditMessage(input(), "https://mars.example.com", [{ memberId: "U012ABCDEF", name: "กิ๊ก" }]);
  const lines = text.split("\n");
  assert.equal(lines[0], ":mag: *SITE AUDIT* Shop &lt;A&amp;B&gt; (https://example.com)");
  assert.equal(lines[1], "Health score *87* (ขึ้น 2) · Errors 12 (เพิ่ม 3) · Warnings 40 · Notices 8 · ตรวจ 512 URL");
  assert.equal(lines[2], "<@U012ABCDEF> พี่กิ๊กครับ");
  assert.equal(lines[3], "");
  assert.equal(lines[4], "*ปัญหาใหม่รอบนี้*");
  assert.equal(lines[5], ":red_circle: ไม่มี title หรือ title ว่าง: 3 URL");
  assert.equal(lines[6], "    <https://example.com/a|/a>");
  assert.equal(lines[7], "    <https://example.com/b?x=1|/b?x=1>");
  assert.equal(lines[8], "    <https://example.com/c|/c>");
  assert.equal(lines[9], ":large_orange_circle: ไม่มี meta description: 5 URL");
  assert.ok(text.includes("*ลิงก์เสีย (ต้องแก้ที่หน้าไหน)*"));
  assert.ok(text.includes("1. `404` <https://example.com/gone>  [ใหม่]"));
  assert.ok(text.includes('    ต้องแก้ที่: <https://example.com/blog/post-1|/blog/post-1> ข้อความลิงก์ "Read more" (เนื้อหา)'));
  assert.ok(text.includes("แก้แล้วรอบนี้ 4 รายการ"));
  assert.equal(lines[lines.length - 1], "<https://mars.example.com/website-monitor/links/m1|เปิดรายงานใน Mars>");
  assert.ok(text.length <= MAX_MESSAGE_CHARS);
});

test("a rule with more URLs than shown says how many are left", () => {
  const text = auditMessage(input({ newByRule: [rule({ count: 4 })], broken: null }), null);
  assert.ok(text.includes("    … และอีก 1"));
});

test("score and error change texts", () => {
  const line = (o: Partial<AuditMessageInput>) => auditMessage(input({ ...o }), null).split("\n")[1];
  assert.match(line({ healthScore: 80, previousHealthScore: 85 }), /Health score \*80\* \(ลง 5\)/);
  assert.match(line({ healthScore: 85, previousHealthScore: 85 }), /Health score \*85\* \(เท่าเดิม\)/);
  assert.match(line({ healthScore: 90, previousHealthScore: null }), /^Health score \*90\* · /);
  assert.match(line({ errors: 5, previousErrors: 9 }), /Errors 5 \(ลด 4\)/);
  assert.match(line({ errors: 9, previousErrors: 9 }), /Errors 9 · /);
  assert.match(line({ errors: 9, previousErrors: null }), /Errors 9 · /);
});

test("owner line only when there is a new error issue or a new broken link", () => {
  const mention = [{ memberId: "U012ABCDEF", name: "กิ๊ก" }];
  const none = input({ newByRule: [rule({ rule: "description_missing", level: "warning" })], broken: brokenReport([target({ isNew: false })]) });
  assert.ok(!auditMessage(none, null, mention).includes("<@U012ABCDEF>"));
  const newBroken = input({ newByRule: [], broken: brokenReport([target({ isNew: true })]) });
  assert.ok(auditMessage(newBroken, null, mention).includes("<@U012ABCDEF>"));
  assert.ok(auditMessage(input({ broken: null }), null, mention).includes("<@U012ABCDEF>"));
  assert.ok(!auditMessage(input(), null, []).includes("<@"));
});

test("short form: nothing new and errors still open", () => {
  const text = auditMessage(input({ newByRule: [], broken: null, fixedIssues: 0 }), "https://mars.example.com");
  assert.ok(text.includes("ไม่พบปัญหาใหม่ในรอบนี้ ยังมี Errors 12 รายการที่ยังไม่ได้แก้"));
  assert.ok(!text.includes("*ปัญหาใหม่รอบนี้*"));
  assert.ok(!text.includes("*ลิงก์เสีย"));
  assert.ok(!text.includes("แก้แล้วรอบนี้"));
});

test("short form: no errors at all", () => {
  const text = auditMessage(input({ newByRule: [], broken: null, errors: 0, previousErrors: 0 }), null);
  assert.ok(text.includes("ไม่พบปัญหาใหม่ในรอบนี้ ไม่พบปัญหาระดับ Error"));
});

test("the broken links section is left out for null or no targets", () => {
  assert.ok(!auditMessage(input({ broken: null }), null).includes("*ลิงก์เสีย"));
  assert.ok(!auditMessage(input({ broken: brokenReport([]) }), null).includes("*ลิงก์เสีย"));
});

test("at most 6 rules and 5 broken targets are listed", () => {
  const many = Array.from({ length: 9 }, (_, i) => rule({ rule: "title_missing", count: 9 - i }));
  const targets = Array.from({ length: 8 }, (_, i) => target({ url: `https://example.com/gone${i}` }));
  const text = auditMessage(input({ newByRule: many, broken: brokenReport(targets) }), null);
  assert.equal(text.split("\n").filter((l) => l.startsWith(":red_circle:")).length, 6);
  assert.equal((text.match(/`404` <https:\/\/example\.com\/gone/g) ?? []).length, 5);
  assert.ok(text.includes("และอีก 3 ลิงก์"));
});

test("pages linking to a broken URL are listed in the broken links section only", () => {
  const linking = rule({ rule: "links_to_broken", count: 2 });
  const withSection = auditMessage(input({ newByRule: [linking], broken: brokenReport([target({ isNew: true })]) }), null);
  assert.ok(!withSection.includes("หน้ามีลิงก์ไปหน้าเสีย"));
  assert.ok(!withSection.includes("*ปัญหาใหม่รอบนี้*"));
  assert.ok(withSection.includes("*ลิงก์เสีย (ต้องแก้ที่หน้าไหน)*"));
  const withoutSection = auditMessage(input({ newByRule: [linking], broken: null }), null);
  assert.ok(withoutSection.includes(":red_circle: หน้ามีลิงก์ไปหน้าเสีย: 2 URL"));
});

test("truncated crawl adds a line", () => {
  assert.ok(auditMessage(input({ truncated: true }), null).includes("สแกนไม่ครบทุกหน้า (ถึงจำนวนสูงสุดของการสแกน 1 รอบ)"));
  assert.ok(!auditMessage(input({ truncated: false }), null).includes("สแกนไม่ครบ"));
});

test("no report link without appUrl; a bare host gets https", () => {
  assert.ok(!auditMessage(input(), null).includes("เปิดรายงานใน Mars"));
  assert.ok(auditMessage(input(), "mars.example.com/").endsWith("<https://mars.example.com/website-monitor/links/m1|เปิดรายงานใน Mars>"));
});

test("the length is capped by whole lines; header and report link are kept", () => {
  const long = (i: number) => `https://example.com/${"x".repeat(100)}-${i}`;
  const rules = Array.from({ length: 6 }, (_, i) => rule({ count: 50, urls: [long(i), long(i + 1), long(i + 2)] }));
  const targets = Array.from({ length: 5 }, (_, i) =>
    target({
      url: long(i),
      inlinkCount: 3,
      sources: [1, 2, 3].map((n) => ({ url: long(n * 10 + i), anchor: "a".repeat(80), area: "content" })),
    }),
  );
  const text = auditMessage(input({ newByRule: rules, broken: brokenReport(targets), truncated: true }), "https://mars.example.com");
  assert.ok(text.length <= MAX_MESSAGE_CHARS, `length ${text.length}`);
  const lines = text.split("\n");
  assert.ok(lines[0].startsWith(":mag: *SITE AUDIT*"));
  assert.ok(lines[1].startsWith("Health score"));
  assert.equal(lines[lines.length - 1], "<https://mars.example.com/website-monitor/links/m1|เปิดรายงานใน Mars>");
  assert.ok(text.includes("… ดูทั้งหมดในรายงาน"));
  assert.ok(text.includes("สแกนไม่ครบทุกหน้า"));
  // No line is cut in the middle: every opened <...| link is closed.
  for (const l of lines) assert.equal((l.match(/</g) ?? []).length, (l.match(/>/g) ?? []).length);
});

test("text from the site is escaped and the cut note is absent when nothing was cut", () => {
  const text = auditMessage(input({ newByRule: [rule({ urls: ["https://example.com/p?a=1&b=<2>|x"] , count: 1 })], broken: null }), null);
  assert.ok(text.includes("<https://example.com/p?a=1&amp;b=&lt;2&gt;%7Cx|"));
  assert.ok(!text.includes("ดูทั้งหมดในรายงาน"));
});
