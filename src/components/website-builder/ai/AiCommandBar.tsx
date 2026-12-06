"use client";

import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import { ImagePlus, Loader2, Send, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Chip } from "@/components/ds";
import type { WbDocument } from "@/lib/website-builder/tree/types";
import { applyChatEdit, applyRedesign, previewChatEdit, previewRedesign } from "./ai-api";
import type { AiErrorLike } from "./ai-logic";
import AiCostNotice from "./AiCostNotice";
import {
  MAX_TEXT, canSendEdit, canSendRedesign, checkApply, editSummary, failureOutcome, previewDocOf, scopeNodeId, withView, type BarState,
} from "./command-bar-logic";
import { fileToDataUrl } from "./image-attach";
import { canAddImage, checkAttachFile, MAX_IMAGES } from "./image-attach-logic";

export interface AiCommandBarProps {
  pageId: string;
  locked: boolean;
  selectedNodeId: string | null;
  currentRevision: number;
  /** False while the editor still has unsaved edits in flight. */
  queueIdle: boolean;
  /** Re-reads the page from the server into the editor. */
  reload: () => Promise<void>;
  restoreTo: (versionId: string) => Promise<void>;
  /** The editor shows this document read-only; null = back to the real page. */
  onPreview: (doc: WbDocument | null) => void;
}

export default function AiCommandBar({ pageId, locked, selectedNodeId, currentRevision, queueIdle, reload, restoreTo, onPreview }: AiCommandBarProps) {
  const [text, setText] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [wholePage, setWholePage] = useState(false);
  const [state, setState] = useState<BarState>({ kind: "idle" });
  const [notice, setNotice] = useState<string | null>(null);
  const [designOpen, setDesignOpen] = useState(false);
  const [guidance, setGuidance] = useState("");
  const [lastGuidance, setLastGuidance] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const onPreviewRef = useRef(onPreview);
  onPreviewRef.current = onPreview;

  // Leaving the editor must never leave a read-only preview behind.
  useEffect(() => () => onPreviewRef.current(null), []);

  const busy = state.kind === "running" || state.kind === "applying";
  const gate = { locked, queueIdle, busy };
  const hasPreview = state.kind === "editPreview" || state.kind === "redesignPreview";

  function setBar(next: BarState) {
    setState(next);
    onPreview(previewDocOf(next));
  }

  function fail(e: unknown) {
    const out = failureOutcome(e as AiErrorLike);
    setNotice(out.message);
    if (out.dropPreview) setBar({ kind: "idle" });
    else if (state.kind === "applying" || state.kind === "running") setState((s) => (s.kind === "applying" || s.kind === "running" ? { kind: "idle" } : s));
  }

  async function addFiles(files: File[]) {
    let count = images.length;
    const added: string[] = [];
    for (const f of files) {
      if (!canAddImage(count)) { toast.error(`แนบรูปได้สูงสุด ${MAX_IMAGES} รูป`); break; }
      const problem = checkAttachFile(f);
      if (problem) { toast.error(problem); continue; }
      try {
        added.push(await fileToDataUrl(f));
        count++;
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "แนบรูปไม่สำเร็จ");
      }
    }
    if (added.length > 0) setImages((cur) => cur.concat(added).slice(0, MAX_IMAGES));
  }

  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
    if (files.length === 0) return;
    e.preventDefault();
    void addFiles(files);
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    if (locked || busy) return;
    void addFiles(Array.from(e.dataTransfer.files));
  }

  async function sendEdit() {
    const problem = canSendEdit(gate, text);
    if (problem) { setNotice(problem); return; }
    setNotice(null);
    setState({ kind: "running", mode: "edit" });
    try {
      const preview = await previewChatEdit(pageId, text.trim(), scopeNodeId(selectedNodeId, wholePage), images);
      setState({ kind: "editPreview", preview });
    } catch (e) {
      fail(e);
    }
  }

  async function applyEdit() {
    if (state.kind !== "editPreview") return;
    const preview = state.preview;
    const check = checkApply(gate, preview.baseRevision, currentRevision);
    if (!check.ok) {
      setNotice(check.message);
      if (check.dropPreview) setBar({ kind: "idle" });
      return;
    }
    setNotice(null);
    setState({ kind: "applying" });
    try {
      const done = await applyChatEdit(pageId, preview.baseRevision, preview.patch);
      await reload();
      setText("");
      setImages([]);
      setState({ kind: "done", versionId: done.versionId });
    } catch (e) {
      fail(e);
    }
  }

  async function sendRedesign(g: string) {
    const problem = canSendRedesign(gate, g);
    if (problem) { setNotice(problem); return; }
    setNotice(null);
    setLastGuidance(g);
    setDesignOpen(false);
    setState({ kind: "running", mode: "redesign" });
    try {
      const preview = await previewRedesign(pageId, g.trim());
      setBar({ kind: "redesignPreview", preview, view: "after" });
    } catch (e) {
      fail(e);
    }
  }

  async function applyDesign() {
    if (state.kind !== "redesignPreview") return;
    const preview = state.preview;
    const check = checkApply(gate, preview.baseRevision, currentRevision);
    if (!check.ok) {
      setNotice(check.message);
      if (check.dropPreview) setBar({ kind: "idle" });
      return;
    }
    setNotice(null);
    setState({ kind: "applying" });
    try {
      const done = await applyRedesign(pageId, preview.jobId, preview.baseRevision);
      onPreview(null);
      await reload();
      setState({ kind: "done", versionId: done.versionId });
    } catch (e) {
      fail(e);
    }
  }

  async function undo() {
    if (state.kind !== "done") return;
    const versionId = state.versionId;
    setState({ kind: "applying" });
    try {
      await restoreTo(versionId);
      setState({ kind: "idle" });
    } catch {
      setState({ kind: "done", versionId });
      setNotice("ย้อนกลับไม่สำเร็จ กรุณาลองอีกครั้ง");
    }
  }

  function cancel() {
    setNotice(null);
    setBar({ kind: "idle" });
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void sendEdit();
    }
  }

  const inputsOff = locked || busy || hasPreview;
  const edit = state.kind === "editPreview" ? editSummary(state.preview) : null;

  return (
    <div
      className={`grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 rounded-2xl border bg-white/70 p-2 ${dragOver ? "border-brand-blue" : "border-gray-200"}`}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
    >
      {!queueIdle ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">กำลังบันทึกการแก้ไขล่าสุด รอสักครู่</p> : null}
      {notice ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800" role="status">{notice}</p> : null}

      {state.kind === "running" ? (
        <p className="flex items-center gap-2 px-1 text-sm text-brand-navy">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          AI กำลังทำงาน อาจใช้เวลาถึง 1 นาที
        </p>
      ) : null}

      {edit ? (
        <div className="grid gap-2 px-1 text-sm">
          {edit.refused ? (
            <p className="text-brand-navy">AI ไม่ได้แก้ให้ เพราะ: {edit.refused}</p>
          ) : (
            <>
              {edit.summary ? <p className="text-brand-navy">{edit.summary}</p> : null}
              <p className="text-gray-500">{edit.counts}</p>
            </>
          )}
          {edit.dropped.length > 0 ? (
            <div className="text-gray-500">
              <p>ข้ามที่ใช้ไม่ได้ {edit.dropped.length} รายการ</p>
              <ul className="list-disc pl-5">{edit.dropped.slice(0, 5).map((d, i) => <li key={i}>{d}</li>)}</ul>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {!edit.nothing ? <Button size="sm" onClick={() => void applyEdit()} disabled={busy || locked}>ใช้การแก้ไขนี้</Button> : null}
            <Button size="sm" variant="outline" onClick={cancel}>ยกเลิก</Button>
          </div>
        </div>
      ) : null}

      {state.kind === "redesignPreview" ? (
        <div className="grid gap-2 px-1 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Chip active={state.view === "before"} onClick={() => setBar(withView(state, "before"))}>ก่อน</Chip>
            <Chip active={state.view === "after"} onClick={() => setBar(withView(state, "after"))}>หลัง</Chip>
            <span className="text-gray-500">เนื้อหาเหมือนเดิม AI จัดวางใหม่เท่านั้น</span>
          </div>
          {state.preview.dropped.length > 0 ? (
            <div className="text-gray-500">
              <p>ข้ามที่ใช้ไม่ได้ {state.preview.dropped.length} รายการ</p>
              <ul className="list-disc pl-5">{state.preview.dropped.slice(0, 5).map((d, i) => <li key={i}>{d}</li>)}</ul>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void applyDesign()} disabled={busy || locked}>ใช้แบบนี้</Button>
            <Button size="sm" variant="outline" onClick={() => void sendRedesign(lastGuidance)} disabled={busy || locked || !queueIdle}>ออกแบบอีกครั้ง</Button>
            <Button size="sm" variant="outline" onClick={cancel}>ยกเลิก</Button>
          </div>
        </div>
      ) : null}

      {state.kind === "done" ? (
        <div className="flex flex-wrap items-center gap-2 px-1 text-sm text-brand-navy">
          <span>แก้ไขแล้ว</span>
          <Button size="sm" variant="outline" onClick={() => void undo()}>ย้อนกลับ</Button>
          <Button size="sm" variant="ghost" onClick={() => setState({ kind: "idle" })}>ปิด</Button>
        </div>
      ) : null}

      {designOpen && !hasPreview ? (
        <div className="grid gap-2 rounded-xl bg-brand-mist p-3 text-sm">
          <p className="text-brand-navy">AI จะจัดวางทั้งหน้าใหม่ เนื้อหายังเหมือนเดิม คุณดูตัวอย่างก่อนแล้วค่อยเลือกใช้</p>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => void sendRedesign("")} disabled={busy || locked || !queueIdle}>ออกแบบใหม่เลย</Button>
          </div>
          <Textarea
            rows={2}
            maxLength={MAX_TEXT}
            value={guidance}
            placeholder="บอกแนวทางเพิ่มเติม (ไม่บังคับ)"
            aria-label="บอกแนวทางเพิ่มเติม (ไม่บังคับ)"
            onChange={(e) => setGuidance(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => void sendRedesign(guidance)} disabled={busy || locked || !queueIdle || !guidance.trim()}>ออกแบบตามนี้</Button>
            <Button size="sm" variant="ghost" onClick={() => setDesignOpen(false)}>ปิด</Button>
          </div>
        </div>
      ) : null}

      {images.length > 0 ? (
        <div className="flex flex-wrap gap-2 px-1 pt-1">
          {images.map((src, i) => (
            <div key={i} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt={`รูปที่แนบ ${i + 1}`} className="h-10 w-14 rounded-lg border border-input object-cover" />
              <button
                type="button"
                className="absolute -right-1 -top-1 rounded-full bg-white p-0.5 text-gray-500 shadow"
                aria-label={`เอารูปที่ ${i + 1} ออก`}
                disabled={busy}
                onClick={() => setImages((cur) => cur.filter((_, j) => j !== i))}
              >
                <X className="h-3 w-3" aria-hidden />
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {/* The canvas column is narrow (about 500 px on a laptop), so the text box takes its own
          row and the buttons wrap below it. One row for everything pushed "ส่ง" off-screen. */}
      <div className="grid min-w-0 gap-1">
        {selectedNodeId ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2 px-1">
            {wholePage ? (
              <Chip tone="muted" onClick={() => setWholePage(false)}>ทั้งหน้า (กดเพื่อเลือกเฉพาะส่วนที่เลือก)</Chip>
            ) : (
              <Chip tone="info" onClick={() => setWholePage(true)}>เฉพาะส่วนที่เลือก (กดเพื่อเปลี่ยนเป็นทั้งหน้า)</Chip>
            )}
          </div>
        ) : null}
        <Textarea
          rows={2}
          maxLength={MAX_TEXT}
          value={text}
          disabled={inputsOff}
          placeholder="พิมพ์บอก AI ว่าอยากแก้อะไร เช่น เปลี่ยนหัวข้อให้สั้นลง"
          aria-label="สั่ง AI แก้หน้านี้"
          className="min-h-[56px] w-full min-w-0 resize-none"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          className="hidden"
          onChange={(e) => {
            void addFiles(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
        <Button size="sm" variant="outline" disabled={inputsOff || !canAddImage(images.length)} onClick={() => fileRef.current?.click()}>
          <ImagePlus className="mr-1 h-4 w-4" aria-hidden />
          แนบรูปหน้าจอ
        </Button>
        <Button size="sm" variant="outline" disabled={locked || busy || hasPreview} onClick={() => setDesignOpen((v) => !v)}>
          <Sparkles className="mr-1 h-4 w-4" aria-hidden />
          ออกแบบใหม่
        </Button>
        <Button size="sm" className="ml-auto" disabled={inputsOff || !queueIdle || !text.trim()} onClick={() => void sendEdit()}>
          <Send className="mr-1 h-4 w-4" aria-hidden />
          ส่ง
        </Button>
      </div>
      <AiCostNotice className="px-1" />
    </div>
  );
}
