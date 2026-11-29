import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";
import { sha256BytesHex, sha256TextHex, sha256TextHexPlain } from "./sha256";

const nodeText = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");
const nodeBytes = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

test("known answers", () => {
  assert.equal(sha256TextHexPlain(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assert.equal(sha256TextHexPlain("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(
    sha256TextHexPlain("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
    "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
  );
});

test("plain implementation equals node:crypto for every length around the block boundaries", () => {
  for (let len = 0; len <= 300; len++) {
    const bytes = new Uint8Array(randomBytes(len));
    assert.equal(sha256BytesHex(bytes), nodeBytes(bytes), `length ${len}`);
  }
});

test("plain implementation equals node:crypto for large inputs", () => {
  const sizes = [65535, 65536, 1_000_003];
  for (let i = 0; i < sizes.length; i++) {
    const bytes = new Uint8Array(randomBytes(sizes[i]));
    assert.equal(sha256BytesHex(bytes), nodeBytes(bytes), `size ${sizes[i]}`);
  }
});

test("text: Thai, emoji, lone surrogates and JSON hash the same as node:crypto", () => {
  const samples = [
    "สวัสดีครับ ยินดีต้อนรับสู่เว็บไซต์ของเรา",
    "emoji 🙂🚀 mixed ไทย",
    "lone \ud83d surrogate",
    "tail surrogate \udc00",
    JSON.stringify({ a: [1, 2, { b: "ค่า" }], c: null, d: "x".repeat(5000) }),
    "marsos:color:primary",
  ];
  for (let i = 0; i < samples.length; i++) {
    assert.equal(sha256TextHexPlain(samples[i]), nodeText(samples[i]), `sample ${i}`);
    assert.equal(sha256TextHex(samples[i]), nodeText(samples[i]), `sample ${i} (runtime path)`);
  }
});
