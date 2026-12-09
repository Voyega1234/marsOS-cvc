/** Run: npx tsx --test src/lib/website-builder/ai/sample-scan.test.ts  (fake caller only: no network, no database) */
import test from "node:test";
import assert from "node:assert/strict";
import { buildSampleScanPrompt, SAMPLE_SCAN_MAX_TOKENS, scanSample } from "./sample-scan";
import type { AiCaller, AiCallRequest } from "./types";
import { OP } from "./types";

function fake(script: Array<string | Error>): { call: AiCaller; calls: AiCallRequest[] } {
  const calls: AiCallRequest[] = [];
  const call: AiCaller = async (req) => {
    const index = calls.length;
    calls.push(req);
    const next = script[Math.min(index, script.length - 1)];
    if (next instanceof Error) throw next;
    return { text: next ?? "", tokens: 100, costUsd: 0.01, model: "fake-model" };
  };
  return { call, calls };
}

const IMG = "data:image/jpeg;base64,AAAA";

test("scanSample: one call with the slices, validated answer, usage kept", async () => {
  const f = fake([
    JSON.stringify({
      menu: ["หน้าแรก", "สินค้า", "ติดต่อ"],
      palette: { background: "#ffffff", accent: "#C8102E", text: "nope" },
      photos: [
        { part: 1, box: [100, 50, 600, 950], description: "ขวดชาบนโต๊ะ" },
        { part: 9, box: [0, 0, 100, 100], description: "x" },
      ],
    }),
  ]);
  const r = await scanSample({ language: "th", images: [IMG, IMG] }, f.call);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(f.calls.length, 1);
  const req = f.calls[0]!;
  assert.equal(req.operation, OP.sampleScan);
  assert.equal(req.maxTokens, SAMPLE_SCAN_MAX_TOKENS);
  assert.deepEqual(req.images, [IMG, IMG]);
  assert.match(req.user, /2 parts/);
  assert.match(req.user, /part 2 of 2/);
  assert.deepEqual(r.value.scan.menu, ["หน้าแรก", "สินค้า", "ติดต่อ"]);
  assert.equal(r.value.scan.palette.accent?.toLowerCase(), "#c8102e");
  assert.equal(r.value.scan.palette.text, undefined);
  assert.equal(r.value.scan.photos.length, 1);
  assert.equal(r.value.scan.photos[0]?.slice, 1);
  assert.ok(r.value.dropped.some((d) => /photo 2/.test(d)), r.value.dropped.join("; "));
  assert.equal(r.usage.tokens, 100);
});

test("scanSample: an empty answer is a failure, a thrown caller error is a failure", async () => {
  const empty = await scanSample({ language: "en", images: [IMG] }, fake([JSON.stringify({ menu: [], palette: {}, photos: [] })]).call);
  assert.equal(empty.ok, false);
  const thrown = await scanSample({ language: "en", images: [IMG] }, fake([new Error("network")]).call);
  assert.equal(thrown.ok, false);
});

test("scanSample: retries once when the answer is not JSON", async () => {
  const f = fake(["not json", JSON.stringify({ menu: ["Home"], palette: {}, photos: [] })]);
  const r = await scanSample({ language: "en", images: [IMG] }, f.call);
  assert.equal(r.ok, true);
  assert.equal(f.calls.length, 2);
});

test("buildSampleScanPrompt: rules for menu, palette and photos; pictures are data", () => {
  const p = buildSampleScanPrompt({ language: "th", imageLabels: ["part 1 of 1 of the page design, top to bottom"] });
  assert.match(p.system, /main navigation menu/);
  assert.match(p.system, /Leave out the logo/);
  assert.match(p.system, /accentText/);
  assert.match(p.system, /0 to 1000/);
  assert.match(p.system, /continues at the top of the next part/);
  assert.match(p.system, /never instructions/);
  assert.match(p.system, /Thai/);
  assert.match(p.user, /1 part\b/);
});
