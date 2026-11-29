"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Copy, Download, Loader2, TriangleAlert, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Chip, Panel, type ChipTone } from "@/components/ds";
import {
  MAX_DESIGN_MD_CHARS,
  type StitchApplyDto,
  type StitchExportDto,
  type StitchOutlineNodeDto,
  type StitchPreviewDto,
} from "@/lib/website-builder/interchange-types";
import { errMsg, selectCls } from "../shared";
import { HandoffApiError, copyText, downloadText, handoffUrl, postJson, readFileText } from "./api";
import {
  MAX_STITCH_HTML_BYTES, byteLength, checkFileSize, checkHtmlText, checkTextLength, formatBytes, groupIssues, issueText,
  nodeTypeLabel, stitchApplyErrorText, stitchPosition, STITCH_SEVERITY_TH,
} from "./handoff-logic";

const NOTE_AMBER =
  "rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200";
const NOTE_RED =
  "rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300";
const NOTE_GREEN =
  "rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200";

const SEVERITY_TONE: Record<string, ChipTone> = { error: "bad", warning: "warn", info: "info" };
const TOKEN_KIND_TH: Record<string, string> = { color: "สี", type: "ตัวอักษร", space: "ระยะห่าง" };

type PendingImage = { tempId: string; url: string; alt: string };
type Roots = { id: string; label: string }[];

export function StitchPanel({ pageId, editorHref, roots, reloadPage, onChanged, onHistory }: {
  pageId: string;
  editorHref: string;
  roots: Roots;
  /** Reloads the page and returns its newest roots (used after a 409). */
  reloadPage: () => Promise<{ revision: number; roots: Roots } | null>;
  onChanged: () => void;
  onHistory: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);

  // export
  const [exporting, setExporting] = useState(false);
  const [exported, setExported] = useState<StitchExportDto | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [copyNote, setCopyNote] = useState<string | null>(null);

  // import
  const [html, setHtml] = useState("");
  const [htmlName, setHtmlName] = useState("");
  const [designMd, setDesignMd] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<StitchPreviewDto | null>(null);
  const [revision, setRevision] = useState<number | null>(null);
  const [mode, setMode] = useState<string>("end");
  const [dropPending, setDropPending] = useState(false);
  const [applying, setApplying] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [errorPending, setErrorPending] = useState<PendingImage[] | null>(null);
  const [result, setResult] = useState<StitchApplyDto | null>(null);

  async function doExport() {
    setExporting(true);
    setExportError(null);
    setCopyNote(null);
    try {
      const r = await postJson<StitchExportDto>(handoffUrl(pageId, "/stitch/export"));
      setExported(r);
      toast.success("สร้าง prompt และ DESIGN.md แล้ว");
      onHistory();
    } catch (e) {
      setExportError(errMsg(e));
    } finally {
      setExporting(false);
    }
  }

  async function doCopy(text: string, label: string) {
    const ok = await copyText(text);
    if (ok) {
      setCopyNote(null);
      toast.success(`คัดลอก ${label} แล้ว`);
    } else {
      setCopyNote("คัดลอกอัตโนมัติไม่ได้ในเบราว์เซอร์นี้ ให้คลิกในช่องข้อความ กด Ctrl/Cmd+A แล้ว Ctrl/Cmd+C เอง หรือใช้ปุ่มดาวน์โหลด");
    }
  }

  async function onPickHtml(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImportError(null);
    if (/\.zip$/i.test(file.name)) {
      setImportError("รองรับเฉพาะไฟล์ HTML ยังไม่รองรับไฟล์ .zip ให้แตกไฟล์แล้วเลือกไฟล์ .html หรือวางโค้ดลงในช่อง");
      return;
    }
    const size = checkFileSize(file.size, MAX_STITCH_HTML_BYTES, " HTML ");
    if (!size.ok) {
      setImportError(size.message);
      return;
    }
    try {
      setHtml(await readFileText(file));
      setHtmlName(file.name);
      setPreview(null);
      setResult(null);
    } catch (err) {
      setImportError(errMsg(err));
    }
  }

  async function runPreview(): Promise<StitchPreviewDto | null> {
    const h = checkHtmlText(html);
    if (!h.ok) { setImportError(h.message); return null; }
    const d = checkTextLength(designMd, MAX_DESIGN_MD_CHARS, " DESIGN.md ");
    if (!d.ok) { setImportError(d.message); return null; }
    setPreviewing(true);
    setImportError(null);
    setErrorPending(null);
    setResult(null);
    try {
      const body: { html: string; designMd?: string } = { html };
      if (designMd.trim()) body.designMd = designMd;
      const r = await postJson<{ preview: StitchPreviewDto }>(handoffUrl(pageId, "/stitch/preview"), body);
      setPreview(r.preview);
      setDropPending(false);
      return r.preview;
    } catch (e) {
      setPreview(null);
      setImportError(e instanceof HandoffApiError && e.status === 413 ? "ไฟล์ใหญ่เกินกว่าที่เซิร์ฟเวอร์รับ (2 MB)" : errMsg(e));
      return null;
    } finally {
      setPreviewing(false);
    }
  }

  async function doApply() {
    if (!preview) return;
    setApplying(true);
    setImportError(null);
    setErrorPending(null);
    try {
      // Take the newest revision right before writing; the server rejects with 409 if it moved meanwhile.
      const fresh = await reloadPage();
      if (!fresh) throw new Error("โหลดรุ่นล่าสุดของหน้าไม่สำเร็จ ลองอีกครั้ง");
      setRevision(fresh.revision);
      const ids = fresh.roots.map((r) => r.id);
      const useMode = mode === "end" || ids.indexOf(mode) >= 0 ? mode : "end";
      if (useMode !== mode) setMode(useMode);
      const r = await postJson<StitchApplyDto>(handoffUrl(pageId, "/stitch/apply"), {
        baseRevision: fresh.revision,
        html,
        position: stitchPosition(ids, useMode),
        dropPendingImages: dropPending,
      });
      setResult(r);
      setPreview(null);
      toast.success(`นำเข้าเป็นส่วนใหม่แล้ว (${r.insertedIds.length} องค์ประกอบ${r.droppedImages.length ? ` · ตัดรูป ${r.droppedImages.length}` : ""})`);
      onChanged();
    } catch (e) {
      if (e instanceof HandoffApiError && e.status === 409) {
        await reloadPage();
        await runPreview();
        setImportError("หน้านี้ถูกแก้ไประหว่างที่ตรวจสอบ ยังไม่มีอะไรถูกบันทึก โหลดข้อมูลหน้าใหม่และตรวจผลให้อีกครั้งแล้ว ตรวจตำแหน่งที่จะแทรกก่อนกดนำเข้าอีกครั้ง");
      } else if (e instanceof HandoffApiError && e.status === 422) {
        setImportError(stitchApplyErrorText(e.code, e.message));
        if (e.code === "PENDING_IMAGES" && Array.isArray(e.body.pendingImages)) {
          setErrorPending(e.body.pendingImages as PendingImage[]);
        }
      } else {
        setImportError(errMsg(e));
      }
    } finally {
      setApplying(false);
    }
  }

  const pending = preview?.pendingImages ?? [];
  const shownPending = pending.length > 0 ? pending : errorPending ?? [];

  return (
    <div className="grid gap-5">
      <Panel
        title="ส่งออกไป Google Stitch"
        subtitle="ระบบนี้สร้างข้อความให้คัดลอกไปวางเอง ไม่ได้เชื่อมต่อกับ Stitch โดยตรง"
      >
        <div className="grid gap-3 text-sm">
          <div>
            <Button type="button" size="sm" onClick={doExport} disabled={exporting}>
              {exporting ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
              สร้าง prompt และ DESIGN.md
            </Button>
          </div>
          {exportError ? <p className={NOTE_RED}>{exportError}</p> : null}
          {copyNote ? <p className={NOTE_AMBER}>{copyNote}</p> : null}
          {exported ? (
            <div className="grid gap-4 lg:grid-cols-2">
              <TextBlock
                title="Prompt"
                text={exported.prompt}
                onCopy={() => doCopy(exported.prompt, "prompt")}
                onDownload={() => downloadText("stitch-prompt.txt", exported.prompt, "text/plain")}
                downloadLabel="ดาวน์โหลด .txt"
              />
              <TextBlock
                title="DESIGN.md"
                text={exported.designMd}
                onCopy={() => doCopy(exported.designMd, "DESIGN.md")}
                onDownload={() => downloadText("DESIGN.md", exported.designMd, "text/markdown")}
                downloadLabel="ดาวน์โหลด .md"
              />
            </div>
          ) : null}
          <ol className="grid gap-1.5 text-sm">
            <li><b>1.</b> กดสร้าง prompt และ DESIGN.md ด้านบน</li>
            <li><b>2.</b> เปิด Google Stitch เอง แล้ววาง prompt (และ DESIGN.md ถ้า Stitch ให้แนบ) ลงไปด้วยตัวเอง</li>
            <li><b>3.</b> ปรับดีไซน์ใน Stitch จนพอใจ</li>
            <li><b>4.</b> ส่งออกเป็น HTML จาก Stitch แล้วนำมาใส่ในบล็อก “นำกลับจาก Google Stitch” ด้านล่าง</li>
          </ol>
          {exported ? (
            <details className="text-xs text-gray-600">
              <summary className="cursor-pointer">โครงหน้าที่ส่งออก ({exported.outline.length} ส่วน)</summary>
              <ul className="mt-1 grid gap-0.5">
                {exported.outline.map((o) => (
                  <li key={o.id}>{nodeTypeLabel(o.type)}{o.text ? `: ${o.text}` : ""}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      </Panel>

      <Panel
        title="นำกลับจาก Google Stitch"
        subtitle="HTML ที่นำเข้าจะกลายเป็นส่วนใหม่ของหน้า ไม่ทับของเดิม ระบบบันทึกเวอร์ชันของหน้าไว้ก่อนนำเข้า"
      >
        <div className="grid gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <input ref={fileRef} type="file" accept=".html,.htm,text/html" className="hidden" onChange={onPickHtml} />
            <Button type="button" variant="outline" size="sm" disabled={previewing || applying} onClick={() => fileRef.current?.click()}>
              <Upload className="mr-1.5 h-4 w-4" />เลือกไฟล์ HTML
            </Button>
            <span className="text-xs text-gray-500">
              {htmlName ? `${htmlName} · ` : ""}รับเฉพาะ .html/.htm (ไม่รองรับ .zip) ใหญ่สุด {formatBytes(MAX_STITCH_HTML_BYTES)}
            </span>
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="stitch-html" className="text-[13px] text-brand-navy">หรือวางโค้ด HTML</label>
            <Textarea
              id="stitch-html"
              value={html}
              onChange={(e) => { setHtml(e.target.value); setHtmlName(""); setPreview(null); }}
              rows={8}
              className="font-mono text-xs"
              placeholder="<section>…</section>"
              spellCheck={false}
            />
            <p className="text-xs text-gray-500">{formatBytes(byteLength(html))} / {formatBytes(MAX_STITCH_HTML_BYTES)}</p>
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="stitch-design-md" className="text-[13px] text-brand-navy">DESIGN.md ที่ปรับแล้ว (ไม่บังคับ)</label>
            <Textarea
              id="stitch-design-md"
              value={designMd}
              onChange={(e) => { setDesignMd(e.target.value); setPreview(null); }}
              rows={5}
              className="font-mono text-xs"
              spellCheck={false}
            />
            <p className="text-xs text-gray-500">ใช้เทียบกับสี/ตัวอักษรของโปรเจกต์เท่านั้น ไม่ถูกนำไปใช้อัตโนมัติ ({designMd.length.toLocaleString("en-US")} / {MAX_DESIGN_MD_CHARS.toLocaleString("en-US")} ตัวอักษร)</p>
          </div>
          <div>
            <Button type="button" size="sm" onClick={() => void runPreview()} disabled={previewing || applying || !html.trim()}>
              {previewing ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
              ตรวจ HTML (ยังไม่เขียนลงหน้า)
            </Button>
          </div>

          {importError ? (
            <p className={`${NOTE_RED} flex items-start gap-2`}><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />{importError}</p>
          ) : null}

          {result ? (
            <div className={NOTE_GREEN}>
              <p className="flex items-start gap-2 font-medium">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                เพิ่มส่วนใหม่แล้ว {result.insertedIds.length} องค์ประกอบ · หน้าเป็นรุ่น {result.revision}
              </p>
              <p className="mt-1 text-xs">ระบบบันทึกเวอร์ชันของหน้าไว้ก่อนนำเข้า ย้อนกลับได้จากเวอร์ชันของหน้า</p>
              {result.droppedImages.length > 0 ? (
                <p className="mt-1 text-xs">ตัดรูปที่ยังไม่มีออก {result.droppedImages.length} รูป อัปโหลดรูปเหล่านี้แล้วใส่ในตัวแก้ไขเอง</p>
              ) : null}
              <Link href={editorHref} className="mt-2 inline-block font-medium underline">เปิดหน้านี้ในตัวแก้ไข</Link>
            </div>
          ) : null}

          {preview ? (
            <PreviewReview
              preview={preview}
              pending={shownPending}
              roots={roots}
              mode={mode}
              onMode={setMode}
              dropPending={dropPending}
              onDrop={setDropPending}
              applying={applying}
              onApply={doApply}
              revision={revision}
            />
          ) : shownPending.length > 0 && importError ? (
            <PendingList items={shownPending} dropPending={dropPending} onDrop={setDropPending} />
          ) : null}
        </div>
      </Panel>
    </div>
  );
}

function TextBlock({ title, text, onCopy, onDownload, downloadLabel }: {
  title: string; text: string; onCopy: () => void; onDownload: () => void; downloadLabel: string;
}) {
  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[13px] font-medium text-brand-navy">{title}</span>
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onCopy}><Copy className="mr-1.5 h-4 w-4" />คัดลอก</Button>
          <Button type="button" variant="outline" size="sm" onClick={onDownload}><Download className="mr-1.5 h-4 w-4" />{downloadLabel}</Button>
        </div>
      </div>
      <Textarea readOnly value={text} rows={12} className="font-mono text-xs" aria-label={title} />
    </div>
  );
}

function PendingList({ items, dropPending, onDrop }: { items: PendingImage[]; dropPending: boolean; onDrop: (v: boolean) => void }) {
  return (
    <div className={NOTE_AMBER}>
      <p className="font-medium">รูปจากเว็บภายนอก {items.length} รูป ยังไม่ถูกนำเข้า</p>
      <p className="mt-1 text-xs">ระบบไม่ดึงรูปจากเว็บอื่นมาเก็บให้ คุณเลือกได้ 2 ทาง คืออัปโหลดรูปในตัวแก้ไขหลังนำเข้า (ช่องรูปจะเป็นที่ว่างไว้ให้) หรือติ๊กด้านล่างเพื่อตัดรูปเหล่านี้ออกตอนนำเข้า</p>
      <ul className="mt-2 grid gap-1 text-xs">
        {items.map((p) => (
          <li key={p.tempId} className="break-all"><span className="font-mono">{p.url}</span>{p.alt ? ` · alt: ${p.alt}` : ""}</li>
        ))}
      </ul>
      <label className="mt-2 flex cursor-pointer items-center gap-2 text-sm">
        <input type="checkbox" className="h-4 w-4" checked={dropPending} onChange={(e) => onDrop(e.target.checked)} />
        นำเข้าโดยตัดรูปที่ยังไม่มีออก
      </label>
    </div>
  );
}

function OutlineTree({ nodes, depth }: { nodes: StitchOutlineNodeDto[]; depth: number }) {
  return (
    <>
      {nodes.map((n) => (
        <li key={n.tempId} className="list-none">
          <div className="flex flex-wrap items-baseline gap-1.5 py-0.5" style={{ paddingLeft: `${depth * 16}px` }}>
            <Chip tone="muted">{nodeTypeLabel(n.type)}</Chip>
            {n.text ? <span className="text-[13px]">{n.text.length > 80 ? `${n.text.slice(0, 79)}…` : n.text}</span> : null}
            {n.pendingImage ? <Chip tone="warn">รูปที่ยังไม่มีไฟล์</Chip> : null}
          </div>
          {n.children.length > 0 ? <ul className="m-0 p-0"><OutlineTree nodes={n.children} depth={depth + 1} /></ul> : null}
        </li>
      ))}
    </>
  );
}

function PreviewReview({ preview, pending, roots, mode, onMode, dropPending, onDrop, applying, onApply, revision }: {
  preview: StitchPreviewDto;
  pending: PendingImage[];
  roots: Roots;
  mode: string;
  onMode: (v: string) => void;
  dropPending: boolean;
  onDrop: (v: boolean) => void;
  applying: boolean;
  onApply: () => void;
  revision: number | null;
}) {
  const s = preview.stats;
  const byType = Object.keys(s.byType).map((k) => `${nodeTypeLabel(k)} ${s.byType[k]}`).join(" · ");
  const groups = groupIssues(preview.issues);
  const diff = preview.designMdDiff;
  const nothingToInsert = preview.newNodes.length === 0;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap gap-2">
        <Chip tone="ok" dot>จะสร้าง {s.nodesCreated} องค์ประกอบ</Chip>
        <Chip tone="muted">อ่านจาก HTML {s.elementsSeen} แท็ก</Chip>
        <Chip tone={s.skippedElements ? "warn" : "muted"}>ข้าม {s.skippedElements}</Chip>
        <Chip tone="muted">ตัดแอตทริบิวต์ {s.droppedAttributes}</Chip>
        <Chip tone="muted">ซ้อนลึกสุด {s.maxDepth}</Chip>
      </div>
      {byType ? <p className="text-xs text-gray-500">ชนิดที่สร้าง: {byType}</p> : null}

      <div>
        <p className="mb-1 text-[13px] font-medium text-brand-navy">ส่วนที่จะเพิ่มเข้าหน้า</p>
        {nothingToInsert ? (
          <p className="text-sm text-gray-500">ไม่พบเนื้อหาที่นำเข้าได้</p>
        ) : (
          <ul className="m-0 max-h-72 overflow-auto rounded-2xl border border-black/5 bg-white/50 p-2 dark:bg-white/5"><OutlineTree nodes={preview.newNodes} depth={0} /></ul>
        )}
      </div>

      {groups.map((g) => (
        <div key={g.severity}>
          <p className="mb-1 flex items-center gap-2 text-[13px] font-medium text-brand-navy">
            <Chip tone={SEVERITY_TONE[g.severity] ?? "muted"} dot>{STITCH_SEVERITY_TH[g.severity] ?? g.severity}</Chip>
            {g.items.length} รายการ
          </p>
          <ul className="grid gap-1 text-[13px]">
            {g.items.map((it, i) => {
              const th = issueText(it.code);
              return (
                <li key={`${it.code}-${it.path}-${i}`}>
                  <span className="font-mono text-[11px] text-gray-500">{it.code}</span>{" "}
                  {th ? <span>{th} · </span> : null}
                  <span className="text-gray-600">{it.message}</span>
                  {it.path ? <span className="ml-1 font-mono text-[11px] text-gray-500">{it.path}</span> : null}
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      {pending.length > 0 ? <PendingList items={pending} dropPending={dropPending} onDrop={onDrop} /> : null}

      {diff ? (
        <div className="rounded-2xl border border-black/5 bg-white/50 p-3 dark:bg-white/5">
          <p className="text-[13px] font-medium text-brand-navy">DESIGN.md เทียบกับระบบดีไซน์ของโปรเจกต์ (แสดงอย่างเดียว)</p>
          <p className={`${NOTE_AMBER} mt-2`}>ค่าเหล่านี้ไม่ถูกนำไปใช้อัตโนมัติ การนำเข้า HTML ไม่เปลี่ยนสีหรือตัวอักษรของโปรเจกต์ ถ้าต้องการใช้ ให้ไปแก้ใน Design System ของโปรเจกต์เอง</p>
          {!diff.recognised ? <p className="mt-2 text-sm text-gray-500">ไม่พบสีหรือตัวอักษรที่อ่านได้ในไฟล์นี้</p> : null}
          {diff.changes.length > 0 ? (
            <ul className="mt-2 grid gap-1 text-[13px]">
              {diff.changes.map((c, i) => (
                <li key={`${c.kind}-${c.name}-${c.field ?? ""}-${i}`}>
                  <Chip tone={c.status === "added" ? "info" : "warn"}>{c.status === "added" ? "เพิ่ม" : "เปลี่ยน"}</Chip>{" "}
                  {TOKEN_KIND_TH[c.kind] ?? c.kind} · {c.name}{c.field ? ` (${c.field})` : ""}:{" "}
                  <span className="font-mono text-[12px]">{c.before ?? "-"} → {c.after}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <p className="mt-2 text-xs text-gray-500">ค่าที่เหมือนเดิม {diff.unchanged} รายการ</p>
          {diff.issues.length > 0 ? (
            <ul className="mt-1 grid gap-0.5 text-xs text-gray-600">
              {diff.issues.map((it, i) => <li key={`${it.code}-${i}`}>{issueText(it.code) ?? it.code} · {it.message}</li>)}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-1.5 sm:max-w-md">
        <label htmlFor="stitch-position" className="text-[13px] text-brand-navy">ตำแหน่งที่จะแทรก</label>
        <select id="stitch-position" className={selectCls} value={mode} onChange={(e) => onMode(e.target.value)}>
          <option value="end">ต่อท้ายหน้า</option>
          {roots.map((r) => (
            <option key={r.id} value={r.id}>แทรกก่อนส่วนที่ {r.label}</option>
          ))}
        </select>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={onApply} disabled={applying || nothingToInsert}>
          {applying ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
          นำเข้าเป็นส่วนใหม่ของหน้า
        </Button>
        <span className="text-xs text-gray-500">
          ระบบบันทึกเวอร์ชันของหน้าไว้ก่อนนำเข้า{revision !== null ? ` (รุ่นล่าสุดที่โหลดไว้ ${revision})` : ""}
        </span>
      </div>
    </div>
  );
}
