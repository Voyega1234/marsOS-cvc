"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Download, Loader2, TriangleAlert, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Chip, Panel, type ChipTone } from "@/components/ds";
import {
  MAX_EDITS_BYTES,
  type FigmaApplyDto,
  type FigmaChangeDto,
  type FigmaExportDto,
  type FigmaPreviewDto,
} from "@/lib/website-builder/interchange-types";
import { errMsg } from "../shared";
import { HandoffApiError, downloadText, handoffUrl, postJson, readFileText } from "./api";
import {
  acceptFlaggedIds, applyCount, checkFileSize, figmaWarnings, formatBytes, parseEditsFile, showCurrent,
} from "./handoff-logic";
import { ValueView } from "./ValueView";

const PLUGIN_URL = "/api/website-builder/downloads/figma-plugin";

const STATUS_TONE: Record<string, ChipTone> = { accept: "ok", flag: "warn", conflict: "bad", reject: "muted" };
const STATUS_TH: Record<string, string> = { accept: "รับได้", flag: "ต้องยืนยัน", conflict: "ขัดแย้ง", reject: "ปฏิเสธ" };
const KIND_TH: Record<string, string> = { prop: "แก้ค่า", move: "ย้าย", remove: "ลบ", add: "เพิ่ม" };

const NOTE_AMBER =
  "rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200";
const NOTE_RED =
  "rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300";
const NOTE_GREEN =
  "rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200";

interface SkippedItem { id: string; status?: string; reason?: string }

function asSkipped(v: unknown): SkippedItem[] {
  return Array.isArray(v) ? (v as SkippedItem[]).filter((x) => x && typeof x.id === "string") : [];
}

export function FigmaPanel({ pageId, editorHref, onChanged, onHistory }: {
  pageId: string;
  editorHref: string;
  /** Called after the page itself changed (apply succeeded). */
  onChanged: () => void;
  /** Called after a history row was added without changing the page (export). */
  onHistory: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [exporting, setExporting] = useState(false);
  const [exportedName, setExportedName] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const [editsFile, setEditsFile] = useState<Record<string, unknown> | null>(null);
  const [editsName, setEditsName] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<FigmaPreviewDto | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [importError, setImportError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [nothing, setNothing] = useState<SkippedItem[] | null>(null);
  const [applying, setApplying] = useState(false);
  const [result, setResult] = useState<FigmaApplyDto | null>(null);

  async function doExport() {
    setExporting(true);
    setExportError(null);
    try {
      const r = await postJson<FigmaExportDto>(handoffUrl(pageId, "/figma/export"));
      downloadText(r.fileName, JSON.stringify(r.file, null, 2), "application/json");
      setExportedName(r.fileName);
      toast.success("สร้างไฟล์สำหรับ Figma แล้ว");
      onHistory();
    } catch (e) {
      setExportError(errMsg(e));
    } finally {
      setExporting(false);
    }
  }

  async function runPreview(file: Record<string, unknown>) {
    setPreviewing(true);
    setImportError(null);
    setStale(false);
    setNothing(null);
    setResult(null);
    try {
      const r = await postJson<{ preview: FigmaPreviewDto }>(handoffUrl(pageId, "/figma/preview"), { editsFile: file });
      setPreview(r.preview);
      setTicked(new Set());
    } catch (e) {
      setPreview(null);
      if (e instanceof HandoffApiError && e.status === 404) {
        setImportError("ไม่พบการส่งออกที่ตรงกับไฟล์นี้ในหน้านี้ ตรวจว่าเป็นไฟล์แก้ไขที่ได้จากไฟล์ส่งออกของหน้านี้ ไม่ใช่ของหน้าอื่น");
      } else if (e instanceof HandoffApiError && e.status === 413) {
        setImportError("ไฟล์ใหญ่เกินกว่าที่เซิร์ฟเวอร์รับ (2 MB)");
      } else {
        setImportError(errMsg(e));
      }
    } finally {
      setPreviewing(false);
    }
  }

  async function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setPreview(null);
    setEditsFile(null);
    setResult(null);
    setNothing(null);
    setStale(false);
    const size = checkFileSize(file.size, MAX_EDITS_BYTES, "แก้ไข");
    if (!size.ok) {
      setImportError(size.message);
      return;
    }
    let text: string;
    try {
      text = await readFileText(file);
    } catch (err) {
      setImportError(errMsg(err));
      return;
    }
    const parsed = parseEditsFile(text);
    if (!parsed.ok) {
      setImportError(parsed.message);
      return;
    }
    setEditsFile(parsed.value);
    setEditsName(file.name);
    await runPreview(parsed.value);
  }

  function toggle(id: string, on: boolean) {
    setTicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function doApply() {
    if (!preview || !editsFile) return;
    setApplying(true);
    setImportError(null);
    setNothing(null);
    setStale(false);
    try {
      const r = await postJson<FigmaApplyDto>(handoffUrl(pageId, "/figma/apply"), {
        baseRevision: preview.currentRevision,
        editsFile,
        acceptFlagged: acceptFlaggedIds(preview.nodes, ticked),
      });
      setResult(r);
      setPreview(null);
      setEditsFile(null);
      toast.success(`นำการแก้ไขเข้าแล้ว ${r.applied.length} รายการ${r.skipped.length ? ` · ข้าม ${r.skipped.length}` : ""}`);
      onChanged();
    } catch (e) {
      if (e instanceof HandoffApiError && e.status === 409) {
        setStale(true);
        setImportError("หน้านี้ถูกแก้ไประหว่างที่ตรวจสอบ (มีรุ่นใหม่กว่า) ยังไม่มีอะไรถูกบันทึก กด “ตรวจใหม่” เพื่อดูรายการล่าสุดอีกครั้ง");
      } else if (e instanceof HandoffApiError && e.code === "NOTHING_TO_APPLY") {
        setNothing(asSkipped(e.body.skipped));
        setImportError("ไม่มีรายการที่นำเข้าได้");
      } else if (e instanceof HandoffApiError && e.status === 422 && Array.isArray(e.body.issues)) {
        const issues = e.body.issues as { message?: string }[];
        setImportError(`${e.message} (${issues.map((i) => i.message).filter(Boolean).slice(0, 3).join("; ")})`);
      } else {
        setImportError(errMsg(e));
      }
    } finally {
      setApplying(false);
    }
  }

  const count = preview ? applyCount(preview.nodes, ticked) : 0;
  const warnings = preview ? figmaWarnings(preview) : [];

  return (
    <div className="grid gap-5">
      <Panel
        title="ส่งออกไป Figma"
        subtitle="ระบบนี้แลกเปลี่ยนเป็นไฟล์เท่านั้น ไม่ได้เชื่อมต่อกับ Figma โดยตรง คุณต้องทำขั้นตอนใน Figma เอง"
      >
        <ol className="grid gap-4 text-sm">
          <li className="grid gap-2">
            <p><b>1. ดาวน์โหลดปลั๊กอิน</b> แล้วแตก zip (จะได้ manifest.json, code.js, ui.html) จากนั้นใน Figma desktop เลือก Plugins &gt; Development &gt; Import plugin from manifest… แล้วเลือกไฟล์ manifest.json (เปิดใช้จาก Plugins &gt; Development &gt; MarsOS Website Bridge for Figma)</p>
            <div className="flex flex-wrap items-center gap-2">
              <a href={PLUGIN_URL} download>
                <Button type="button" variant="outline" size="sm"><Download className="mr-1.5 h-4 w-4" />ดาวน์โหลดปลั๊กอิน (.zip)</Button>
              </a>
              <Chip tone="warn">ปลั๊กอินนี้ยังไม่ได้ทดสอบกับ Figma จริง</Chip>
            </div>
            <p className="text-xs text-gray-500">ส่วนตรรกะของปลั๊กอินทดสอบแล้วนอก Figma แต่การเรียก Figma API จริงยังไม่เคยรัน ครั้งแรกอาจต้องแก้รายละเอียดเล็กน้อย ปลั๊กอินไม่มีสิทธิ์ใช้เครือข่าย ไฟล์ไม่ออกจากเครื่องคุณถ้าคุณไม่ย้ายเอง</p>
          </li>
          <li className="grid gap-2">
            <p><b>2. ส่งออกไฟล์หน้าเว็บ</b> ระบบจะสร้างไฟล์ .marsos-figma.json และให้ดาวน์โหลดทันที</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" onClick={doExport} disabled={exporting}>
                {exporting ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Download className="mr-1.5 h-4 w-4" />}
                ส่งออกไฟล์สำหรับ Figma
              </Button>
              {exportedName ? <span className="text-xs text-emerald-700 dark:text-emerald-300">ดาวน์โหลดแล้ว: {exportedName}</span> : null}
            </div>
            {exportError ? <p className={NOTE_RED}>{exportError}</p> : null}
          </li>
          <li>
            <b>3. นำไฟล์เข้า Figma</b> เปิดปลั๊กอิน เลือกไฟล์ที่ได้ในข้อ 2 แล้วกด Import into Figma ปลั๊กอินจะสร้าง 3 เฟรม (desktop 1440, tablet 768, mobile 390) วางไว้ในหน้า Figma เดียวกัน
          </li>
          <li>
            <b>4. แก้ใน Figma</b> เปลี่ยนข้อความ สี ระยะห่าง ขนาด การจัดวาง สลับลำดับหรือลบ node ได้ อย่าย้ายเฟรมทั้งสามออกจากหน้า Figma เดียวกัน ของที่ใส่กลับเข้าหน้าเว็บไม่ได้ (หมุน เงา เอฟเฟกต์ ตำแหน่งแบบลอย gradient ฯลฯ) จะถูกแจ้งเป็นรายการปฏิเสธ
          </li>
          <li>
            <b>5. ส่งออกไฟล์แก้ไขจากปลั๊กอิน</b> กด Export edits จะได้ไฟล์ marsos-figma-edits-….json แล้วนำมาใส่ในบล็อก “นำกลับจาก Figma” ด้านล่าง
          </li>
        </ol>
      </Panel>

      <Panel title="นำกลับจาก Figma" subtitle="ตรวจรายการก่อนเสมอ ยังไม่มีอะไรเขียนลงหน้าจนกว่าจะกดนำเข้า">
        <div className="grid gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={onPickFile} />
            <Button type="button" variant="outline" size="sm" disabled={previewing || applying} onClick={() => fileRef.current?.click()}>
              {previewing ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Upload className="mr-1.5 h-4 w-4" />}
              เลือกไฟล์แก้ไขจาก Figma (.json)
            </Button>
            <span className="text-xs text-gray-500">
              {editsName ? `${editsName} · ` : ""}ใหญ่สุด {formatBytes(MAX_EDITS_BYTES)}
            </span>
          </div>

          {importError ? (
            <div className={NOTE_RED}>
              <p className="flex items-start gap-2"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" /><span>{importError}</span></p>
              {stale && editsFile ? (
                <Button type="button" size="sm" variant="outline" className="mt-2" disabled={previewing} onClick={() => void runPreview(editsFile)}>
                  ตรวจใหม่
                </Button>
              ) : null}
              {nothing && nothing.length > 0 ? (
                <ul className="mt-2 grid gap-1 text-xs">
                  {nothing.map((s) => (
                    <li key={s.id}><span className="font-mono">{s.id}</span> · {s.status ? `${STATUS_TH[s.status] ?? s.status} · ` : ""}{s.reason ?? ""}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {result ? (
            <div className={NOTE_GREEN}>
              <p className="flex items-start gap-2 font-medium">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                นำเข้าแล้ว {result.applied.length} รายการ ({result.opCount} การแก้) · หน้าเป็นรุ่น {result.revision}
              </p>
              <p className="mt-1 text-xs">ระบบบันทึกเวอร์ชันของหน้าไว้ก่อนนำเข้า ย้อนกลับได้จากเวอร์ชันของหน้า</p>
              {result.skipped.length > 0 ? (
                <details className="mt-2 text-xs">
                  <summary className="cursor-pointer">ข้ามไป {result.skipped.length} รายการ</summary>
                  <ul className="mt-1 grid gap-1">
                    {result.skipped.map((s) => (
                      <li key={s.id}><span className="font-mono">{s.id}</span> · {STATUS_TH[s.status] ?? s.status} · {s.reason}</li>
                    ))}
                  </ul>
                </details>
              ) : null}
              <Link href={editorHref} className="mt-2 inline-block font-medium underline">เปิดหน้านี้ในตัวแก้ไข</Link>
            </div>
          ) : null}

          {preview ? (
            <PreviewReview
              preview={preview}
              ticked={ticked}
              onToggle={toggle}
              warnings={warnings}
              count={count}
              applying={applying}
              onApply={doApply}
            />
          ) : null}
        </div>
      </Panel>
    </div>
  );
}

function PreviewReview({ preview, ticked, onToggle, warnings, count, applying, onApply }: {
  preview: FigmaPreviewDto;
  ticked: Set<string>;
  onToggle: (id: string, on: boolean) => void;
  warnings: string[];
  count: number;
  applying: boolean;
  onApply: () => void;
}) {
  const c = preview.counts;
  const empty = preview.nodes.length === 0 && preview.rejected.length === 0;
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        <Chip tone="ok" dot>รับได้ {c.accept}</Chip>
        <Chip tone="warn" dot>ต้องยืนยัน {c.flag}</Chip>
        <Chip tone="bad" dot>ขัดแย้ง {c.conflict}</Chip>
        <Chip tone="muted" dot>ปฏิเสธ {c.reject}</Chip>
        <Chip tone="muted">ไม่มีการเปลี่ยน {preview.untouchedCount} node</Chip>
      </div>

      {warnings.map((w) => (
        <p key={w} className={`${NOTE_AMBER} flex items-start gap-2`}><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />{w}</p>
      ))}

      {empty ? <p className="text-sm text-gray-500">ไฟล์นี้ไม่มีการแก้ไขที่ต่างจากตอนส่งออก</p> : null}

      {preview.nodes.map((n, i) => (
        <div key={`${n.nodeId ?? "new"}-${i}`} className="rounded-2xl border border-black/5 bg-white/60 p-3 dark:bg-white/5">
          <p className="mb-2 text-sm font-semibold text-brand-navy">{n.label}</p>
          <div className="grid gap-2">
            {n.changes.map((ch) => (
              <ChangeRow key={ch.id} change={ch} checked={ticked.has(ch.id)} onToggle={(on) => onToggle(ch.id, on)} />
            ))}
          </div>
        </div>
      ))}

      {preview.rejected.length > 0 ? (
        <details className="rounded-2xl border border-black/5 bg-white/40 p-3 text-sm dark:bg-white/5">
          <summary className="cursor-pointer font-medium">รายการที่ปฏิเสธ ({preview.rejected.length}) ใส่กลับเข้าหน้าเว็บไม่ได้</summary>
          <ul className="mt-2 grid gap-2">
            {preview.rejected.map((r) => (
              <li key={r.id} className="text-[13px]">
                <span className="font-medium">{r.label}</span> · {r.prop}{r.bp ? ` (${r.bp})` : ""}
                <span className="ml-1 text-gray-600">{r.reasonText}</span>
                {r.value !== undefined && r.value !== null ? <span className="ml-1"><ValueView value={r.value} /></span> : null}
                {r.note ? <span className="ml-1 text-xs text-gray-500">{r.note}</span> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={onApply} disabled={applying || count === 0}>
          {applying ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
          นำการแก้ไขเข้า ({count} รายการ)
        </Button>
        <span className="text-xs text-gray-500">รายการ “รับได้” นำเข้าเลย ส่วน “ต้องยืนยัน/ขัดแย้ง” ต้องติ๊กก่อน ระบบบันทึกเวอร์ชันของหน้าไว้ให้ก่อนนำเข้า</span>
      </div>
    </div>
  );
}

function ChangeRow({ change, checked, onToggle }: { change: FigmaChangeDto; checked: boolean; onToggle: (on: boolean) => void }) {
  const showCur = change.kind === "prop" && showCurrent(change);
  return (
    <div className="flex flex-wrap items-start gap-x-3 gap-y-1 rounded-xl border border-black/5 px-3 py-2 text-[13px]">
      {change.selectable ? (
        <input
          type="checkbox"
          className="mt-1 h-4 w-4"
          checked={checked}
          onChange={(e) => onToggle(e.target.checked)}
          aria-label={`นำเข้ารายการ ${change.prop}`}
        />
      ) : <span className="w-4" aria-hidden />}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{KIND_TH[change.kind] ?? change.kind} · {change.prop}</span>
          {change.bp ? <Chip tone="muted">{change.bp}</Chip> : null}
          <Chip tone={STATUS_TONE[change.status] ?? "muted"}>{STATUS_TH[change.status] ?? change.status}</Chip>
        </div>
        {change.kind === "prop" || change.kind === "move" ? (
          <p className="mt-1 flex flex-wrap items-center gap-1.5">
            <ValueView value={change.before} /> <span aria-hidden>→</span> <ValueView value={change.after} />
          </p>
        ) : null}
        {showCur ? (
          <p className="mt-0.5 text-xs text-gray-500">ค่าในหน้าตอนนี้: <ValueView value={change.current} /></p>
        ) : null}
        <p className="mt-0.5 text-xs text-gray-600">{change.reasonText}{change.note ? ` · ${change.note}` : ""}</p>
      </div>
    </div>
  );
}
