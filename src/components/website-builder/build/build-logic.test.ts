import test from "node:test";
import assert from "node:assert/strict";
import {
  channelsEqual, checkAssetFile, checkScreenshotFile, checkSourceFile, cleanChannels, fitsScreenshotLimits, homeItem,
  itemsFromPlan, markBuilding, markDone, markFailed, nextToStart, pickQuality, progress, restore, retry, sourcesReady,
  type BuildItem,
} from "./build-logic";
import type { SourceDto } from "@/lib/website-builder/sources/types";

const plan = ["a", "b", "c", "d"].map((k, i) => ({
  key: k, sections: 5, page: { id: "p" + k, title: "T" + k, slug: k, isHome: i === 1 },
}));
const fresh = (): BuildItem[] => itemsFromPlan(plan);

const src = (kind: SourceDto["kind"], chars: number): SourceDto => ({
  id: "x", kind, name: "n", sizeBytes: 1, chars, preview: "", meta: {}, createdAt: "",
});

test("itemsFromPlan queues every page in plan order", () => {
  const items = fresh();
  assert.deepEqual(items.map((i) => i.key), ["a", "b", "c", "d"]);
  assert.ok(items.every((i) => i.status === "queued"));
  assert.equal(items[0].pageId, "pa");
});

test("nextToStart starts at most two and keeps plan order", () => {
  assert.deepEqual(nextToStart(fresh(), { running: true, stopped: false }), ["a", "b"]);
});

test("nextToStart counts pages already in flight", () => {
  const items = markBuilding(fresh(), "a");
  assert.deepEqual(nextToStart(items, { running: true, stopped: false }), ["b"]);
  assert.deepEqual(nextToStart(markBuilding(items, "b"), { running: true, stopped: false }), []);
});

test("nextToStart starts nothing when stopped or not running", () => {
  assert.deepEqual(nextToStart(fresh(), { running: true, stopped: true }), []);
  assert.deepEqual(nextToStart(fresh(), { running: false, stopped: false }), []);
});

test("a failed page does not block the others", () => {
  let items = markFailed(markBuilding(fresh(), "a"), "a", "boom");
  items = markBuilding(items, "b");
  assert.deepEqual(nextToStart(items, { running: true, stopped: false }), ["c"]);
});

test("markDone stores the answer", () => {
  const items = markDone(markBuilding(fresh(), "a"), "a", { pageId: "pa", dropped: ["x"], needsImage: ["hero"] });
  assert.equal(items[0].status, "done");
  assert.deepEqual(items[0].dropped, ["x"]);
  assert.deepEqual(items[0].needsImage, ["hero"]);
  assert.equal(items[0].builtPageId, "pa");
});

test("retry requeues only failed pages and clears the error", () => {
  let items = markFailed(fresh(), "a", "boom");
  items = retry(items, "a");
  assert.equal(items[0].status, "queued");
  assert.equal(items[0].error, undefined);
  const done = markDone(fresh(), "b", { pageId: "pb" });
  assert.equal(retry(done, "b")[1].status, "done");
});

test("progress counts done pages and detects completion", () => {
  let items = fresh();
  assert.deepEqual(progress(items), { done: 0, total: 4, failed: 0, percent: 0, allDone: false });
  items = markFailed(markDone(items, "a", { pageId: "pa" }), "b", "x");
  assert.deepEqual(progress(items), { done: 1, total: 4, failed: 1, percent: 25, allDone: false });
  for (const k of ["b", "c", "d"]) items = markDone(items, k, { pageId: "p" + k });
  assert.equal(progress(items).allDone, true);
  assert.equal(progress([]).allDone, false);
});

test("homeItem prefers the home page then the first", () => {
  assert.equal(homeItem(fresh())?.key, "b");
  assert.equal(homeItem(fresh().map((i) => ({ ...i, isHome: false })))?.key, "a");
  assert.equal(homeItem([]), null);
});

test("restore turns building into queued and keeps the rest", () => {
  const items = markFailed(markDone(markBuilding(fresh(), "c"), "a", { pageId: "pa" }), "d", "bad");
  const saved = JSON.parse(JSON.stringify({ planJobId: "job1", items: markBuilding(items, "b") }));
  const r = restore(saved);
  assert.ok(r);
  assert.equal(r.planJobId, "job1");
  assert.deepEqual(r.items.map((i) => i.status), ["done", "queued", "queued", "failed"]);
});

test("restore rejects malformed data", () => {
  assert.equal(restore(null), null);
  assert.equal(restore("x"), null);
  assert.equal(restore({ planJobId: "", items: fresh() }), null);
  assert.equal(restore({ planJobId: "j", items: [] }), null);
  assert.equal(restore({ planJobId: "j", items: [{ key: "a" }] }), null);
  assert.equal(restore({ planJobId: "j", items: [{ ...fresh()[0], status: "weird" }] }), null);
});

test("fitsScreenshotLimits checks slice count, slice size and total", () => {
  assert.equal(fitsScreenshotLimits([700_000, 700_000, 700_000, 700_000]), true);
  assert.equal(fitsScreenshotLimits([700_001]), false);
  assert.equal(fitsScreenshotLimits([700_000, 700_000, 700_000, 700_000, 700_000]), false);
  assert.equal(fitsScreenshotLimits([]), false);
  assert.equal(fitsScreenshotLimits([1, 1, 1, 1, 1, 1]), false);
});

test("pickQuality walks the ladder down and gives up", () => {
  assert.equal(pickQuality(() => [100_000]), 0.8);
  assert.equal(pickQuality((q) => [q > 0.65 ? 800_000 : 100_000]), 0.6);
  assert.equal(pickQuality((q) => [q > 0.45 ? 800_000 : 100_000]), 0.4);
  assert.equal(pickQuality(() => [800_000]), null);
});

test("checkSourceFile enforces type, size and count", () => {
  assert.equal(checkSourceFile({ name: "a.docx", size: 1000 }, 0), null);
  assert.equal(checkSourceFile({ name: "a.json", size: 1000 }, 3), null);
  assert.ok(checkSourceFile({ name: "a.exe", size: 1000 }, 0));
  assert.ok(checkSourceFile({ name: "a.docx", size: 5 * 1024 * 1024 }, 0));
  assert.ok(checkSourceFile({ name: "a.docx", size: 1000 }, 10));
});

test("checkScreenshotFile and checkAssetFile", () => {
  assert.equal(checkScreenshotFile({ type: "image/png", size: 1000 }, 2), null);
  assert.ok(checkScreenshotFile({ type: "image/png", size: 1000 }, 3));
  assert.ok(checkScreenshotFile({ type: "image/gif", size: 1000 }, 0));
  assert.equal(checkAssetFile({ type: "image/gif", size: 1000 }), null);
  assert.ok(checkAssetFile({ type: "image/png", size: 5 * 1024 * 1024 }));
  assert.ok(checkAssetFile({ type: "application/pdf", size: 10 }));
});

test("sourcesReady needs a readable source, a screenshot or a note", () => {
  assert.equal(sourcesReady({ sources: [], note: "" }), false);
  assert.equal(sourcesReady({ sources: [src("doc", 0)], note: "  " }), false);
  assert.equal(sourcesReady({ sources: [src("doc", 10)], note: "" }), true);
  assert.equal(sourcesReady({ sources: [src("screenshot", 0)], note: "" }), true);
  assert.equal(sourcesReady({ sources: [], note: "เน้นสินค้า" }), true);
});

test("cleanChannels trims, drops empty entries and caps lists", () => {
  const c = cleanChannels({ facebook: "  https://f.com/x ", phones: [" 081 ", "", "  "], youtube: ["a", "b", "c", "d", "e", "f", "g"] });
  assert.equal(c.facebook, "https://f.com/x");
  assert.deepEqual(c.phones, ["081"]);
  assert.equal(c.youtube.length, 6);
  assert.equal(c.address, "");
});

test("channelsEqual ignores blanks and whitespace only", () => {
  assert.equal(channelsEqual({ phones: ["081", ""] }, { phones: ["081"] }), true);
  assert.equal(channelsEqual({ line: " @x " }, { line: "@x" }), true);
  assert.equal(channelsEqual({ line: "@x" }, { line: "@y" }), false);
});
