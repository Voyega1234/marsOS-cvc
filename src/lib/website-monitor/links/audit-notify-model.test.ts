import test from "node:test";
import assert from "node:assert/strict";
import { buildBrokenReport, manualNote, type OpenIssueRow } from "./audit-notify-model";

const monitor = { id: "m1", name: "Shop", url: "https://example.com" };
const opts = { newSince: new Date("2026-12-10T00:00:00Z"), fixedCount: 2, pagesScanned: 400 };

function row(over: Partial<OpenIssueRow> = {}): OpenIssueRow {
  return {
    targetUrl: "https://example.com/gone",
    targetHash: "t1",
    httpStatus: 404,
    error: null,
    sourceUrl: "https://example.com/a",
    sourceHash: "s1",
    anchor: "Read",
    area: "content",
    inlinkCount: 1,
    lastOkAt: null,
    firstSeenAt: new Date("2026-11-01T00:00:00Z"),
    ...over,
  };
}

test("no rows gives no report", () => {
  assert.equal(buildBrokenReport([], monitor, opts), null);
});

test("rows of one target group into one target with the largest inlink count and its sources", () => {
  const report = buildBrokenReport(
    [
      row({ sourceUrl: "https://example.com/b", sourceHash: "s2", inlinkCount: 5 }),
      row({ sourceUrl: "https://example.com/a", sourceHash: "s1", inlinkCount: 5 }),
      row({ targetHash: "t2", targetUrl: "https://example.com/other", sourceUrl: "https://example.com/a", sourceHash: "s1" }),
    ],
    monitor,
    opts,
  )!;
  assert.equal(report.targets.length, 2);
  const gone = report.targets.find((t) => t.url === "https://example.com/gone")!;
  assert.equal(gone.inlinkCount, 5);
  assert.deepEqual(gone.sources.map((s) => s.url), ["https://example.com/a", "https://example.com/b"]);
  assert.equal(report.pagesAffected, 2);
  assert.equal(report.fixedCount, 2);
  assert.equal(report.pagesScanned, 400);
  assert.deepEqual(report.monitor, monitor);
});

test("isNew is true when one row was first seen at or after newSince, false without newSince", () => {
  const rows = [
    row({ sourceHash: "s1", firstSeenAt: new Date("2026-11-01T00:00:00Z") }),
    row({ sourceUrl: "https://example.com/b", sourceHash: "s2", firstSeenAt: new Date("2026-12-10T00:00:00Z") }),
    row({ targetHash: "t2", targetUrl: "https://example.com/old", firstSeenAt: new Date("2026-11-01T00:00:00Z") }),
  ];
  const report = buildBrokenReport(rows, monitor, opts)!;
  assert.equal(report.targets.find((t) => t.url.endsWith("/gone"))!.isNew, true);
  assert.equal(report.targets.find((t) => t.url.endsWith("/old"))!.isNew, false);
  assert.equal(report.newCount, 1);
  const none = buildBrokenReport(rows, monitor, { ...opts, newSince: null })!;
  assert.equal(none.targets.every((t) => !t.isNew), true);
  assert.equal(none.newCount, 0);
});

test("a target nobody links to keeps no source and adds no page", () => {
  const report = buildBrokenReport(
    [row({ sourceHash: "", sourceUrl: "", anchor: null, area: "none", inlinkCount: 0, lastOkAt: new Date("2026-11-20T00:00:00Z") })],
    monitor,
    opts,
  )!;
  assert.deepEqual(report.targets[0].sources, []);
  assert.equal(report.targets[0].inlinkCount, 0);
  assert.equal(report.pagesAffected, 0);
  assert.equal(report.targets[0].lastOkAt?.toISOString(), "2026-11-20T00:00:00.000Z");
});

test("sources are sorted by area then URL, targets by URL", () => {
  const report = buildBrokenReport(
    [
      row({ targetHash: "t2", targetUrl: "https://example.com/z", sourceUrl: "https://example.com/m", sourceHash: "s9" }),
      row({ sourceUrl: "https://example.com/b", sourceHash: "s2", area: "footer" }),
      row({ sourceUrl: "https://example.com/z", sourceHash: "s3", area: "content" }),
      row({ sourceUrl: "https://example.com/a", sourceHash: "s1", area: "content" }),
    ],
    monitor,
    opts,
  )!;
  assert.deepEqual(report.targets.map((t) => t.url), ["https://example.com/gone", "https://example.com/z"]);
  assert.deepEqual(report.targets[0].sources.map((s) => s.url), ["https://example.com/a", "https://example.com/z", "https://example.com/b"]);
});

test("manualNote names the report time in Bangkok", () => {
  assert.equal(manualNote(new Date("2026-12-14T20:30:00Z")), "ส่งด้วยมือจากหน้า Site Audit · รายงานรอบ 2026-12-15 03:30");
});
