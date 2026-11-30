import test from "node:test";
import assert from "node:assert/strict";
import { describeHttp } from "./check";
import { WM_SAMPLES, sampleMessage } from "./samples";
import { testMessageFor } from "./slack";

const NOW = new Date("2026-01-01T07:05:09Z");

test("every sample has its own key and builds a message that is marked as a sample", () => {
  assert.equal(new Set(WM_SAMPLES.map((s) => s.key)).size, WM_SAMPLES.length);
  for (const s of WM_SAMPLES) {
    const text = sampleMessage(s.key, NOW);
    assert.ok(text, s.key);
    const lines = text.split("\n");
    assert.equal(lines[0], `:test_tube: *ข้อความตัวอย่าง ไม่ใช่เหตุการณ์จริง* ${s.label}`);
    assert.match(lines[1], /เว็บตัวอย่าง \(https:\/\/example\.com\/\)$/, s.key);
    // A sample is about a made-up site: it must never tag a person or link to a monitor page.
    assert.doesNotMatch(text, /<@|Open in Mars/, s.key);
  }
  assert.equal(sampleMessage("nope", NOW), null);
});

test("samples show the right colour and say what the problem is", () => {
  const meanings = new Set<string>();
  for (const s of WM_SAMPLES) {
    const event = s.build(NOW);
    const lines = sampleMessage(s.key, NOW)!.split("\n");
    if (event.type === "down") {
      assert.match(lines[1], /^:red_circle: \*DOWN\*/, s.key);
      const meaning = lines.find((l) => l.startsWith("อาการ: "));
      assert.ok(meaning, s.key);
      meanings.add(meaning);
      if (event.cause === "http_4xx" || event.cause === "http_5xx") assert.equal(event.detail, describeHttp(event.httpStatus!), s.key);
    }
    if (event.type === "blocked") {
      assert.match(lines[1], /^:large_yellow_circle: \*WARNING\*/, s.key);
      meanings.add(lines.find((l) => l.startsWith("อาการ: "))!);
    }
  }
  // Every sample that carries a meaning line shows a different one, so no format is sent twice.
  assert.equal(meanings.size, WM_SAMPLES.filter((s) => ["down", "blocked"].includes(s.build(NOW).type)).length);
  assert.match(sampleMessage("domain_expired", NOW)!, /Domain example\.com expired on/);
  assert.match(sampleMessage("domain_expiring", NOW)!, /expires in 14 days/);
});

test("the test message of a monitor tags its owners, or says that nobody is chosen", () => {
  assert.equal(testMessageFor(null), ":white_check_mark: *TEST* Test notification from Mars Website Monitor");
  const tagged = testMessageFor({ name: "Shop <b>", url: "https://shop.example/?a=1&b=2" }, [{ memberId: "U0TESTTEST1", name: "กิ๊ก" }], { index: 3, total: 25 });
  assert.deepEqual(tagged.split("\n"), [
    ":white_check_mark: *TEST* Test notification from Mars Website Monitor",
    "Website: Shop &lt;b&gt; (https://shop.example/?a=1&amp;b=2)",
    "โปรเจกต์ที่ 3 จาก 25",
    "<@U0TESTTEST1> พี่กิ๊กครับ",
  ]);
  const none = testMessageFor({ name: "Shop", url: "https://shop.example/" }, [{ memberId: "not-an-id", name: "กิ๊ก" }]);
  assert.deepEqual(none.split("\n").slice(1), ["Website: Shop (https://shop.example/)", "ผู้ดูแล: ยังไม่ได้เลือก"]);
});
