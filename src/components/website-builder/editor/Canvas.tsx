"use client";

/**
 * The canvas: a same-origin iframe that always has the width of the chosen device and is scaled down (never up)
 * to the room that is available. The page markup is rendered here in the browser (renderDocumentDetail) and
 * pushed into the iframe with the bridge's `replace` message after every change. Protocol: render/bridge.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { renderDocumentDetail, type RenderContext } from "@/lib/website-builder/render/document";
import { buildHeadLinks } from "@/lib/website-builder/render";
import type { WbDocument } from "@/lib/website-builder/tree/types";
import { canvasUrl } from "./editor-api";
import CanvasOverlay from "./CanvasOverlay";
import { DEVICE_WIDTH, type Device, type EditorRenderContext, type EmitOps } from "./editor-types";

export interface CanvasProps {
  pageId: string;
  pageTitle: string;
  doc: WbDocument;
  ctx: EditorRenderContext;
  device: Device;
  selectedId: string | null;
  /** Bumped by the layers panel when a layer is clicked, so the canvas scrolls to that node. */
  scrollRequest: { id: string; n: number } | null;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  onTextEdit: (id: string, field: string, value: string) => void;
  /** Keys pressed while the focus is inside the iframe. */
  onKeyDown: (e: KeyboardEvent) => void;
  /** Ops from the overlay (drag, duplicate, move, delete). */
  onOps: EmitOps;
  /** Editor is locked: the overlay stays, but every action is off. */
  disabled: boolean;
  /** View only: no overlay, and clicks, hover and text edits from the page are ignored. */
  readOnly?: boolean;
}

function buildRenderContext(ctx: EditorRenderContext): RenderContext {
  const assets: Record<string, EditorRenderContext["assets"][number]> = {};
  for (const a of ctx.assets) assets[a.id] = a;
  const pages: Record<string, true> = {};
  for (const p of ctx.pages) pages[p.id] = true;
  return {
    ds: ctx.ds,
    mode: "edit",
    assetUrl(id) {
      const a = assets[id];
      if (!a) return undefined;
      return {
        url: a.url,
        ...(a.alt ? { alt: a.alt } : {}),
        ...(a.width ? { width: a.width } : {}),
        ...(a.height ? { height: a.height } : {}),
      };
    },
    linkUrl(pageId) {
      return pages[pageId] ? "#" : undefined;
    },
  };
}

export default function Canvas(props: CanvasProps) {
  const { pageId, pageTitle, doc, ctx, device, selectedId, scrollRequest, onOps, disabled, readOnly } = props;
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [measureTick, setMeasureTick] = useState(0);
  const [room, setRoom] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  const cb = useRef(props);
  cb.current = props;
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;

  // Room available for the scaled page.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => setRoom({ w: el.clientWidth, h: el.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const post = useCallback((msg: Record<string, unknown>) => {
    const w = iframeRef.current ? iframeRef.current.contentWindow : null;
    if (!w) return;
    w.postMessage({ source: "wb-editor", ...msg }, window.location.origin);
  }, []);

  const forwardKey = useCallback((e: KeyboardEvent) => cb.current.onKeyDown(e), []);

  const attachKeys = useCallback(() => {
    try {
      const w = iframeRef.current ? iframeRef.current.contentWindow : null;
      if (!w) return;
      w.removeEventListener("keydown", forwardKey);
      w.addEventListener("keydown", forwardKey);
    } catch {
      // the frame is not reachable: shortcuts then work outside the canvas only
    }
  }, [forwardKey]);

  // Messages from the bridge.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const frame = iframeRef.current ? iframeRef.current.contentWindow : null;
      if (!frame || e.source !== frame || e.origin !== window.location.origin) return;
      const d = e.data as { source?: unknown; type?: unknown; id?: unknown; field?: unknown; value?: unknown } | null;
      if (!d || d.source !== "wb-canvas") return;
      if (d.type === "ready") {
        attachKeys();
        setReady(true);
      } else if (d.type === "rects") {
        setMeasureTick((n) => n + 1);
      } else if (cb.current.readOnly) {
        // view only: the page can be scrolled, nothing else reaches the editor
      } else if (d.type === "select" && typeof d.id === "string") {
        cb.current.onSelect(d.id);
      } else if (d.type === "hover") {
        cb.current.onHover(typeof d.id === "string" ? d.id : null);
      } else if (d.type === "text-edit" && typeof d.id === "string" && typeof d.field === "string" && typeof d.value === "string") {
        cb.current.onTextEdit(d.id, d.field, d.value);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [attachKeys]);

  // Markup, CSS and font links, rendered here from the optimistic document.
  const rendered = useMemo(() => {
    try {
      const detail = renderDocumentDetail(doc, buildRenderContext(ctx));
      return { ok: true as const, html: detail.html, css: detail.css, links: buildHeadLinks(detail) };
    } catch (e) {
      return { ok: false as const, message: e instanceof Error ? e.message : "แสดงตัวอย่างไม่สำเร็จ" };
    }
  }, [doc, ctx]);

  useEffect(() => {
    if (!ready || !rendered.ok) return;
    post({ type: "replace", html: rendered.html, css: rendered.css, links: rendered.links });
    post({ type: "highlight", id: selectedRef.current });
  }, [ready, rendered, post]);

  // Selection changed (canvas click, layers, deleted node).
  useEffect(() => {
    if (ready) post({ type: "highlight", id: selectedId });
  }, [ready, selectedId, post]);

  useEffect(() => {
    if (ready && scrollRequest) post({ type: "scroll-to", id: scrollRequest.id });
  }, [ready, scrollRequest, post]);

  const width = DEVICE_WIDTH[device];
  const scale = room.w > 0 ? Math.min(1, room.w / width) : 1;
  const frameHeight = room.h > 0 ? Math.floor(room.h / scale) : 600;

  return (
    <div ref={boxRef} className="relative h-full w-full overflow-hidden rounded-2xl border border-input bg-muted">
      <div className="relative mx-auto h-full overflow-hidden" style={{ width: Math.floor(width * scale) }}>
        <iframe
          ref={iframeRef}
          src={canvasUrl(pageId, "edit")}
          title={`ตัวอย่างหน้า ${pageTitle}`}
          sandbox="allow-scripts allow-same-origin"
          onLoad={() => {
            attachKeys();
            setReady(true);
          }}
          className="block border-0 bg-white"
          style={{ width, height: frameHeight, transform: `scale(${scale})`, transformOrigin: "top left" }}
        />
        {ready && !readOnly ? (
          <CanvasOverlay
            iframeRef={iframeRef}
            doc={doc}
            scale={scale}
            measureTick={measureTick}
            ready={ready}
            selectedId={selectedId}
            disabled={disabled}
            onOps={onOps}
            onSelect={props.onSelect}
          />
        ) : null}
      </div>
      {!ready ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-gray-500">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />กำลังโหลดตัวอย่าง…
        </div>
      ) : null}
      {!rendered.ok ? (
        <div className="absolute inset-x-3 top-3 rounded-xl border border-input bg-card p-3 text-sm text-red-600">แสดงตัวอย่างไม่สำเร็จ: {rendered.message}</div>
      ) : null}
    </div>
  );
}
