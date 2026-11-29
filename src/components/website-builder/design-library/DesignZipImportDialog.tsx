"use client";

import { useRef, useState } from "react";
import { CheckCircle2, Copy, Loader2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { DESIGN_IMPORT_LIMITS, DESIGN_THUMBNAIL_LIMITS } from "@/lib/website-builder/design-library-types";
import type {
  DesignImportItem,
  DesignImportResult,
  DesignOrderItem,
  DesignOrderResult,
  DesignThumbnailItem,
  DesignThumbnailResult,
  DesignVerifyResult,
} from "@/lib/website-builder/design-library-types";
import { findManifestEntry, parseCsv, readZipEntries, readZipEntry, sha256Hex, type ZipEntry } from "@/lib/website-builder/zip-read";
import { apiJson, errorText } from "./api";
import {
  ORDER_CSV_NAME,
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
  problemsToText,
  reportVerdict,
  thumbnailStyleIdOf,
  thumbnailVerdict,
  toImportItem,
  type BatchOutcome,
  type ImportProblem,
  type ImportReport,
  type OrderBatchOutcome,
  type OrderReport,
  type ThumbnailBatchOutcome,
  type ThumbnailReport,
  type VerifyComparison,
} from "./import-plan";

const MAX_ZIP_BYTES = 50 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 8 * 1024 * 1024;
const MAX_THUMBNAIL_ZIP_BYTES = 120 * 1024 * 1024;
const MAX_ORDER_CSV_BYTES = 2_000_000;

type ZipKind = "documents" | "thumbnails";
type Phase = "idle" | "reading" | "checking" | "importing" | "verifying" | "done" | "error";

interface Counter {
  done: number;
  total: number;
}

function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function DesignZipImportDialog({ open, onOpenChange, onImported }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** Called once when the dialog is closed after something was sent to the server. */
  onImported?: () => void;
}) {
  const busyRef = useRef(false);
  const sentRef = useRef(false);

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      if (busyRef.current) return; // use "ยกเลิก" to stop a running import
      if (sentRef.current) {
        sentRef.current = false;
        onImported?.();
      }
    }
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>นำเข้า ZIP</DialogTitle>
          <DialogDescription>
            เลือกไฟล์ .zip ได้ 2 แบบ คือ ZIP เอกสาร DESIGN.md (มี manifest.csv) หรือ ZIP รูปตัวอย่างและลำดับ (โฟลเดอร์ thumbnails และ/หรือไฟล์ order.csv) ระบบตรวจไฟล์ในเบราว์เซอร์ก่อนส่ง
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <ZipImportBody
            onBusy={(b) => { busyRef.current = b; }}
            onSent={() => { sentRef.current = true; }}
            onClose={() => handleOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ZipImportBody({ onBusy, onSent, onClose }: {
  onBusy: (b: boolean) => void;
  onSent: () => void;
  onClose: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [fileName, setFileName] = useState("");
  const [checkProgress, setCheckProgress] = useState<Counter>({ done: 0, total: 0 });
  const [sendProgress, setSendProgress] = useState<Counter>({ done: 0, total: 0 });
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [thumbReport, setThumbReport] = useState<ThumbnailReport | null>(null);
  const [orderReport, setOrderReport] = useState<OrderReport | null>(null);
  const [hasOrder, setHasOrder] = useState(false);
  const [kind, setKind] = useState<ZipKind>("documents");
  const [cancelling, setCancelling] = useState(false);
  const [copied, setCopied] = useState(false);

  const running = phase === "reading" || phase === "checking" || phase === "importing" || phase === "verifying";

  /** Posts one batch, retrying once. A 4xx other than 408/429 is not retried. */
  async function postBatch<R>(url: string, items: { styleId: string }[]): Promise<{ styleIds: string[]; result?: R; error?: string }> {
    const styleIds = items.map((i) => i.styleId);
    let lastError = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const result = await apiJson<R>(url, { method: "POST", json: { items } });
        onSent();
        return { styleIds, result };
      } catch (e) {
        lastError = errorText(e);
        // A 4xx other than rate limits will not get better by retrying.
        const status = (e as { status?: number }).status;
        if (typeof status === "number" && status >= 400 && status < 500 && status !== 408 && status !== 429) break;
      }
    }
    return { styleIds, error: lastError || "ส่งไม่สำเร็จ" };
  }

  const sendBatch = (items: DesignImportItem[]): Promise<BatchOutcome> =>
    postBatch<DesignImportResult>("/api/website-builder/design-library/import", items);
  const sendOrderBatch = (items: DesignOrderItem[]): Promise<OrderBatchOutcome> =>
    postBatch<DesignOrderResult>("/api/website-builder/design-library/order", items);
  const sendThumbBatch = (items: DesignThumbnailItem[]): Promise<ThumbnailBatchOutcome> =>
    postBatch<DesignThumbnailResult>("/api/website-builder/design-library/thumbnails", items);

  async function run(file: File) {
    cancelRef.current = false;
    setCancelling(false);
    setError(null);
    setReport(null);
    setThumbReport(null);
    setOrderReport(null);
    setHasOrder(false);
    setCopied(false);
    setFileName(file.name);
    setCheckProgress({ done: 0, total: 0 });
    setSendProgress({ done: 0, total: 0 });
    onBusy(true);
    try {
      if (file.size > MAX_THUMBNAIL_ZIP_BYTES) throw new Error("ไฟล์ ZIP ใหญ่เกิน 120 MB");

      // a. read the ZIP and tell which kind it is
      setPhase("reading");
      await tick();
      const zipBytes = new Uint8Array(await file.arrayBuffer());
      const entries = readZipEntries(zipBytes);
      const manifestEntry = entries.find((e) => e.name === "manifest.csv");
      if (!manifestEntry) {
        const orderEntry = entries.find((e) => e.name === ORDER_CSV_NAME);
        if (!orderEntry && !entries.some((e) => thumbnailStyleIdOf(e.name) !== null)) {
          throw new Error("ZIP นี้ไม่มี manifest.csv, ไม่มี order.csv และไม่มีโฟลเดอร์ thumbnails");
        }
        setKind("thumbnails");
        setHasOrder(!!orderEntry);
        await runThumbnails(zipBytes, entries, orderEntry);
        return;
      }
      if (file.size > MAX_ZIP_BYTES) throw new Error("ไฟล์ ZIP ใหญ่เกิน 50 MB");
      setKind("documents");
      const csvBytes = await readZipEntry(zipBytes, manifestEntry, MAX_MANIFEST_BYTES);
      let csvText: string;
      try {
        csvText = new TextDecoder("utf-8", { fatal: true }).decode(csvBytes);
      } catch {
        throw new Error("manifest.csv ไม่ใช่ UTF-8");
      }
      if (csvText.charCodeAt(0) === 0xfeff) csvText = csvText.slice(1);
      const records = parseCsv(csvText);
      const cols = checkManifestColumns(records);
      if (!cols.ok) {
        throw new Error(records.length === 0 ? "manifest.csv ไม่มีข้อมูล" : `manifest.csv ขาดคอลัมน์: ${cols.missing.join(", ")}`);
      }
      const manifest = parseManifestRows(records);
      const total = records.length;

      // b. check every file
      setPhase("checking");
      setCheckProgress({ done: 0, total: manifest.rows.length });
      const preflight: ImportProblem[] = [...manifest.problems];
      const valid: { row: (typeof manifest.rows)[number]; item: DesignImportItem }[] = [];
      const decoder = new TextDecoder("utf-8", { fatal: true });
      for (let i = 0; i < manifest.rows.length; i++) {
        const row = manifest.rows[i];
        try {
          const entry = findManifestEntry(entries, row.file, row.styleId);
          if (!entry) {
            preflight.push({ styleId: row.styleId, reason: "ไม่พบไฟล์ใน ZIP" });
          } else {
            const data = await readZipEntry(zipBytes, entry, DESIGN_IMPORT_LIMITS.maxDocumentBytes);
            const sha = await sha256Hex(data);
            const mismatch = compareFileToManifest(row, data.length, sha);
            if (mismatch) {
              preflight.push({ styleId: row.styleId, reason: mismatch });
            } else {
              let text: string | null = null;
              try {
                text = decoder.decode(data);
              } catch {
                preflight.push({ styleId: row.styleId, reason: "ไฟล์ไม่ใช่ UTF-8" });
              }
              if (text !== null) valid.push({ row, item: toImportItem(row, text) });
            }
          }
        } catch (e) {
          preflight.push({ styleId: row.styleId, reason: errorText(e) });
        }
        setCheckProgress({ done: i + 1, total: manifest.rows.length });
        if (i % 8 === 7) await tick();
      }

      // c. send in batches
      const { batches, oversized } = planBatches(valid.map((v) => v.item));
      const oversizedProblems = oversized.map((o) => ({ styleId: o.styleId, reason: "เอกสารใหญ่เกินที่ส่งได้ในคำขอเดียว" }));
      const sendTotal = batches.reduce((n, b) => n + b.length, 0);
      setPhase("importing");
      setSendProgress({ done: 0, total: sendTotal });
      const outcomes: BatchOutcome[] = [];
      let sent = 0;
      let cancelled = false;
      for (const batch of batches) {
        if (cancelRef.current) {
          cancelled = true;
          outcomes.push({ styleIds: batch.map((b) => b.styleId), skipped: true });
          continue;
        }
        outcomes.push(await sendBatch(batch));
        sent += batch.length;
        setSendProgress({ done: sent, total: sendTotal });
      }

      // d. read back and compare
      let verify: VerifyComparison | null = null;
      let verifyError: string | undefined;
      if (!cancelled) {
        setPhase("verifying");
        try {
          const res = await apiJson<DesignVerifyResult>("/api/website-builder/design-library/verify?source=refero");
          verify = compareVerify(manifest.rows, res.rows ?? []);
        } catch (e) {
          verifyError = errorText(e);
        }
      }

      // e. report
      setReport(buildReport({ total, preflight, oversized: oversizedProblems, outcomes, verify, verifyError }));
      setPhase("done");
    } catch (e) {
      setError(errorText(e));
      setPhase("error");
    } finally {
      onBusy(false);
    }
  }

  async function runThumbnails(zipBytes: Uint8Array, entries: ZipEntry[], orderEntry: ZipEntry | undefined) {
    // b0. read order.csv (rows are checked in memory, so this step is instant)
    setPhase("checking");
    const orderPreflight: ImportProblem[] = [];
    let orderItems: DesignOrderItem[] = [];
    let orderTotal = 0;
    if (orderEntry) {
      try {
        const bytes = await readZipEntry(zipBytes, orderEntry, MAX_ORDER_CSV_BYTES);
        let text: string;
        try {
          text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        } catch {
          throw new Error("order.csv ไม่ใช่ UTF-8");
        }
        const parsed = parseOrderCsv(text);
        orderItems = parsed.items;
        orderPreflight.push(...parsed.problems);
        orderTotal = parsed.items.length + parsed.problems.length;
      } catch (e) {
        orderPreflight.push({
          styleId: ORDER_CSV_NAME,
          reason: orderEntry.uncompressedSize > MAX_ORDER_CSV_BYTES ? `order.csv ใหญ่เกิน ${MAX_ORDER_CSV_BYTES} ไบต์` : errorText(e),
        });
        orderTotal = 1;
      }
    }

    // b. read every image and turn it into base64
    const imageEntries = entries.filter((e) => thumbnailStyleIdOf(e.name) !== null);
    setCheckProgress({ done: orderTotal, total: orderTotal + imageEntries.length });
    const preflight: ImportProblem[] = [];
    for (const e of entries) {
      if (e.name.startsWith("thumbnails/") && !e.name.endsWith("/") && thumbnailStyleIdOf(e.name) === null) {
        preflight.push({ styleId: e.name, reason: "ชื่อไฟล์ไม่ตรงรูปแบบ thumbnails/<style_id>.webp" });
      }
    }
    const valid: DesignThumbnailItem[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < imageEntries.length; i++) {
      const entry = imageEntries[i];
      const styleId = thumbnailStyleIdOf(entry.name) as string;
      try {
        if (seen.has(styleId)) {
          preflight.push({ styleId, reason: "style_id ซ้ำใน ZIP" });
        } else {
          seen.add(styleId);
          const data = await readZipEntry(zipBytes, entry, DESIGN_THUMBNAIL_LIMITS.maxImageBytes);
          valid.push({ styleId, dataBase64: bytesToBase64(data) });
        }
      } catch (e) {
        const tooBig = entry.uncompressedSize > DESIGN_THUMBNAIL_LIMITS.maxImageBytes;
        preflight.push({
          styleId,
          reason: tooBig ? `รูปใหญ่เกิน ${DESIGN_THUMBNAIL_LIMITS.maxImageBytes} ไบต์ (${entry.uncompressedSize})` : errorText(e),
        });
      }
      setCheckProgress({ done: orderTotal + i + 1, total: orderTotal + imageEntries.length });
      if (i % 8 === 7) await tick();
    }

    // c. send in batches: order first, then thumbnails
    const orderPlan = planOrderBatches(orderItems);
    for (const o of orderPlan.oversized) orderPreflight.push({ styleId: o.styleId, reason: "แถวใหญ่เกินที่ส่งได้ในคำขอเดียว" });
    const { batches, oversized } = planThumbnailBatches(valid);
    for (const o of oversized) preflight.push({ styleId: o.styleId, reason: "รูปใหญ่เกินที่ส่งได้ในคำขอเดียว" });
    const orderSendTotal = orderPlan.batches.reduce((n, b) => n + b.length, 0);
    const sendTotal = orderSendTotal + batches.reduce((n, b) => n + b.length, 0);
    setPhase("importing");
    setSendProgress({ done: 0, total: sendTotal });
    const orderOutcomes: OrderBatchOutcome[] = [];
    let sent = 0;
    for (const batch of orderPlan.batches) {
      if (cancelRef.current) {
        orderOutcomes.push({ styleIds: batch.map((b) => b.styleId), skipped: true });
        continue;
      }
      orderOutcomes.push(await sendOrderBatch(batch));
      sent += batch.length;
      setSendProgress({ done: sent, total: sendTotal });
    }
    const outcomes: ThumbnailBatchOutcome[] = [];
    for (const batch of batches) {
      if (cancelRef.current) {
        outcomes.push({ styleIds: batch.map((b) => b.styleId), skipped: true });
        continue;
      }
      outcomes.push(await sendThumbBatch(batch));
      sent += batch.length;
      setSendProgress({ done: sent, total: sendTotal });
    }

    // d. report
    if (orderEntry) setOrderReport(buildOrderReport({ total: orderTotal, preflight: orderPreflight, outcomes: orderOutcomes }));
    setThumbReport(imageEntries.length > 0 || preflight.length > 0 ? buildThumbnailReport({ total: imageEntries.length, preflight, outcomes }) : null);
    setPhase("done");
  }

  async function copyProblems() {
    await copyText(kind === "thumbnails" ? thumbReport?.problems : report?.problems);
  }

  async function copyText(problems: ImportProblem[] | undefined) {
    if (!problems) return;
    try {
      await navigator.clipboard.writeText(problemsToText(problems));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  const checkPct = checkProgress.total ? Math.round((checkProgress.done / checkProgress.total) * 100) : 0;
  const sendPct = sendProgress.total ? Math.round((sendProgress.done / sendProgress.total) * 100) : 0;

  return (
    <div className="space-y-4">
      <input
        ref={fileRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void run(f);
        }}
      />

      {phase === "idle" || phase === "error" ? (
        <div className="space-y-3">
          <div className="rounded-2xl border border-dashed border-gray-300 bg-gray-50 p-6 text-center">
            <p className="text-sm text-gray-600">ZIP เอกสาร DESIGN.md: ไม่เกิน 50 MB ต้องมี manifest.csv ที่ระดับบนสุด</p>
            <p className="mt-1 text-xs text-gray-500">คอลัมน์: name, style_id, website_url, refero_url, file, bytes, sha256</p>
            <p className="mt-3 text-sm text-gray-600">ZIP รูปตัวอย่างและลำดับ: ไม่เกิน 120 MB ไม่มี manifest.csv ไฟล์รูปอยู่ใน thumbnails/&lt;style_id&gt;.webp</p>
            <p className="mt-1 text-xs text-gray-500">รูปละไม่เกิน 200 KB รูปจะถูกผูกกับรายการที่มี style_id ตรงกันในคลัง</p>
            <p className="mt-3 text-sm text-gray-600">ZIP เดียวกันใส่ order.csv ที่ระดับบนสุดได้ (ไม่เกิน 2 MB) เพื่อตั้งลำดับรายการ</p>
            <p className="mt-1 text-xs text-gray-500">คอลัมน์: style_id (จำเป็น), created_at, trending_rank, popular_rank ช่องว่าง = ไม่แก้ค่านั้น ZIP ที่มีแค่ order.csv ก็ใช้ได้</p>
            <Button className="mt-4" onClick={() => fileRef.current?.click()}>เลือกไฟล์ ZIP</Button>
          </div>
          {error ? (
            <p className="flex items-start gap-2 text-sm text-red-600" role="alert">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </p>
          ) : null}
        </div>
      ) : null}

      {phase !== "idle" && phase !== "error" ? (
        <div className="space-y-3 rounded-2xl border border-gray-200 bg-gray-50 p-4 text-sm">
          <div className="truncate text-xs text-gray-500">{fileName}</div>
          <StepRow
            state={phase === "reading" ? "active" : "done"}
            label={phase === "reading" ? "อ่านไฟล์ ZIP" : kind === "thumbnails" ? (hasOrder ? "อ่านไฟล์ ZIP (รูปตัวอย่างและลำดับ)" : "อ่านไฟล์ ZIP (รูปตัวอย่าง)") : "อ่านไฟล์ ZIP และ manifest.csv"}
          />
          <StepRow
            state={phase === "reading" ? "wait" : phase === "checking" ? "active" : "done"}
            label={`${kind === "thumbnails" ? (hasOrder ? "ตรวจรูปและลำดับ" : "ตรวจรูป") : "ตรวจไฟล์"} ${checkProgress.done} / ${checkProgress.total}`}
            pct={phase === "checking" || checkProgress.total > 0 ? checkPct : undefined}
          />
          <StepRow
            state={phase === "reading" || phase === "checking" ? "wait" : phase === "importing" ? "active" : "done"}
            label={`${kind === "thumbnails" ? (hasOrder ? "ตั้งลำดับและรูป" : "ตั้งรูป") : "นำเข้า"} ${sendProgress.done} / ${sendProgress.total}`}
            pct={phase === "importing" || phase === "verifying" || phase === "done" ? sendPct : undefined}
          />
          {kind === "documents" ? (
            <StepRow
              state={phase === "verifying" ? "active" : phase === "done" ? "done" : "wait"}
              label="ตรวจกลับจากคลัง"
            />
          ) : null}
          {running ? (
            <div className="flex justify-end">
              <Button
                variant="outline"
                size="sm"
                disabled={phase !== "importing" || cancelling}
                onClick={() => {
                  cancelRef.current = true;
                  setCancelling(true);
                }}
              >
                {cancelling ? "กำลังหยุดหลังชุดปัจจุบัน..." : "ยกเลิก"}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {phase === "done" && kind === "thumbnails" && orderReport ? (
        <div className="space-y-3">
          <div className="text-sm font-medium text-brand-navy">ลำดับ (order.csv)</div>
          <div
            className={
              orderReport.complete
                ? "flex items-start gap-2 rounded-2xl border border-gray-200 bg-gray-50 p-4 text-sm font-medium text-brand-navy"
                : "flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-medium text-red-700"
            }
          >
            {orderReport.complete ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>{orderVerdict(orderReport)}</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Stat label="ตั้งลำดับแล้ว" value={orderReport.set} />
            <Stat label="เหมือนเดิม" value={orderReport.unchanged} />
            <Stat label="ไม่สำเร็จ" value={orderReport.failed} bad={orderReport.failed > 0} />
          </div>
          {orderReport.notSent > 0 ? <p className="text-sm text-gray-600">ยังไม่ได้ส่ง {orderReport.notSent} แถว (ยกเลิกกลางทาง)</p> : null}
          {orderReport.problems.length > 0 ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-brand-navy">รายการที่ต้องแก้ ({orderReport.problems.length})</span>
                <Button variant="outline" size="sm" onClick={() => void copyText(orderReport.problems)}>
                  <Copy className="mr-1.5 h-3.5 w-3.5" />
                  {copied ? "คัดลอกแล้ว" : "คัดลอก"}
                </Button>
              </div>
              <ul className="max-h-56 overflow-y-auto rounded-xl border border-gray-200 bg-white text-xs">
                {orderReport.problems.map((p, i) => (
                  <li key={`${p.styleId}-${i}`} className="flex gap-3 border-b border-gray-100 px-3 py-2 last:border-b-0">
                    <span className="w-40 shrink-0 break-all font-mono text-gray-700">{p.styleId}</span>
                    <span className="text-gray-600">{p.reason}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {phase === "done" && kind === "thumbnails" && thumbReport ? (
        <div className="space-y-3">
          {orderReport ? <div className="text-sm font-medium text-brand-navy">รูปตัวอย่าง (thumbnails)</div> : null}
          <div
            className={
              thumbReport.complete
                ? "flex items-start gap-2 rounded-2xl border border-gray-200 bg-gray-50 p-4 text-sm font-medium text-brand-navy"
                : "flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-medium text-red-700"
            }
          >
            {thumbReport.complete ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>{thumbnailVerdict(thumbReport)}</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Stat label="ตั้งรูปแล้ว" value={thumbReport.set} />
            <Stat label="เหมือนเดิม" value={thumbReport.unchanged} />
            <Stat label="ไม่สำเร็จ" value={thumbReport.failed} bad={thumbReport.failed > 0} />
          </div>
          {thumbReport.notSent > 0 ? <p className="text-sm text-gray-600">ยังไม่ได้ส่ง {thumbReport.notSent} รูป (ยกเลิกกลางทาง)</p> : null}
          {thumbReport.problems.length > 0 ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-brand-navy">รายการที่ต้องแก้ ({thumbReport.problems.length})</span>
                <Button variant="outline" size="sm" onClick={copyProblems}>
                  <Copy className="mr-1.5 h-3.5 w-3.5" />
                  {copied ? "คัดลอกแล้ว" : "คัดลอก"}
                </Button>
              </div>
              <ul className="max-h-56 overflow-y-auto rounded-xl border border-gray-200 bg-white text-xs">
                {thumbReport.problems.map((p, i) => (
                  <li key={`${p.styleId}-${i}`} className="flex gap-3 border-b border-gray-100 px-3 py-2 last:border-b-0">
                    <span className="w-40 shrink-0 break-all font-mono text-gray-700">{p.styleId}</span>
                    <span className="text-gray-600">{p.reason}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {phase === "done" && kind === "documents" && report ? (
        <div className="space-y-3">
          <div
            className={
              report.complete
                ? "flex items-start gap-2 rounded-2xl border border-gray-200 bg-gray-50 p-4 text-sm font-medium text-brand-navy"
                : "flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-medium text-red-700"
            }
          >
            {report.complete ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>{reportVerdict(report)}</span>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="เพิ่มใหม่" value={report.added} />
            <Stat label="อัปเดต" value={report.updated} />
            <Stat label="มีอยู่แล้ว" value={report.unchanged} />
            <Stat label="ล้มเหลว" value={report.failed} bad={report.failed > 0} />
          </div>
          {report.notSent > 0 ? <p className="text-sm text-gray-600">ยังไม่ได้ส่ง {report.notSent} รายการ (ยกเลิกกลางทาง)</p> : null}
          {report.problems.length > 0 ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-brand-navy">รายการที่ต้องแก้ ({report.problems.length})</span>
                <Button variant="outline" size="sm" onClick={copyProblems}>
                  <Copy className="mr-1.5 h-3.5 w-3.5" />
                  {copied ? "คัดลอกแล้ว" : "คัดลอก"}
                </Button>
              </div>
              <ul className="max-h-56 overflow-y-auto rounded-xl border border-gray-200 bg-white text-xs">
                {report.problems.map((p, i) => (
                  <li key={`${p.styleId}-${i}`} className="flex gap-3 border-b border-gray-100 px-3 py-2 last:border-b-0">
                    <span className="w-40 shrink-0 break-all font-mono text-gray-700">{p.styleId}</span>
                    <span className="text-gray-600">{p.reason}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="flex justify-end gap-2">
        {phase === "done" ? (
          <Button variant="outline" onClick={() => fileRef.current?.click()}>นำเข้าไฟล์อื่น</Button>
        ) : null}
        <Button variant={phase === "done" ? "default" : "outline"} onClick={onClose} disabled={running}>
          ปิด
        </Button>
      </div>
    </div>
  );
}

function StepRow({ state, label, pct }: { state: "wait" | "active" | "done"; label: string; pct?: number }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        {state === "active" ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-brand-blue" />
        ) : state === "done" ? (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-gray-500" />
        ) : (
          <span className="h-4 w-4 shrink-0 rounded-full border border-gray-300" />
        )}
        <span className={state === "wait" ? "text-gray-400" : "text-brand-navy"}>{label}</span>
      </div>
      {typeof pct === "number" && state !== "wait" ? <Progress value={pct} className="h-1.5" /> : null}
    </div>
  );
}

function Stat({ label, value, bad }: { label: string; value: number; bad?: boolean }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white px-3 py-2">
      <div className="text-xs text-gray-500">{label}</div>
      <div className={bad ? "text-lg font-semibold text-red-600" : "text-lg font-semibold text-brand-navy"}>{value}</div>
    </div>
  );
}
