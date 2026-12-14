import assert from "node:assert/strict";
import { test } from "node:test";
import { groupBrokenTargets, openAtWhere, pickRound, wasOpenAt, type BrokenRow } from "./report-history";

const at = (day: number, hour = 0) => new Date(Date.UTC(2026, 10, day, hour));

function row(over: Partial<BrokenRow>): BrokenRow {
  return {
    targetHash: "t1",
    targetUrl: "https://example.com/gone",
    httpStatus: 404,
    error: null,
    internal: true,
    inlinkCount: 1,
    firstSeenAt: at(1),
    lastSeenAt: at(1),
    lastOkAt: null,
    resolvedAt: null,
    sourceHash: "s1",
    sourceUrl: "https://example.com/a",
    anchor: "link",
    area: "content",
    ...over,
  };
}

test("pickRound: no id, the newest id and an unknown id all answer the newest round", () => {
  const runs = [{ scanId: "c" }, { scanId: "b" }, { scanId: "a" }];
  for (const id of [null, undefined, "", "c", "nope"]) {
    const p = pickRound(runs, id);
    assert.equal(p.index, 0);
    assert.equal(p.run?.scanId, "c");
    assert.equal(p.previous?.scanId, "b");
    assert.equal(p.isLatest, true);
  }
});

test("pickRound: an earlier round answers itself and the round before it", () => {
  const runs = [{ scanId: "c" }, { scanId: "b" }, { scanId: "a" }];
  const mid = pickRound(runs, "b");
  assert.deepEqual([mid.index, mid.run?.scanId, mid.previous?.scanId, mid.isLatest], [1, "b", "a", false]);
  const first = pickRound(runs, "a");
  assert.deepEqual([first.index, first.run?.scanId, first.previous, first.isLatest], [2, "a", null, false]);
});

test("pickRound: an empty list", () => {
  assert.deepEqual(pickRound([], "a"), { index: -1, run: null, previous: null, isLatest: true });
});

test("wasOpenAt and openAtWhere describe the same rule", () => {
  const to = at(10);
  assert.equal(wasOpenAt({ firstSeenAt: at(5), resolvedAt: null }, to), true);
  assert.equal(wasOpenAt({ firstSeenAt: at(10), resolvedAt: null }, to), true, "first seen by the round itself");
  assert.equal(wasOpenAt({ firstSeenAt: at(11), resolvedAt: null }, to), false, "not found yet");
  assert.equal(wasOpenAt({ firstSeenAt: at(5), resolvedAt: at(10) }, to), false, "fixed by the round itself");
  assert.equal(wasOpenAt({ firstSeenAt: at(5), resolvedAt: at(12) }, to), true, "fixed later");
  assert.equal(wasOpenAt({ firstSeenAt: at(5), resolvedAt: at(8) }, to), false, "fixed before");
  assert.deepEqual(openAtWhere(to), { firstSeenAt: { lte: to }, OR: [{ resolvedAt: null }, { resolvedAt: { gt: to } }] });
});

test("groupBrokenTargets live: one entry per broken URL, open and fixed split, sources sorted", () => {
  const rows = [
    row({ sourceHash: "s2", sourceUrl: "https://example.com/b", inlinkCount: 3, lastSeenAt: at(9) }),
    row({ sourceHash: "s1", sourceUrl: "https://example.com/a", inlinkCount: 3, firstSeenAt: at(2), lastSeenAt: at(8) }),
    row({ sourceHash: "s3", sourceUrl: "https://example.com/c", resolvedAt: at(7) }),
    row({ targetHash: "t2", targetUrl: "https://example.com/old", resolvedAt: at(6), sourceHash: "", sourceUrl: "" }),
  ];
  const { open, fixed } = groupBrokenTargets(rows, { asOf: null, newSince: null });
  assert.equal(open.length, 1);
  assert.equal(open[0].inlinkCount, 3);
  assert.equal(open[0].firstSeenAt, at(1).toISOString());
  assert.equal(open[0].lastSeenAt, at(9).toISOString());
  assert.equal(open[0].resolvedAt, null);
  assert.equal(open[0].isNew, false);
  assert.deepEqual(open[0].sources.map((s) => s.url), ["https://example.com/a", "https://example.com/b"], "the resolved source is left out");
  assert.equal(fixed.length, 1);
  assert.equal(fixed[0].targetUrl, "https://example.com/old");
  assert.equal(fixed[0].resolvedAt, at(6).toISOString());
  assert.deepEqual(fixed[0].sources, [], "a target nobody links to has no source");
});

test("groupBrokenTargets live: new first, then most linked, then by URL; fixed by latest fix", () => {
  const rows = [
    row({ targetHash: "a", targetUrl: "https://example.com/a", inlinkCount: 9 }),
    row({ targetHash: "b", targetUrl: "https://example.com/b", inlinkCount: 1, firstSeenAt: at(10) }),
    row({ targetHash: "c", targetUrl: "https://example.com/c", inlinkCount: 9 }),
    row({ targetHash: "x", targetUrl: "https://example.com/x", resolvedAt: at(3) }),
    row({ targetHash: "y", targetUrl: "https://example.com/y", resolvedAt: at(4) }),
  ];
  const { open, fixed } = groupBrokenTargets(rows, { asOf: null, newSince: at(10) });
  assert.deepEqual(open.map((t) => [t.targetUrl.slice(-1), t.isNew]), [["b", true], ["a", false], ["c", false]]);
  assert.deepEqual(fixed.map((t) => t.targetUrl.slice(-1)), ["y", "x"]);
});

test("groupBrokenTargets as of an earlier round: later rows do not exist yet and later fixes are still open", () => {
  const rows = [
    row({ targetHash: "a", targetUrl: "https://example.com/a", firstSeenAt: at(5), resolvedAt: at(20) }),
    row({ targetHash: "b", targetUrl: "https://example.com/b", firstSeenAt: at(15) }),
    row({ targetHash: "c", targetUrl: "https://example.com/c", firstSeenAt: at(2), resolvedAt: at(8) }),
    row({ targetHash: "d", targetUrl: "https://example.com/d", firstSeenAt: at(10) }),
    row({ targetHash: "d", targetUrl: "https://example.com/d", firstSeenAt: at(18), sourceHash: "s9", sourceUrl: "https://example.com/z" }),
  ];
  const { open, fixed } = groupBrokenTargets(rows, { asOf: at(10), newSince: at(9) });
  assert.deepEqual(open.map((t) => t.targetUrl.slice(-1)), ["d", "a"], "d is new in this round, a is older");
  const a = open.find((t) => t.targetUrl.endsWith("/a"));
  assert.equal(a?.resolvedAt, null, "fixed on day 20, still open on day 10");
  const d = open.find((t) => t.targetUrl.endsWith("/d"));
  assert.equal(d?.isNew, true);
  assert.equal(d?.sources.length, 1, "the source found on day 18 is not part of day 10");
  assert.deepEqual(fixed.map((t) => t.targetUrl.slice(-1)), ["c"]);
  assert.equal(fixed[0].resolvedAt, at(8).toISOString());
});

test("groupBrokenTargets: an unknown area falls back to page", () => {
  const { open } = groupBrokenTargets([row({ area: "sidebar" })], { asOf: null, newSince: null });
  assert.equal(open[0].sources[0].area, "page");
});
