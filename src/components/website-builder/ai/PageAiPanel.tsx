"use client";

import { useState, type ReactNode } from "react";
import { Loader2, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Chip, UnderlineTabs } from "@/components/ds";
import type {
  PageChatEditPreviewResponse, PageCopyPreviewResponse, PageCritiqueResponse, PageSeoValue,
} from "@/lib/website-builder/ai/api-types";
import type { WbPatch } from "@/lib/website-builder/tree/patch-types";
import { Field } from "../shared";
import {
  applyChatEdit, applyCopy, applySeo, previewChatEdit, previewCopy, previewSeo, runCritique,
} from "./ai-api";
import {
  aiErrorMessage, canApply, counterText, hasOps, isConflict, previewCounters, type AiErrorLike,
} from "./ai-logic";
import AiCostNotice from "./AiCostNotice";

type TabId = "copy" | "edit" | "critique" | "seo";

export interface PageAiPanelProps {
  pageId: string;
  /** The project is locked or archived: nothing can be applied. */
  locked: boolean;
  selectedNodeId: string | null;
  /** The page revision the editor has from the server. */
  currentRevision: number;
  /** The editor has no unsaved operations (nothing queued, nothing saving). */
  queueIdle: boolean;
  reload: () => Promise<void>;
  onClose: () => void;
}

interface TabProps {
  pageId: string;
  locked: boolean;
  currentRevision: number;
  queueIdle: boolean;
  reload: () => Promise<void>;
}

/** Lines of text a patch would write (set ops only), for the preview list. */
function patchTexts(patch: WbPatch): string[] {
  const out: string[] = [];
  for (const op of patch.ops) {
    const v = (op as unknown as { value?: unknown }).value;
    if (typeof v === "string" && v.trim()) out.push(v.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160));
  }
  return out;
}

function PreviewActions({ reason, applying, extraDisabled, onApply, onDiscard }: {
  reason: string | null; applying: boolean; extraDisabled?: boolean; onApply: () => void; onDiscard: () => void;
}) {
  return (
    <div className="grid gap-2">
      {reason ? <p className="text-xs text-amber-700 dark:text-amber-300">{reason}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" size="sm" disabled={applying} onClick={onDiscard}>ทิ้งผลนี้</Button>
        <Button type="button" size="sm" disabled={applying || reason !== null || extraDisabled === true} onClick={onApply}>
          {applying ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}นำไปใช้
        </Button>
      </div>
    </div>
  );
}

function RunRow({ label, busy, disabled, onRun }: { label: string; busy: boolean; disabled: boolean; onRun: () => void }) {
  return (
    <div className="grid gap-1.5">
      <Button type="button" disabled={disabled || busy} onClick={onRun}>
        {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1.5 h-4 w-4" />}{label}
      </Button>
      <AiCostNotice />
    </div>
  );
}

/** Shared failure handling of an apply: a stale page asks for a new preview. Returns true when the preview must be dropped. */
function applyFailed(e: unknown): boolean {
  toast.error(aiErrorMessage(e as AiErrorLike));
  return isConflict(e as AiErrorLike);
}

// ── tab: copy ───────────────────────────────────────────────────────────────
function CopyTab({ pageId, locked, currentRevision, queueIdle, reload }: TabProps) {
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  const [preview, setPreview] = useState<PageCopyPreviewResponse | null>(null);

  async function run() {
    setBusy(true);
    try {
      setPreview(await previewCopy(pageId));
    } catch (e) {
      toast.error(aiErrorMessage(e as AiErrorLike));
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!preview) return;
    setApplying(true);
    try {
      await applyCopy(pageId, preview.baseRevision, preview.patch);
      toast.success("นำข้อความจาก AI ไปใช้แล้ว (บันทึกเวอร์ชันก่อนแก้ไว้ให้)");
      setPreview(null);
      await reload();
    } catch (e) {
      if (applyFailed(e)) setPreview(null);
    } finally {
      setApplying(false);
    }
  }

  const reason = canApply({ queueIdle, locked, previewBaseRevision: preview ? preview.baseRevision : null, currentRevision });
  const texts = preview ? patchTexts(preview.patch) : [];

  return (
    <div className="grid gap-3">
      <p className="text-[13px] text-gray-600">AI เขียนข้อความของทั้งหน้าใหม่ให้เข้ากับธุรกิจ แก้เฉพาะข้อความ ไม่เปลี่ยนโครงหน้า ดูผลก่อนแล้วค่อยกดนำไปใช้</p>
      <RunRow label="ให้ AI เขียนข้อความ" busy={busy} disabled={locked || applying} onRun={() => void run()} />
      {preview ? (
        <div className="grid gap-2 rounded-xl border border-input bg-white/70 p-3 text-[13px]">
          <p className="font-semibold text-brand-navy">{counterText("copy", previewCounters(preview))}</p>
          {texts.length > 0 ? (
            <ul className="grid max-h-56 gap-1 overflow-y-auto text-gray-600">
              {texts.slice(0, 30).map((t, i) => <li key={i} className="break-words">• {t}</li>)}
              {texts.length > 30 ? <li className="text-xs text-gray-500">และอีก {texts.length - 30} รายการ</li> : null}
            </ul>
          ) : null}
          {hasOps(preview.patch) ? null : <p className="text-gray-500">AI ไม่มีข้อความที่จะแก้</p>}
          <PreviewActions reason={reason} applying={applying} extraDisabled={!hasOps(preview.patch)} onApply={() => void apply()} onDiscard={() => setPreview(null)} />
        </div>
      ) : null}
    </div>
  );
}

// ── tab: chat edit ──────────────────────────────────────────────────────────
function EditTab({ pageId, locked, currentRevision, queueIdle, reload, selectedNodeId }: TabProps & { selectedNodeId: string | null }) {
  const [instruction, setInstruction] = useState("");
  const [onlySelected, setOnlySelected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  const [preview, setPreview] = useState<PageChatEditPreviewResponse | null>(null);

  const useSelected = onlySelected && selectedNodeId !== null;

  async function run() {
    if (!instruction.trim()) { toast.error("กรุณาพิมพ์คำสั่งที่ต้องการให้ AI แก้"); return; }
    setBusy(true);
    try {
      setPreview(await previewChatEdit(pageId, instruction.trim(), useSelected && selectedNodeId ? selectedNodeId : undefined));
    } catch (e) {
      toast.error(aiErrorMessage(e as AiErrorLike));
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!preview) return;
    setApplying(true);
    try {
      await applyChatEdit(pageId, preview.baseRevision, preview.patch);
      toast.success("นำการแก้ไขจาก AI ไปใช้แล้ว (บันทึกเวอร์ชันก่อนแก้ไว้ให้)");
      setPreview(null);
      await reload();
    } catch (e) {
      if (applyFailed(e)) setPreview(null);
    } finally {
      setApplying(false);
    }
  }

  const reason = canApply({ queueIdle, locked, previewBaseRevision: preview ? preview.baseRevision : null, currentRevision });
  const nothing = preview ? !hasOps(preview.patch) || preview.refused !== null : false;

  return (
    <div className="grid gap-3">
      <Field label="สั่ง AI ให้แก้หน้านี้" htmlFor="wb-ai-edit-text" hint="เช่น ทำหัวข้อให้สั้นลง หรือเปลี่ยนน้ำเสียงให้เป็นกันเองมากขึ้น">
        <Textarea id="wb-ai-edit-text" rows={4} maxLength={1500} value={instruction} disabled={locked || busy || applying} onChange={(e) => setInstruction(e.target.value)} />
      </Field>
      <label className="flex items-center gap-2 text-[13px] text-brand-navy">
        <input
          type="checkbox"
          className="h-4 w-4"
          checked={onlySelected}
          disabled={locked || busy || applying || selectedNodeId === null}
          onChange={(e) => setOnlySelected(e.target.checked)}
        />
        เฉพาะส่วนที่เลือก{selectedNodeId === null ? " (ยังไม่ได้เลือกส่วนใดบนหน้า)" : ""}
      </label>
      <RunRow label="ให้ AI เสนอการแก้ไข" busy={busy} disabled={locked || applying || !instruction.trim()} onRun={() => void run()} />
      {preview ? (
        <div className="grid gap-2 rounded-xl border border-input bg-white/70 p-3 text-[13px]">
          {preview.summary ? <p className="break-words text-brand-navy">{preview.summary}</p> : null}
          {preview.refused ? <p className="break-words text-amber-700 dark:text-amber-300">AI ไม่ทำตามคำสั่งนี้: {preview.refused}</p> : null}
          <p className="font-semibold text-brand-navy">{counterText("edit", previewCounters(preview))}</p>
          {nothing && !preview.refused ? <p className="text-gray-500">AI ไม่มีอะไรที่จะแก้</p> : null}
          <PreviewActions reason={reason} applying={applying} extraDisabled={nothing} onApply={() => void apply()} onDiscard={() => setPreview(null)} />
        </div>
      ) : null}
    </div>
  );
}

// ── tab: critique ───────────────────────────────────────────────────────────
const SEVERITY_TONE: Record<string, "bad" | "warn" | "muted"> = { high: "bad", medium: "warn", low: "muted" };
const SEVERITY_LABEL: Record<string, string> = { high: "สำคัญ", medium: "ปานกลาง", low: "เล็กน้อย" };

function CritiqueTab({ pageId, locked }: { pageId: string; locked: boolean }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PageCritiqueResponse | null>(null);

  async function run() {
    setBusy(true);
    try {
      setResult(await runCritique(pageId));
    } catch (e) {
      toast.error(aiErrorMessage(e as AiErrorLike));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3">
      <p className="text-[13px] text-gray-600">AI ตรวจดีไซน์ของหน้านี้และให้คะแนนพร้อมข้อแนะนำ ไม่แก้อะไรในหน้า (ผลถูกเก็บกับแนวทางดีไซน์ของโปรเจกต์)</p>
      <RunRow label="ให้ AI ตรวจดีไซน์" busy={busy} disabled={locked} onRun={() => void run()} />
      {locked ? <p className="text-xs text-gray-500">โปรเจกต์ถูกล็อก ตรวจดีไซน์ไม่ได้</p> : null}
      {result ? (
        <div className="grid gap-2 text-[13px]">
          <p className="text-brand-navy"><span className="text-2xl font-semibold">{result.score}</span> / 100</p>
          {result.findings.length === 0 ? <p className="text-gray-500">AI ไม่พบประเด็นที่ต้องแก้</p> : (
            <ul className="grid gap-2">
              {result.findings.map((f, i) => (
                <li key={i} className="grid gap-1 rounded-xl border border-input bg-white/70 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Chip tone={SEVERITY_TONE[f.severity] ?? "muted"}>{SEVERITY_LABEL[f.severity] ?? f.severity}</Chip>
                    <span className="text-xs text-gray-500">{f.area}</span>
                  </div>
                  <p className="break-words text-brand-navy">{f.message}</p>
                  {f.suggestion ? <p className="break-words text-gray-600">แนะนำ: {f.suggestion}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}

// ── tab: SEO ────────────────────────────────────────────────────────────────
function SeoTab({ pageId, locked, currentRevision }: { pageId: string; locked: boolean; currentRevision: number }) {
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  const [seo, setSeo] = useState<PageSeoValue | null>(null);

  async function run() {
    setBusy(true);
    try {
      const r = await previewSeo(pageId);
      setSeo(r.seo);
    } catch (e) {
      toast.error(aiErrorMessage(e as AiErrorLike));
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!seo) return;
    setApplying(true);
    try {
      await applySeo(pageId, seo);
      toast.success("บันทึก SEO ของหน้าแล้ว");
      setSeo(null);
    } catch (e) {
      toast.error(aiErrorMessage(e as AiErrorLike));
    } finally {
      setApplying(false);
    }
  }

  const set = (k: keyof PageSeoValue) => (e: { target: { value: string } }) =>
    setSeo((s) => (s ? { ...s, [k]: e.target.value } : s));
  // SEO text does not depend on the page tree, so only the lock gates it (the revision argument is the current one).
  const reason = canApply({ queueIdle: true, locked, previewBaseRevision: seo ? currentRevision : null, currentRevision });
  const incomplete = seo ? !seo.title.trim() || !seo.metadesc.trim() : false;

  return (
    <div className="grid gap-3">
      <p className="text-[13px] text-gray-600">AI เสนอชื่อ SEO คำอธิบาย และคำหลักของหน้านี้ แก้ไขได้ก่อนกดนำไปใช้</p>
      <RunRow label="ให้ AI เขียน SEO" busy={busy} disabled={locked || applying} onRun={() => void run()} />
      {seo ? (
        <div className="grid gap-3 rounded-xl border border-input bg-white/70 p-3">
          <Field label="ชื่อ SEO" htmlFor="wb-ai-seo-title" hint={`${seo.title.length}/60`}>
            <Input id="wb-ai-seo-title" value={seo.title} maxLength={60} disabled={applying} onChange={set("title")} />
          </Field>
          <Field label="คำอธิบาย (meta description)" htmlFor="wb-ai-seo-desc" hint={`${seo.metadesc.length}/155`}>
            <Textarea id="wb-ai-seo-desc" rows={3} value={seo.metadesc} maxLength={155} disabled={applying} onChange={set("metadesc")} />
          </Field>
          <Field label="คำหลัก" htmlFor="wb-ai-seo-kw">
            <Input id="wb-ai-seo-kw" value={seo.focuskw} maxLength={60} disabled={applying} onChange={set("focuskw")} />
          </Field>
          <PreviewActions reason={reason} applying={applying} extraDisabled={incomplete} onApply={() => void apply()} onDiscard={() => setSeo(null)} />
        </div>
      ) : null}
    </div>
  );
}

function TabBody({ active, id, children }: { active: TabId; id: TabId; children: ReactNode }) {
  // Kept mounted so a preview survives a tab switch.
  return <div className={active === id ? "" : "hidden"}>{children}</div>;
}

/** The AI drawer of the page editor. Nothing runs until a button is pressed; apply never calls the model again. */
export default function PageAiPanel(p: PageAiPanelProps) {
  const [tab, setTab] = useState<TabId>("copy");
  const shared: TabProps = { pageId: p.pageId, locked: p.locked, currentRevision: p.currentRevision, queueIdle: p.queueIdle, reload: p.reload };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-input px-3 py-2">
        <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-navy"><Sparkles className="h-4 w-4" aria-hidden />ผู้ช่วย AI</h2>
        <Button type="button" variant="ghost" size="sm" aria-label="ปิดผู้ช่วย AI" onClick={p.onClose}><X className="h-4 w-4" /></Button>
      </div>
      <UnderlineTabs<TabId>
        className="px-2"
        value={tab}
        onChange={setTab}
        tabs={[{ id: "copy", label: "ข้อความ" }, { id: "edit", label: "สั่งแก้" }, { id: "critique", label: "ตรวจดีไซน์" }, { id: "seo", label: "SEO" }]}
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {p.locked ? <p className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">โปรเจกต์ถูกล็อก ใช้ AI แก้หน้านี้ไม่ได้</p> : null}
        <TabBody active={tab} id="copy"><CopyTab {...shared} /></TabBody>
        <TabBody active={tab} id="edit"><EditTab {...shared} selectedNodeId={p.selectedNodeId} /></TabBody>
        <TabBody active={tab} id="critique"><CritiqueTab pageId={p.pageId} locked={p.locked} /></TabBody>
        <TabBody active={tab} id="seo"><SeoTab pageId={p.pageId} locked={p.locked} currentRevision={p.currentRevision} /></TabBody>
      </div>
    </div>
  );
}
