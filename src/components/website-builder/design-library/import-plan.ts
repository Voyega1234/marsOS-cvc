/**
 * Pure planning logic for the Design Library ZIP import: manifest validation, batching by count
 * and bytes, the final report and the read-back comparison. No React, no DOM, no network.
 */
import { DESIGN_IMPORT_LIMITS } from "@/lib/website-builder/design-library-types";
import type {
  DesignImportItem,
  DesignImportResult,
  DesignVerifyRow,
} from "@/lib/website-builder/design-library-types";

export const REQUIRED_MANIFEST_COLUMNS = [
  "name",
  "style_id",
  "website_url",
  "refero_url",
  "file",
  "bytes",
  "sha256",
] as const;

export interface ImportProblem {
  styleId: string;
  reason: string;
}

export interface ManifestRow {
  name: string;
  styleId: string;
  websiteUrl: string;
  referoUrl: string;
  file: string;
  bytes: number;
  sha256: string;
}

const SHA256_RE = /^[0-9a-f]{64}$/;

/** Columns of the first row that the manifest must have. An empty manifest reports every column as missing. */
export function checkManifestColumns(rows: Record<string, string>[]): { ok: boolean; missing: string[] } {
  if (rows.length === 0) return { ok: false, missing: [...REQUIRED_MANIFEST_COLUMNS] };
  const have = new Set(Object.keys(rows[0]).map((c) => c.trim().toLowerCase()));
  const missing = REQUIRED_MANIFEST_COLUMNS.filter((c) => !have.has(c));
  return { ok: missing.length === 0, missing };
}

function cell(row: Record<string, string>, col: string): string {
  for (const k of Object.keys(row)) {
    if (k.trim().toLowerCase() === col) return (row[k] ?? "").trim();
  }
  return "";
}

/** Turns CSV records into manifest rows. Rows that cannot be used come back as problems. */
export function parseManifestRows(rows: Record<string, string>[]): { rows: ManifestRow[]; problems: ImportProblem[] } {
  const out: ManifestRow[] = [];
  const problems: ImportProblem[] = [];
  const seen = new Set<string>();
  rows.forEach((r, i) => {
    const styleId = cell(r, "style_id");
    const label = styleId || `แถว ${i + 2}`;
    if (!styleId) {
      problems.push({ styleId: label, reason: "ไม่มี style_id" });
      return;
    }
    if (seen.has(styleId)) {
      problems.push({ styleId, reason: "style_id ซ้ำใน manifest" });
      return;
    }
    seen.add(styleId);
    const file = cell(r, "file");
    if (!file) {
      problems.push({ styleId, reason: "ไม่มีชื่อไฟล์" });
      return;
    }
    const bytesText = cell(r, "bytes");
    const bytes = Number(bytesText);
    if (!/^\d+$/.test(bytesText) || !Number.isSafeInteger(bytes)) {
      problems.push({ styleId, reason: "ค่า bytes ไม่ถูกต้อง" });
      return;
    }
    if (bytes > DESIGN_IMPORT_LIMITS.maxDocumentBytes) {
      problems.push({ styleId, reason: `ไฟล์ใหญ่เกิน ${DESIGN_IMPORT_LIMITS.maxDocumentBytes} bytes` });
      return;
    }
    const sha256 = cell(r, "sha256").toLowerCase();
    if (!SHA256_RE.test(sha256)) {
      problems.push({ styleId, reason: "ค่า sha256 ไม่ถูกต้อง" });
      return;
    }
    out.push({
      name: cell(r, "name") || styleId,
      styleId,
      websiteUrl: cell(r, "website_url"),
      referoUrl: cell(r, "refero_url"),
      file,
      bytes,
      sha256,
    });
  });
  return { rows: out, problems };
}

/** Why a file read from the ZIP does not match its manifest row, or null when it matches. */
export function compareFileToManifest(row: ManifestRow, actualBytes: number, actualSha256: string): string | null {
  if (actualBytes !== row.bytes) return `ขนาดไม่ตรง (manifest ${row.bytes}, ไฟล์ ${actualBytes})`;
  if (actualSha256.toLowerCase() !== row.sha256) return "sha256 ไม่ตรง";
  return null;
}

export function toImportItem(row: ManifestRow, designMd: string): DesignImportItem {
  return {
    name: row.name,
    styleId: row.styleId,
    websiteUrl: row.websiteUrl,
    referoUrl: row.referoUrl,
    sha256: row.sha256,
    designMd,
  };
}

const encoder = new TextEncoder();

export function utf8Length(text: string): number {
  return encoder.encode(text).length;
}

/** Size in bytes of the request body `{ items: [...] }` exactly as `JSON.stringify` writes it. */
export function batchBodyBytes(items: DesignImportItem[]): number {
  return utf8Length(JSON.stringify({ items }));
}

/**
 * Splits items into request batches that respect both the item count and the body size.
 * An item that cannot fit even alone is not batched: it comes back in `oversized`.
 */
export function planBatches(
  items: DesignImportItem[],
  limits: { maxItemsPerBatch: number; maxBatchBytes: number } = DESIGN_IMPORT_LIMITS,
): { batches: DesignImportItem[][]; oversized: DesignImportItem[] } {
  const base = utf8Length('{"items":[]}');
  const batches: DesignImportItem[][] = [];
  const oversized: DesignImportItem[] = [];
  let cur: DesignImportItem[] = [];
  let curBytes = base;
  for (const item of items) {
    const itemBytes = utf8Length(JSON.stringify(item));
    if (base + itemBytes > limits.maxBatchBytes) {
      oversized.push(item);
      continue;
    }
    const withComma = itemBytes + (cur.length > 0 ? 1 : 0);
    if (cur.length > 0 && (cur.length >= limits.maxItemsPerBatch || curBytes + withComma > limits.maxBatchBytes)) {
      batches.push(cur);
      cur = [];
      curBytes = base;
    }
    curBytes += itemBytes + (cur.length > 0 ? 1 : 0);
    cur.push(item);
  }
  if (cur.length > 0) batches.push(cur);
  return { batches, oversized };
}

/** What happened to one batch. `skipped` = never sent (cancelled). `error` = the request failed twice. */
export interface BatchOutcome {
  styleIds: string[];
  result?: DesignImportResult;
  error?: string;
  skipped?: boolean;
}

export interface VerifyComparison {
  matched: number;
  problems: ImportProblem[];
}

/** Compares the manifest with the read-back rows: every style_id present, sha256 and bytes equal. */
export function compareVerify(manifest: ManifestRow[], rows: DesignVerifyRow[]): VerifyComparison {
  const byId = new Map<string, DesignVerifyRow>();
  for (const r of rows) byId.set(r.styleId, r);
  const problems: ImportProblem[] = [];
  let matched = 0;
  for (const m of manifest) {
    const r = byId.get(m.styleId);
    if (!r) {
      problems.push({ styleId: m.styleId, reason: "ไม่พบในคลังหลังนำเข้า" });
      continue;
    }
    if (r.sha256.toLowerCase() !== m.sha256) {
      problems.push({ styleId: m.styleId, reason: "sha256 ในคลังไม่ตรงกับ manifest" });
      continue;
    }
    if (r.bytes !== m.bytes) {
      problems.push({ styleId: m.styleId, reason: `bytes ในคลังไม่ตรง (คลัง ${r.bytes}, manifest ${m.bytes})` });
      continue;
    }
    matched++;
  }
  return { matched, problems };
}

export type VerifyStatus = "ok" | "mismatch" | "skipped" | "error";

export interface ImportReport {
  /** Rows in manifest.csv (valid or not). */
  total: number;
  added: number;
  updated: number;
  unchanged: number;
  failed: number;
  /** Items never sent because the import was cancelled. */
  notSent: number;
  /** Everything that needs fixing, with the reason. */
  problems: ImportProblem[];
  verifyStatus: VerifyStatus;
  verifyMatched: number;
  verifyError?: string;
  /** True only when every manifest row was verified equal to the original. */
  complete: boolean;
}

export function buildReport(input: {
  total: number;
  /** Problems found before sending (bad manifest rows, files that do not match). Each counts as failed. */
  preflight: ImportProblem[];
  oversized: ImportProblem[];
  outcomes: BatchOutcome[];
  /** null = verify was not run. */
  verify: VerifyComparison | null;
  verifyError?: string;
}): ImportReport {
  let added = 0;
  let updated = 0;
  let unchanged = 0;
  let failed = 0;
  let notSent = 0;
  const problems: ImportProblem[] = [];

  for (const p of input.preflight) {
    failed++;
    problems.push(p);
  }
  for (const p of input.oversized) {
    failed++;
    problems.push(p);
  }
  for (const o of input.outcomes) {
    if (o.skipped) {
      notSent += o.styleIds.length;
      for (const id of o.styleIds) problems.push({ styleId: id, reason: "ยังไม่ได้ส่ง (ยกเลิก)" });
      continue;
    }
    if (!o.result) {
      for (const id of o.styleIds) {
        failed++;
        problems.push({ styleId: id, reason: o.error || "ส่งไม่สำเร็จ" });
      }
      continue;
    }
    const byId = new Map(o.result.results.map((r) => [r.styleId, r]));
    for (const id of o.styleIds) {
      const r = byId.get(id);
      if (!r) {
        failed++;
        problems.push({ styleId: id, reason: "เซิร์ฟเวอร์ไม่ส่งผลของรายการนี้กลับมา" });
      } else if (r.outcome === "added") added++;
      else if (r.outcome === "updated") updated++;
      else if (r.outcome === "unchanged") unchanged++;
      else {
        failed++;
        problems.push({ styleId: id, reason: r.error || "นำเข้าไม่สำเร็จ" });
      }
    }
  }

  let verifyStatus: VerifyStatus = "skipped";
  let verifyMatched = 0;
  if (input.verifyError) {
    verifyStatus = "error";
  } else if (input.verify) {
    verifyMatched = input.verify.matched;
    verifyStatus = input.verify.problems.length === 0 && input.verify.matched === input.total ? "ok" : "mismatch";
    // Only add verify problems for items not already listed with another reason.
    const listed = new Set(problems.map((p) => p.styleId));
    for (const p of input.verify.problems) {
      if (!listed.has(p.styleId)) problems.push(p);
    }
  }

  return {
    total: input.total,
    added,
    updated,
    unchanged,
    failed,
    notSent,
    problems,
    verifyStatus,
    verifyMatched,
    verifyError: input.verifyError,
    complete: verifyStatus === "ok" && failed === 0 && notSent === 0 && problems.length === 0,
  };
}

/** The one-line verdict shown at the end of an import. */
export function reportVerdict(r: ImportReport): string {
  if (r.complete) return `ครบ ${r.total} รายการ เนื้อหาตรงกับต้นฉบับ`;
  if (r.verifyStatus === "error") return `ยังไม่ครบ: ตรวจกลับไม่สำเร็จ (${r.verifyError || "ไม่ทราบสาเหตุ"})`;
  if (r.verifyStatus === "skipped") return `ยังไม่ครบ: ยังไม่ได้ตรวจกลับ (ทั้งหมด ${r.total} รายการ)`;
  return `ยังไม่ครบ: ตรงกับต้นฉบับ ${r.verifyMatched} จาก ${r.total} รายการ`;
}

export function problemsToText(problems: ImportProblem[]): string {
  return problems.map((p) => `${p.styleId}\t${p.reason}`).join("\n");
}
