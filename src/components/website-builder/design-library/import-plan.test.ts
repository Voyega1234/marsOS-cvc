import test from "node:test";
import assert from "node:assert/strict";
import {
  batchBodyBytes,
  buildReport,
  checkManifestColumns,
  compareFileToManifest,
  compareVerify,
  parseManifestRows,
  planBatches,
  reportVerdict,
  toImportItem,
  utf8Length,
  type ManifestRow,
} from "./import-plan";
import type { DesignImportItem, DesignVerifyRow } from "../../../lib/website-builder/design-library-types";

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
