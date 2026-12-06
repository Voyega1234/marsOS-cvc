"use client";

import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { Loader2, Lock, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { UnderlineTabs } from "@/components/ds";
import { errMsg } from "../shared";
import AiCommandBar from "../ai/AiCommandBar";
import AddPalette from "./AddPalette";
import Canvas from "./Canvas";
import Inspector from "./Inspector";
import LayersPanel from "./LayersPanel";
import Toolbar from "./Toolbar";
import VersionsPanel from "./VersionsPanel";
import { fetchRenderContext, saveVersion } from "./editor-api";
import { plainTextToHtml } from "./editor-logic";
import type { EditorRenderContext } from "./editor-types";
import type { WbDocument } from "@/lib/website-builder/tree/types";
import { useEditorState } from "./useEditorState";

type LeftTab = "layers" | "add";

// Lazy: the AI drawer is only downloaded the first time it is opened.
const PageAiPanel = dynamic(() => import("../ai/PageAiPanel"), { ssr: false });

export default function EditorClient({ projectId, pageId, projectName }: { projectId: string; pageId: string; projectName: string }) {
  const [ctx, setCtx] = useState<EditorRenderContext | null>(null);
  const [ctxError, setCtxError] = useState<string | null>(null);
  const [tab, setTab] = useState<LeftTab>("layers");
  const [scrollRequest, setScrollRequest] = useState<{ id: string; n: number } | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  // A design the AI proposes: shown on the canvas read-only until it is applied or dropped.
  const [previewDoc, setPreviewDoc] = useState<WbDocument | null>(null);

  const loadCtx = useCallback(async () => {
    try {
      setCtx(await fetchRenderContext(projectId));
      setCtxError(null);
    } catch (e) {
      setCtxError(errMsg(e, "โหลดข้อมูลดีไซน์ไม่สำเร็จ"));
    }
  }, [projectId]);

  useEffect(() => {
    void loadCtx();
  }, [loadCtx]);

  const locked = ctx ? ctx.locked : true;
  const previewing = previewDoc !== null;
  // Nothing may be edited while a proposed design is on the canvas (shortcuts and undo included).
  const disabled = locked || previewing;
  const ed = useEditorState({ pageId, projectId, locked: disabled });
  const { doc, selectedNode, emitOps, select, flush } = ed;

  const onLayerSelect = useCallback((id: string) => {
    select(id);
    setScrollRequest((r) => ({ id, n: r ? r.n + 1 : 1 }));
  }, [select]);

  const onTextEdit = (id: string, field: string, value: string) => {
    const node = doc ? doc.nodes[id] : undefined;
    if (!node) return;
    if (field === "text" && (node.type === "heading" || node.type === "button")) {
      if (node.content.text === value) return;
      emitOps([{ op: "set", id, path: "content.text", value, expectHash: node.h }], "แก้ข้อความบนหน้า");
    } else if (field === "html" && node.type === "text") {
      const html = plainTextToHtml(value);
      if (node.content.html === html) return;
      emitOps([{ op: "set", id, path: "content.html", value: html, expectHash: node.h }], "แก้ข้อความบนหน้า");
    }
  };

  const onSaveVersion = async (label: string) => {
    const saved = await flush();
    if (!saved) {
      toast.error("บันทึกการแก้ไขล่าสุดไม่สำเร็จ จึงยังบันทึกเวอร์ชันไม่ได้");
      throw new Error("not saved");
    }
    try {
      await saveVersion(pageId, label);
      toast.success("บันทึกเวอร์ชันแล้ว");
    } catch (e) {
      toast.error(errMsg(e, "บันทึกเวอร์ชันไม่สำเร็จ"));
      throw e;
    }
  };

  const shell = "flex h-[calc(100svh-8rem)] min-h-[520px] flex-col overflow-hidden rounded-3xl border border-white/80 bg-white/70 shadow-sm backdrop-blur-xl";

  if (ed.loading || (!ctx && !ctxError)) {
    return (
      <div className={`${shell} items-center justify-center text-sm text-gray-500`}>
        <span className="inline-flex items-center"><Loader2 className="mr-2 h-4 w-4 animate-spin" />กำลังโหลดตัวแก้ไขหน้า…</span>
      </div>
    );
  }
  if (ed.loadError || ctxError || !doc || !ctx) {
    return (
      <div className={`${shell} items-center justify-center gap-3 p-6 text-center`}>
        <p className="text-sm text-red-600">{ed.loadError ?? ctxError ?? "โหลดหน้าไม่สำเร็จ"}</p>
        <Button type="button" variant="outline" onClick={() => window.location.reload()}>ลองใหม่</Button>
      </div>
    );
  }

  const title = ed.page ? ed.page.title : projectName;

  return (
    <div className={`${shell} relative`}>
      <Toolbar
        projectId={projectId}
        pageId={pageId}
        title={title}
        device={ed.device}
        onDevice={ed.setDevice}
        canUndo={ed.canUndo}
        canRedo={ed.canRedo}
        onUndo={ed.undo}
        onRedo={ed.redo}
        saving={ed.saving}
        error={ed.error}
        dirtyCount={ed.dirtyCount}
        onRetry={ed.retry}
        onSaveVersion={onSaveVersion}
        disabled={disabled}
        versionsOpen={versionsOpen}
        onToggleVersions={() => { setVersionsOpen((v) => !v); setAiOpen(false); }}
      />
      <div className="flex justify-end border-b border-input px-3 py-1">
        <Button type="button" variant={aiOpen ? "secondary" : "outline"} size="sm" aria-pressed={aiOpen} onClick={() => { setAiOpen((v) => !v); setVersionsOpen(false); }}>
          <Sparkles className="mr-1.5 h-4 w-4" />AI
        </Button>
      </div>
      {locked ? (
        <div role="alert" className="flex items-center gap-2 border-b border-input bg-amber-50 px-3 py-2 text-sm text-amber-800">
          <Lock className="h-4 w-4 shrink-0" />โปรเจกต์นี้ถูกล็อกหลังลูกค้าอนุมัติ แก้ไขไม่ได้
        </div>
      ) : null}
      <p className="border-b border-input px-3 py-2 text-xs text-gray-600 lg:hidden">
        ตัวแก้ไขต้องใช้หน้าจอกว้างอย่างน้อย 1024 px ตอนนี้ดูหน้าได้อย่างเดียว
      </p>

      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-[280px] shrink-0 flex-col border-r border-input lg:flex">
          <UnderlineTabs<LeftTab>
            className="px-2"
            value={tab}
            onChange={setTab}
            tabs={[{ id: "layers", label: "เลเยอร์" }, { id: "add", label: "เพิ่ม" }]}
          />
          <div className="min-h-0 flex-1 overflow-y-auto">
            {tab === "layers" ? (
              <LayersPanel doc={doc} selectedId={ed.selectedId} disabled={disabled} onSelect={onLayerSelect} onOps={emitOps} />
            ) : (
              <AddPalette doc={doc} selectedId={ed.selectedId} ctx={ctx} disabled={disabled} onOps={emitOps} />
            )}
          </div>
        </aside>

        <main className="flex min-w-0 flex-1 flex-col p-3">
          <div className="min-h-0 flex-1">
          <Canvas
            pageId={pageId}
            pageTitle={title}
            doc={previewDoc ?? doc}
            ctx={ctx}
            device={ed.device}
            selectedId={previewing ? null : ed.selectedId}
            scrollRequest={scrollRequest}
            onSelect={select}
            onHover={ed.setHoverId}
            onTextEdit={onTextEdit}
            onKeyDown={ed.onKeyDown}
            onOps={emitOps}
            disabled={disabled}
            readOnly={previewing}
          />
          </div>
          <p className="mt-1.5 text-center text-xs text-gray-500">
            {previewing ? "กำลังดูแบบที่ AI เสนอ ยังไม่ได้บันทึกลงหน้า" : "ลากเพื่อย้ายส่วนของหน้า ดับเบิลคลิกที่ข้อความเพื่อแก้ไข"}
          </p>
          <div className="mt-2 hidden max-h-[45%] shrink-0 overflow-y-auto lg:block">
            <AiCommandBar
              pageId={pageId}
              locked={locked}
              selectedNodeId={ed.selectedId}
              currentRevision={ed.serverRevision}
              queueIdle={ed.dirtyCount === 0 && !ed.saving}
              reload={ed.reload}
              restoreTo={ed.restoreTo}
              onPreview={setPreviewDoc}
            />
          </div>
        </main>

        <aside className="hidden w-[320px] shrink-0 overflow-y-auto border-l border-input lg:block">
          {selectedNode ? (
            <Inspector
              key={selectedNode.id}
              doc={doc}
              node={selectedNode}
              device={ed.device}
              ctx={ctx}
              disabled={disabled}
              onOps={emitOps}
              onAssetsChanged={() => void loadCtx()}
            />
          ) : (
            <p className="p-4 text-sm text-gray-500">เลือกส่วนของหน้าเพื่อแก้ไข</p>
          )}
        </aside>
      </div>
      {aiOpen ? (
        <aside className="absolute bottom-0 right-0 top-0 z-30 flex w-full max-w-[400px] flex-col border-l border-input bg-white shadow-xl dark:bg-slate-900">
          <PageAiPanel
            pageId={pageId}
            locked={locked}
            selectedNodeId={ed.selectedId}
            currentRevision={ed.serverRevision}
            queueIdle={ed.dirtyCount === 0 && !ed.saving}
            reload={ed.reload}
            onClose={() => setAiOpen(false)}
          />
        </aside>
      ) : null}
      {versionsOpen ? (
        <aside className="absolute bottom-0 right-0 top-0 z-30 flex w-full max-w-[400px] flex-col border-l border-input bg-white shadow-xl dark:bg-slate-900">
          <VersionsPanel pageId={pageId} locked={locked} restoreTo={ed.restoreTo} onClose={() => setVersionsOpen(false)} />
        </aside>
      ) : null}
    </div>
  );
}
