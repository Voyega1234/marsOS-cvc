import assert from "node:assert/strict";
import { BLOCKS, blockById, blocksOf } from "./blocks";
import { buildSlides, blockText } from "./slides";
import type { MarsReport, SourceResult } from "./types";

// registry: ids unique, prefixed with their source, every id found again
const seen = new Set<string>();
for (const [source, list] of Object.entries(BLOCKS)) {
  for (const b of list) {
    assert.equal(b.source, source);
    assert.ok(b.id.startsWith(`${source}.`), b.id);
    assert.ok(!seen.has(b.id), `duplicate ${b.id}`);
    seen.add(b.id);
    assert.equal(blockById(b.id), b);
  }
}

const period = { from: "2026-11-01", to: "2026-11-30", label: "พฤศจิกายน 2026", compareFrom: "2026-10-01", compareTo: "2026-10-31", compareLabel: "ตุลาคม 2026" };
const empty = { source: "articles", target: { id: "p", name: "P" }, period, empty: true, emptyReason: "ไม่มี", data: null, facts: {}, tables: [], notes: [] } as unknown as SourceResult;
assert.deepEqual(blocksOf(empty), []);

const gsc = {
  source: "gsc", target: { id: "p", name: "P" }, period, empty: false, data: {
    overview: {}, daily: [], dailyPrev: [], queries: [{ query: "a" }], pages: [], positionBuckets: { current: [{ bucket: "1-3", count: 2 }], previous: [] },
    strikingDistance: [], lowCtr: [], cannibalization: [], devices: [{ label: "mobile" }], countries: [], uploadedArticles: [],
  }, facts: {}, tables: [], notes: ["หมายเหตุ"],
} as unknown as SourceResult;
assert.deepEqual(blocksOf(gsc).map((b) => b.id), ["gsc.kpi-trend", "gsc.buckets", "gsc.queries", "gsc.devices-countries"]);

const base = { id: "r", createdAt: "2026-12-01T00:00:00Z", request: "x", period, subject: "S", results: [empty, gsc], usage: undefined } as unknown as MarsReport;
const noAi = buildSlides({ ...base, analysis: null });
assert.deepEqual(noAi.map((s) => s.n), [1, 2, 3, 4, 5]); // cover + 4 gsc blocks, empty source skipped
assert.deepEqual(noAi.slice(1).map((s) => (s.kind === "block" ? s.block.id : s.kind)), ["gsc.kpi-trend", "gsc.buckets", "gsc.queries", "gsc.devices-countries"]);
assert.deepEqual(noAi[1].kind === "block" && noAi[1].notes, ["หมายเหตุ"]);
assert.deepEqual(noAi[2].kind === "block" && noAi[2].notes, []);

// new report: text comes from its own block only
const fresh = { ...base, analysis: { title: "t", summary: ["สรุป"], highlights: [], actions: [{ priority: "high", title: "ทำ", reason: "เพราะ", source: "gsc" }], unverified: [], sections: { gsc: { headline: "", paragraphs: [], watch: [], blocks: { "gsc.queries": { headline: "หัว", points: ["ข้อ"] } } } } } } as unknown as MarsReport;
const deck = buildSlides(fresh);
assert.deepEqual(deck.map((s) => s.kind), ["cover", "summary", "block", "block", "block", "block", "actions"]);
assert.deepEqual(deck.map((s) => s.n), [1, 2, 3, 4, 5, 6, 7]);
const q = deck.find((s) => s.kind === "block" && s.block.id === "gsc.queries");
assert.deepEqual(q && q.kind === "block" && q.text, { headline: "หัว", lines: ["ข้อ"], watch: [] });
assert.equal(deck[2].kind === "block" && deck[2].text, null);

// old report: per-source text sits on the first slide of the source only
const old = { ...base, analysis: { title: "t", summary: [], highlights: [], actions: [], unverified: [], sections: { gsc: { headline: "เก่า", paragraphs: ["ย่อหน้า"], watch: ["ดู"] } } } } as unknown as MarsReport;
const oldDeck = buildSlides(old).filter((s) => s.kind === "block");
assert.deepEqual(oldDeck[0].kind === "block" && oldDeck[0].text, { headline: "เก่า", lines: ["ย่อหน้า"], watch: ["ดู"] });
assert.equal(oldDeck[1].kind === "block" && oldDeck[1].text, null);

// a block the AI does not write gets no text even when it is first
const latest = blockById("brand-radar.latest")!;
assert.equal(blockText(fresh, "brand-radar", latest, true), null);

// slides left out in the plan are gone and the numbers close up
const fewer = buildSlides({ ...fresh, hidden: ["gsc.buckets", "gsc.queries"] });
assert.deepEqual(fewer.map((s) => (s.kind === "block" ? s.block.id : s.kind)), ["cover", "summary", "gsc.kpi-trend", "gsc.devices-countries", "actions"]);
assert.deepEqual(fewer.map((s) => s.n), [1, 2, 3, 4, 5]);
console.log("mars-report slides: ok");
