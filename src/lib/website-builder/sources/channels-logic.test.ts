import test from "node:test";
import assert from "node:assert/strict";
import { channelsFilled, normalizeChannels } from "./channels-logic";
import { CHANNEL_LIMITS, EMPTY_CHANNELS } from "./types";

test("non-object input gives an empty copy", () => {
  for (const x of [null, undefined, 5, "x", []]) {
    const r = normalizeChannels(x);
    assert.deepEqual(r.value, EMPTY_CHANNELS);
    assert.notEqual(r.value, EMPTY_CHANNELS);
    assert.notEqual(r.value.youtube, EMPTY_CHANNELS.youtube);
    assert.equal(r.problems.length, 0);
  }
});

test("good values pass through normalised", () => {
  const r = normalizeChannels({
    youtube: "https://youtu.be/dQw4w9WgXcQ",
    youtubeChannel: "www.youtube.com/@brand",
    facebook: "facebook.com/brand",
    instagram: "https://instagram.com/brand",
    tiktok: "https://www.tiktok.com/@brand",
    line: "@brand",
    phones: ["02-123 4567"],
    emails: ["Info@Example.com"],
    address: "  1 Road  ",
    mapUrl: "https://maps.google.com/?q=1",
  });
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.value.youtube, ["https://www.youtube.com/watch?v=dQw4w9WgXcQ"]);
  assert.equal(r.value.facebook, "https://facebook.com/brand");
  assert.equal(r.value.youtubeChannel, "https://www.youtube.com/@brand");
  assert.equal(r.value.line, "https://line.me/R/ti/p/@brand");
  assert.deepEqual(r.value.phones, ["02-123 4567"]);
  assert.deepEqual(r.value.emails, ["info@example.com"]);
  assert.equal(r.value.address, "1 Road");
  assert.equal(channelsFilled(r.value), 10);
});

test("plain LINE id and line.me URL", () => {
  assert.equal(normalizeChannels({ line: "brand_1" }).value.line, "https://line.me/R/ti/p/~brand_1");
  assert.equal(normalizeChannels({ line: "https://lin.ee/abc" }).value.line, "https://lin.ee/abc");
  const bad = normalizeChannels({ line: "https://example.com/x" });
  assert.equal(bad.value.line, "");
  assert.equal(bad.problems.length, 1);
});

test("wrong hosts are dropped with a problem", () => {
  const r = normalizeChannels({
    facebook: "https://example.com/a",
    instagram: "https://facebook.com/a",
    tiktok: "https://example.com",
    youtubeChannel: "https://vimeo.com/a",
  });
  assert.equal(r.value.facebook, "");
  assert.equal(r.value.instagram, "");
  assert.equal(r.value.tiktok, "");
  assert.equal(r.value.youtubeChannel, "");
  assert.equal(r.problems.length, 4);
});

test("javascript: URLs are rejected", () => {
  const r = normalizeChannels({ mapUrl: "javascript:alert(1)", facebook: "javascript:alert(1)" });
  assert.equal(r.value.mapUrl, "");
  assert.equal(r.value.facebook, "");
  assert.equal(r.problems.length, 2);
});

test("youtube dedupe, bad link and cap", () => {
  const ids = ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc", "ddddddddddd", "eeeeeeeeeee", "fffffffffff", "ggggggggggg"];
  const r = normalizeChannels({ youtube: [...ids.map((i) => `https://youtu.be/${i}`), "https://youtu.be/aaaaaaaaaaa", "https://example.com"] });
  assert.equal(r.value.youtube.length, CHANNEL_LIMITS.youtube);
  assert.ok(r.problems.length >= 1);
  const d = normalizeChannels({ youtube: ["https://youtu.be/aaaaaaaaaaa", "https://www.youtube.com/watch?v=aaaaaaaaaaa"] });
  assert.equal(d.value.youtube.length, 1);
  const b = normalizeChannels({ youtube: ["https://example.com"] });
  assert.equal(b.value.youtube.length, 0);
  assert.equal(b.problems.length, 1);
});

test("phones and emails: validation, dedupe, caps", () => {
  const r = normalizeChannels({ phones: ["abc", "12", "081-234-5678", "081-234-5678", "0822222222", "0833333333", "0844444444"], emails: ["bad", "a@b.co", "A@B.co", "c@d.co", "e@f.co", "g@h.co"] });
  assert.deepEqual(r.value.phones, ["081-234-5678", "0822222222", "0833333333"]);
  assert.deepEqual(r.value.emails, ["a@b.co", "c@d.co", "e@f.co"]);
  assert.ok(r.problems.length >= 4);
});

test("address cap, markup removal, over-long URL", () => {
  const r = normalizeChannels({ address: "<b>" + "x".repeat(400), facebook: "https://facebook.com/" + "a".repeat(600) });
  assert.equal(r.value.address.length, CHANNEL_LIMITS.addressChars);
  assert.ok(!r.value.address.includes("<"));
  assert.equal(r.value.facebook, "");
  assert.equal(r.problems.length, 1);
});

test("channelsFilled counts arrays once", () => {
  assert.equal(channelsFilled(EMPTY_CHANNELS), 0);
  assert.equal(channelsFilled({ ...EMPTY_CHANNELS, phones: ["1", "2"], address: "a" }), 2);
});
