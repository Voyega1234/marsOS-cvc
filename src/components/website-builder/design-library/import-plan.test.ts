import test from "node:test";
import assert from "node:assert/strict";
import {
  batchBodyBytes,
  buildOrderReport,
  buildReport,
  buildThumbnailReport,
  bytesToBase64,
  checkManifestColumns,
  compareFileToManifest,
  compareVerify,
  orderVerdict,
  parseManifestRows,
  parseOrderCsv,
  planBatches,
  planOrderBatches,
  planThumbnailBatches,
  reportVerdict,
  thumbnailStyleIdOf,
  thumbnailVerdict,
  toImportItem,
  utf8Length,
  type ManifestRow,
} from "./import-plan";
import type { DesignImportItem, DesignOrderItem, DesignThumbnailItem, DesignVerifyRow } from "../../../lib/website-builder/design-library-types";

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

function csvRow(over: Record<string, string> = {}): Record<string, string> {
  return {
    name: "Acme",
    style_id: "s1",
    website_url: "https://acme.example",
    refero_url: "https://refero.example/s1",
    file: "styles/s1/DESIGN.md",
    bytes: "10",
    sha256: SHA_A,
    ...over,
  };
}

function item(id: string, md: string): DesignImportItem {
  return { name: id, styleId: id, websiteUrl: "", referoUrl: "", sha256: SHA_A, designMd: md };
}

function manifestRow(id: string, bytes = 10, sha = SHA_A): ManifestRow {
  return { name: id, styleId: id, websiteUrl: "", referoUrl: "", file: `${id}.md`, bytes, sha256: sha };
}

const LIMITS = { maxItemsPerBatch: 40, maxBatchBytes: 3_000_000 };

test("column check reports every missing column", () => {
  assert.deepEqual(checkManifestColumns([csvRow()]), { ok: true, missing: [] });
  const bad = csvRow();
  delete (bad as Record<string, string>).sha256;
  delete (bad as Record<string, string>).bytes;
  const res = checkManifestColumns([bad]);
  assert.equal(res.ok, false);
  assert.deepEqual(res.missing, ["bytes", "sha256"]);
  assert.equal(checkManifestColumns([]).ok, false);
});

test("manifest rows: valid, duplicate, bad sha and bad bytes", () => {
  const { rows, problems } = parseManifestRows([
    csvRow(),
    csvRow({ name: "Dup" }),
    csvRow({ style_id: "s2", sha256: "xyz" }),
    csvRow({ style_id: "s3", bytes: "12x" }),
    csvRow({ style_id: "s4", bytes: "999999999" }),
    csvRow({ style_id: "s5", sha256: SHA_B.toUpperCase() }),
  ]);
  assert.deepEqual(rows.map((r) => r.styleId), ["s1", "s5"]);
  assert.equal(rows[1].sha256, SHA_B);
  assert.deepEqual(problems.map((p) => p.styleId), ["s1", "s2", "s3", "s4"]);
});

test("file comparison catches byte length and sha256", () => {
  const row = manifestRow("s1", 10, SHA_A);
  assert.equal(compareFileToManifest(row, 10, SHA_A), null);
  assert.match(compareFileToManifest(row, 11, SHA_A) ?? "", /ขนาด/);
  assert.match(compareFileToManifest(row, 10, SHA_B) ?? "", /sha256/);
});

test("batches never exceed the item limit", () => {
  const items = Array.from({ length: 95 }, (_, i) => item(`s${i}`, "x"));
  const { batches, oversized } = planBatches(items, LIMITS);
  assert.equal(oversized.length, 0);
  assert.deepEqual(batches.map((b) => b.length), [40, 40, 15]);
  assert.equal(batches.flat().length, 95);
});

test("batches never exceed the byte limit, measured on the real request body", () => {
  const big = "é".repeat(200_000); // 2 bytes each in UTF-8
  const items = Array.from({ length: 20 }, (_, i) => item(`s${i}`, big));
  const { batches, oversized } = planBatches(items, LIMITS);
  assert.equal(oversized.length, 0);
  assert.ok(batches.length > 1);
  for (const b of batches) {
    assert.ok(batchBodyBytes(b) <= LIMITS.maxBatchBytes, `batch of ${b.length} is ${batchBodyBytes(b)} bytes`);
  }
  assert.equal(batches.flat().length, 20);
  assert.deepEqual(batches.flat().map((i) => i.styleId), items.map((i) => i.styleId));
});

test("an item too big to fit alone is set aside, the rest still batch", () => {
  const huge = item("huge", "x".repeat(3_100_000));
  const { batches, oversized } = planBatches([item("a", "1"), huge, item("b", "2")], LIMITS);
  assert.deepEqual(oversized.map((i) => i.styleId), ["huge"]);
  assert.deepEqual(batches.map((b) => b.map((i) => i.styleId)), [["a", "b"]]);
});

test("an item that fits exactly alone gets its own batch", () => {
  const base = utf8Length('{"items":[]}');
  const probe = item("p", "");
  const overhead = utf8Length(JSON.stringify(probe));
  const limit = base + overhead + 100;
  const exact = item("p", "y".repeat(100));
  const { batches, oversized } = planBatches([item("a", "1"), exact], { maxItemsPerBatch: 40, maxBatchBytes: limit });
  assert.equal(oversized.length, 0);
  assert.deepEqual(batches.map((b) => b.map((i) => i.styleId)), [["a"], ["p"]]);
  assert.ok(batchBodyBytes(batches[1]) <= limit);
});

test("report counts added, updated, unchanged, failed and not sent", () => {
  const report = buildReport({
    total: 8,
    preflight: [{ styleId: "bad1", reason: "sha256 ไม่ตรง" }],
    oversized: [],
    outcomes: [
      {
        styleIds: ["s1", "s2", "s3", "s4"],
        result: {
          added: 1, updated: 1, unchanged: 1, failed: 1,
          results: [
            { styleId: "s1", outcome: "added" },
            { styleId: "s2", outcome: "updated" },
            { styleId: "s3", outcome: "unchanged" },
            { styleId: "s4", outcome: "failed", error: "อ่านไม่ได้" },
          ],
        },
      },
      { styleIds: ["s5"], error: "HTTP 500" },
      { styleIds: ["s6", "s7"], skipped: true },
    ],
    verify: null,
  });
  assert.equal(report.added, 1);
  assert.equal(report.updated, 1);
  assert.equal(report.unchanged, 1);
  assert.equal(report.failed, 3); // bad1, s4, s5
  assert.equal(report.notSent, 2);
  assert.equal(report.complete, false);
  assert.equal(report.verifyStatus, "skipped");
  assert.deepEqual(report.problems.map((p) => p.styleId), ["bad1", "s4", "s5", "s6", "s7"]);
  assert.match(reportVerdict(report), /^ยังไม่ครบ/);
});

test("a response that leaves an item out counts as failed", () => {
  const report = buildReport({
    total: 2,
    preflight: [],
    oversized: [],
    outcomes: [{
      styleIds: ["s1", "s2"],
      result: { added: 1, updated: 0, unchanged: 0, failed: 0, results: [{ styleId: "s1", outcome: "added" }] },
    }],
    verify: null,
  });
  assert.equal(report.failed, 1);
  assert.equal(report.problems[0].styleId, "s2");
});

test("verify detects missing rows, sha256 and bytes mismatches", () => {
  const manifest = [manifestRow("s1"), manifestRow("s2"), manifestRow("s3"), manifestRow("s4", 10, SHA_A)];
  const rows: DesignVerifyRow[] = [
    { styleId: "s1", sha256: SHA_A, bytes: 10, name: "s1", websiteUrl: null, referoUrl: null },
    { styleId: "s2", sha256: SHA_B, bytes: 10, name: "s2", websiteUrl: null, referoUrl: null },
    { styleId: "s3", sha256: SHA_A, bytes: 11, name: "s3", websiteUrl: null, referoUrl: null },
    { styleId: "extra", sha256: SHA_A, bytes: 1, name: "x", websiteUrl: null, referoUrl: null },
  ];
  const cmp = compareVerify(manifest, rows);
  assert.equal(cmp.matched, 1);
  assert.deepEqual(cmp.problems.map((p) => p.styleId), ["s2", "s3", "s4"]);
  assert.match(cmp.problems[0].reason, /sha256/);
  assert.match(cmp.problems[1].reason, /bytes/);
  assert.match(cmp.problems[2].reason, /ไม่พบ/);
});

test("complete only when every manifest row is verified equal", () => {
  const manifest = [manifestRow("s1"), manifestRow("s2")];
  const good: DesignVerifyRow[] = manifest.map((m) => ({
    styleId: m.styleId, sha256: m.sha256, bytes: m.bytes, name: m.name, websiteUrl: null, referoUrl: null,
  }));
  const outcomes = [{
    styleIds: ["s1", "s2"],
    result: {
      added: 2, updated: 0, unchanged: 0, failed: 0,
      results: [{ styleId: "s1", outcome: "added" as const }, { styleId: "s2", outcome: "added" as const }],
    },
  }];
  const ok = buildReport({ total: 2, preflight: [], oversized: [], outcomes, verify: compareVerify(manifest, good) });
  assert.equal(ok.complete, true);
  assert.equal(reportVerdict(ok), "ครบ 2 รายการ เนื้อหาตรงกับต้นฉบับ");

  const short = buildReport({ total: 2, preflight: [], oversized: [], outcomes, verify: compareVerify(manifest, good.slice(0, 1)) });
  assert.equal(short.complete, false);
  assert.equal(short.verifyStatus, "mismatch");
  assert.equal(reportVerdict(short), "ยังไม่ครบ: ตรงกับต้นฉบับ 1 จาก 2 รายการ");

  const errored = buildReport({ total: 2, preflight: [], oversized: [], outcomes, verify: null, verifyError: "HTTP 500" });
  assert.equal(errored.verifyStatus, "error");
  assert.equal(errored.complete, false);
});

test("toImportItem copies the manifest fields", () => {
  const it = toImportItem(manifestRow("s1"), "# doc");
  assert.equal(it.styleId, "s1");
  assert.equal(it.designMd, "# doc");
  assert.equal(it.sha256, SHA_A);
});

// ───────────────────────────── thumbnails ZIP ─────────────────────────────

const UUID = "0a1b2c3d-4e5f-6789-abcd-ef0123456789";
const TLIMITS = { maxItemsPerBatch: 40, maxBase64Chars: 2_700_000 };

function thumb(id: string, chars: number): DesignThumbnailItem {
  return { styleId: id, dataBase64: "A".repeat(chars) };
}

test("thumbnail entry names: only thumbnails/<uuid>.<image ext> counts", () => {
  assert.equal(thumbnailStyleIdOf(`thumbnails/${UUID}.webp`), UUID);
  assert.equal(thumbnailStyleIdOf(`thumbnails/${UUID}.png`), UUID);
  assert.equal(thumbnailStyleIdOf(`thumbnails/${UUID}.jpg`), UUID);
  assert.equal(thumbnailStyleIdOf(`thumbnails/${UUID}.jpeg`), UUID);
  assert.equal(thumbnailStyleIdOf(`thumbnails/${UUID}.gif`), null);
  assert.equal(thumbnailStyleIdOf(`other/${UUID}.webp`), null);
  assert.equal(thumbnailStyleIdOf(`thumbnails/sub/${UUID}.webp`), null);
  assert.equal(thumbnailStyleIdOf(`thumbnails/${UUID.toUpperCase()}.webp`), null);
  assert.equal(thumbnailStyleIdOf("thumbnails/"), null);
  assert.equal(thumbnailStyleIdOf("manifest.csv"), null);
});

test("bytesToBase64 matches Buffer and survives a large array", () => {
  const small = Uint8Array.from([0, 1, 2, 250, 251, 252, 253]);
  assert.equal(bytesToBase64(small), Buffer.from(small).toString("base64"));
  assert.equal(bytesToBase64(new Uint8Array(0)), "");
  const big = new Uint8Array(1_000_003).map((_, i) => (i * 31) & 0xff);
  assert.equal(bytesToBase64(big), Buffer.from(big).toString("base64"));
});

test("thumbnail batches never exceed the item limit", () => {
  const items = Array.from({ length: 95 }, (_, i) => thumb(`t${i}`, 10));
  const { batches, oversized } = planThumbnailBatches(items, TLIMITS);
  assert.equal(oversized.length, 0);
  assert.deepEqual(batches.map((b) => b.length), [40, 40, 15]);
  assert.deepEqual(batches.flat().map((i) => i.styleId), items.map((i) => i.styleId));
});

test("thumbnail batches never exceed the base64 limit", () => {
  const items = Array.from({ length: 30 }, (_, i) => thumb(`t${i}`, 270_000)); // about 200 KB images
  const { batches, oversized } = planThumbnailBatches(items, TLIMITS);
  assert.equal(oversized.length, 0);
  assert.ok(batches.length > 1);
  for (const b of batches) {
    assert.ok(b.reduce((n, i) => n + i.dataBase64.length, 0) <= TLIMITS.maxBase64Chars);
    assert.ok(b.length <= TLIMITS.maxItemsPerBatch);
  }
  assert.equal(batches.flat().length, 30);
  assert.deepEqual(batches.map((b) => b.length), [10, 10, 10]);
});

test("a thumbnail too big alone is set aside, an exact fit gets a batch, the rest still batch", () => {
  const exact = thumb("exact", 100);
  const { batches, oversized } = planThumbnailBatches(
    [thumb("a", 40), thumb("huge", 101), exact, thumb("b", 1)],
    { maxItemsPerBatch: 40, maxBase64Chars: 100 },
  );
  assert.deepEqual(oversized.map((i) => i.styleId), ["huge"]);
  assert.deepEqual(batches.map((b) => b.map((i) => i.styleId)), [["a"], ["exact"], ["b"]]);
  assert.equal(planThumbnailBatches([], TLIMITS).batches.length, 0);
});

test("thumbnail report counts set, unchanged, failed and not sent", () => {
  const report = buildThumbnailReport({
    total: 7,
    preflight: [{ styleId: "big", reason: "รูปใหญ่เกิน" }],
    outcomes: [
      {
        styleIds: ["s1", "s2", "s3", "s4"],
        result: {
          set: 1, unchanged: 1, failed: 1,
          results: [
            { styleId: "s1", outcome: "set" },
            { styleId: "s2", outcome: "unchanged" },
            { styleId: "s3", outcome: "failed", reason: "ไม่พบรายการที่ตรงกับ style_id นี้" },
          ],
        },
      },
      { styleIds: ["s5"], error: "HTTP 500" },
      { styleIds: ["s6"], skipped: true },
    ],
  });
  assert.equal(report.set, 1);
  assert.equal(report.unchanged, 1);
  assert.equal(report.failed, 4); // big, s3, s4 (left out of the response), s5 (request failed)
  assert.equal(report.notSent, 1);
  assert.equal(report.complete, false);
  assert.deepEqual(report.problems.map((p) => p.styleId), ["big", "s3", "s4", "s5", "s6"]);
  assert.match(thumbnailVerdict(report), /^ยังไม่ครบ/);
});

test("thumbnail report is complete when everything was set or unchanged", () => {
  const report = buildThumbnailReport({
    total: 2,
    preflight: [],
    outcomes: [{
      styleIds: ["s1", "s2"],
      result: { set: 1, unchanged: 1, failed: 0, results: [{ styleId: "s1", outcome: "set" }, { styleId: "s2", outcome: "unchanged" }] },
    }],
  });
  assert.equal(report.complete, true);
  assert.equal(thumbnailVerdict(report), "ครบ 2 รูป (ตั้งรูปแล้ว 1, เหมือนเดิม 1)");
});

// ───────────────────────────── order.csv ─────────────────────────────

test("order.csv: columns are found by header name in any order, extra columns are ignored", () => {
  const { items, problems } = parseOrderCsv(
    "popular_rank,note,STYLE_ID,created_at,trending_rank\n5,x,s1,2024-03-05T10:20:30Z,7\n9,y,s2,2023-01-02,\n",
  );
  assert.deepEqual(problems, []);
  assert.deepEqual(items, [
    { styleId: "s1", createdAt: "2024-03-05T10:20:30.000Z", trendingRank: 7, popularRank: 5 },
    { styleId: "s2", createdAt: "2023-01-02T00:00:00.000Z", popularRank: 9 },
  ]);
});

test("order.csv: an empty cell or a missing column leaves the field out", () => {
  const { items, problems } = parseOrderCsv("style_id,trending_rank,popular_rank\r\ns1,3,\r\ns2,,4\r\ns3,,\r\n");
  assert.deepEqual(items, [
    { styleId: "s1", trendingRank: 3 },
    { styleId: "s2", popularRank: 4 },
  ]);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].styleId, "s3");
  assert.match(problems[0].reason, /^แถว 4:/);
  assert.deepEqual(parseOrderCsv("style_id,trending_rank\ns1,2\n").items, [{ styleId: "s1", trendingRank: 2 }]);
});

test("order.csv: a bad date is reported with its row number and the other rows still import", () => {
  const future = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const { items, problems } = parseOrderCsv(
    ["style_id,created_at", "a,not a date", "b,1999-12-31T00:00:00Z", `c,${future}`, "d,2024-02-31", "e,2024-02-29T12:00:00+07:00"].join("\n"),
  );
  assert.deepEqual(items, [{ styleId: "e", createdAt: "2024-02-29T05:00:00.000Z" }]);
  assert.deepEqual(problems.map((p) => p.styleId), ["a", "b", "c", "d"]);
  assert.deepEqual(problems.map((p) => p.reason.slice(0, 6)), ["แถว 2:", "แถว 3:", "แถว 4:", "แถว 5:"]);
  assert.match(problems[0].reason, /created_at/);
});

test("order.csv: ranks must be integers from 1 to 1000000", () => {
  const { items, problems } = parseOrderCsv(
    ["style_id,trending_rank,popular_rank", "a,0,1", "b,1,1000001", "c,1.5,2", "d,-3,2", "e,abc,2", "f,1000000,1"].join("\n"),
  );
  assert.deepEqual(items, [{ styleId: "f", trendingRank: 1000000, popularRank: 1 }]);
  assert.deepEqual(problems.map((p) => p.styleId), ["a", "b", "c", "d", "e"]);
  assert.match(problems[0].reason, /trending_rank/);
  assert.match(problems[1].reason, /popular_rank/);
});

test("order.csv: no style_id column, no style_id value, duplicates and no value to set", () => {
  const noCol = parseOrderCsv("id,created_at\ns1,2024-01-01\n");
  assert.deepEqual(noCol.items, []);
  assert.equal(noCol.problems.length, 1);
  assert.match(noCol.problems[0].reason, /style_id/);

  const { items, problems } = parseOrderCsv("style_id,trending_rank\n,1\ns1,1\ns1,2\ns2,\n");
  assert.deepEqual(items, [{ styleId: "s1", trendingRank: 1 }]);
  assert.deepEqual(problems.map((p) => p.styleId), ["แถว 2", "s1", "s2"]);
  assert.deepEqual(parseOrderCsv(""), { items: [], problems: [] });
  assert.deepEqual(parseOrderCsv("style_id,created_at\n"), { items: [], problems: [] });
});

function orderItem(id: string): DesignOrderItem {
  return { styleId: id, createdAt: "2024-03-05T10:20:30.000Z", trendingRank: 1, popularRank: 2 };
}

test("order batches never exceed the item limit or the body size", () => {
  const items = Array.from({ length: 1_250 }, (_, i) => orderItem(`${"0".repeat(30)}${String(i).padStart(6, "0")}`));
  const { batches, oversized } = planOrderBatches(items);
  assert.equal(oversized.length, 0);
  assert.ok(batches.every((b) => b.length <= 500));
  assert.ok(batches.every((b) => batchBodyBytes(b as never) <= 200_000));
  assert.equal(batches.flat().length, 1_250);
  assert.deepEqual(batches.flat().map((i) => i.styleId), items.map((i) => i.styleId));

  const small = planOrderBatches(Array.from({ length: 7 }, (_, i) => orderItem(`s${i}`)), { maxItemsPerBatch: 500, maxBatchBytes: 400 });
  assert.ok(small.batches.length > 1);
  for (const b of small.batches) assert.ok(utf8Length(JSON.stringify({ items: b })) <= 400);
  assert.equal(small.batches.flat().length, 7);
});

test("an order item too big alone is set aside", () => {
  const { batches, oversized } = planOrderBatches([orderItem("a"), orderItem("x".repeat(500)), orderItem("b")], { maxItemsPerBatch: 500, maxBatchBytes: 300 });
  assert.deepEqual(oversized.map((i) => i.styleId.length), [500]);
  assert.deepEqual(batches.flat().map((i) => i.styleId), ["a", "b"]);
  assert.equal(planOrderBatches([]).batches.length, 0);
});

test("order report counts set, unchanged, failed and not sent", () => {
  const report = buildOrderReport({
    total: 7,
    preflight: [{ styleId: "bad", reason: "แถว 3: created_at ไม่ถูกต้อง" }],
    outcomes: [
      {
        styleIds: ["s1", "s2", "s3", "s4"],
        result: {
          set: 1, unchanged: 1, failed: 1,
          results: [
            { styleId: "s1", outcome: "set" },
            { styleId: "s2", outcome: "unchanged" },
            { styleId: "s3", outcome: "failed", reason: "ไม่พบรายการที่ตรงกับ style_id นี้" },
          ],
        },
      },
      { styleIds: ["s5"], error: "HTTP 500" },
      { styleIds: ["s6"], skipped: true },
    ],
  });
  assert.equal(report.set, 1);
  assert.equal(report.unchanged, 1);
  assert.equal(report.failed, 4);
  assert.equal(report.notSent, 1);
  assert.equal(report.complete, false);
  assert.deepEqual(report.problems.map((p) => p.styleId), ["bad", "s3", "s4", "s5", "s6"]);
  assert.match(orderVerdict(report), /^ยังไม่ครบ/);

  const ok = buildOrderReport({
    total: 2,
    preflight: [],
    outcomes: [{ styleIds: ["s1", "s2"], result: { set: 1, unchanged: 1, failed: 0, results: [{ styleId: "s1", outcome: "set" }, { styleId: "s2", outcome: "unchanged" }] } }],
  });
  assert.equal(ok.complete, true);
  assert.equal(orderVerdict(ok), "ครบ 2 แถว (ตั้งลำดับแล้ว 1, เหมือนเดิม 1)");
});
