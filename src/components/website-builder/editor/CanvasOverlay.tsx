"use client";

/**
 * Layer over the canvas iframe, in the parent document. It measures the page straight from the same-origin iframe
 * (every node carries data-wb-id), draws the selection outline with a small toolbar, and during a drag puts a
 * transparent shield over the iframe so the parent gets the pointer, with an insertion line at the drop position.
 * Outside a drag it never covers the page (pointer-events: none), so double-click text editing keeps working.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { ArrowDown, ArrowUp, CornerLeftUp, Copy, GripVertical, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { WbDocument, WbNode } from "@/lib/website-builder/tree/types";
import { dropConstraints, dropOps, pickDropTarget, type DropConstraints, type DropRect, type DropTarget } from "./drag-logic";
import { armDrag, registerZone, useDrag, type DragSource } from "./drag-store";
import { duplicateOps, layerLabel, moveSiblingOps } from "./editor-logic";
import type { EmitOps } from "./editor-types";

export interface CanvasOverlayProps {
  iframeRef: RefObject<HTMLIFrameElement>;
  doc: WbDocument;
  scale: number;
  /** Changes whenever the page inside the frame was rebuilt or the device changed. */
  measureTick: number;
  ready: boolean;
  selectedId: string | null;
  disabled: boolean;
  onOps: EmitOps;
  onSelect: (id: string) => void;
}

const EDGE = 48;
const TOOLBAR_W = 216;
const TOOLBAR_H = 32;

const iconBtn = "h-7 w-7 rounded-lg text-brand-navy hover:bg-brand-mist disabled:opacity-40";

function constraintsFor(doc: WbDocument, src: DragSource): DropConstraints {
  return src.kind === "move" ? dropConstraints(doc, src.id, null) : dropConstraints(doc, null, src.newType, src.newHeight);
}

export default function CanvasOverlay(props: CanvasOverlayProps) {
  const { iframeRef, doc, scale, measureTick, ready, selectedId, disabled, onOps, onSelect } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const [rects, setRects] = useState<DropRect[]>([]);
  const [box, setBox] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [target, setTarget] = useState<DropTarget | null>(null);
  const drag = useDrag();

  const live = useRef({ doc, scale, onOps, rects, drag });
  live.current = { doc, scale, onOps, rects, drag };
  const targetRef = useRef<DropTarget | null>(null);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);

  const measure = useCallback(() => {
    const frame = iframeRef.current;
    const root = rootRef.current;
    if (root) setBox({ w: root.clientWidth, h: root.clientHeight });
    let idoc: Document | null = null;
    try {
      idoc = frame ? frame.contentDocument : null;
    } catch {
      idoc = null;
    }
    if (!idoc) {
      setRects([]);
      return;
    }
    const s = live.current.scale;
    const nodes = live.current.doc.nodes;
    const out: DropRect[] = [];
    const els = idoc.querySelectorAll("[data-wb-id]");
    for (let i = 0; i < els.length; i++) {
      const el = els[i] as HTMLElement;
      const id = el.getAttribute("data-wb-id");
      if (!id || !Object.prototype.hasOwnProperty.call(nodes, id)) continue;
      const r = el.getBoundingClientRect();
      out.push({ id, parentId: (nodes[id] as WbNode).parentId, x: r.left * s, y: r.top * s, width: r.width * s, height: r.height * s });
    }
    setRects(out);
  }, [iframeRef]);

  // Throttled re-measure for scroll and resize.
  const frameReq = useRef<number | null>(null);
  const schedule = useCallback(() => {
    if (frameReq.current !== null) return;
    frameReq.current = window.requestAnimationFrame(() => {
      frameReq.current = null;
      measure();
      if (pointerRef.current && live.current.drag) recompute();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measure]);

  // After every replace, document change, scale or device change.
  useEffect(() => {
    if (ready) measure();
  }, [ready, doc, scale, measureTick, measure]);

  // The iframe scrolls or resizes by itself; so does the box around it.
  useEffect(() => {
    if (!ready) return;
    const frame = iframeRef.current;
    let win: Window | null = null;
    try {
      win = frame ? frame.contentWindow : null;
    } catch {
      win = null;
    }
    if (win) {
      win.addEventListener("scroll", schedule, { passive: true });
      win.addEventListener("resize", schedule);
    }
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && rootRef.current) {
      ro = new ResizeObserver(schedule);
      ro.observe(rootRef.current);
    }
    return () => {
      if (win) {
        win.removeEventListener("scroll", schedule);
        win.removeEventListener("resize", schedule);
      }
      if (ro) ro.disconnect();
    };
  }, [ready, measureTick, iframeRef, schedule]);

  useEffect(() => () => {
    if (frameReq.current !== null) window.cancelAnimationFrame(frameReq.current);
  }, []);

  const localPoint = useCallback((cx: number, cy: number) => {
    const root = rootRef.current;
    if (!root) return null;
    const b = root.getBoundingClientRect();
    if (cx < b.left || cx > b.right || cy < b.top || cy > b.bottom) return null;
    return { x: cx - b.left, y: cy - b.top };
  }, []);

  const constraintsRef = useRef<DropConstraints | null>(null);

  function recompute(): void {
    const p = pointerRef.current;
    const src = live.current.drag;
    if (!p || !src) return;
    if (!constraintsRef.current) constraintsRef.current = constraintsFor(live.current.doc, src);
    const t = pickDropTarget(live.current.rects, p, constraintsRef.current);
    targetRef.current = t;
    setTarget(t);
  }

  // The drag zone: where the pointer is over the canvas, the overlay shows the line and takes the drop.
  useEffect(() => {
    const clear = () => {
      pointerRef.current = null;
      targetRef.current = null;
      constraintsRef.current = null;
      setTarget(null);
    };
    return registerZone({
      move: (x, y, src) => {
        live.current.drag = src;
        const p = localPoint(x, y);
        if (!p) {
          pointerRef.current = null;
          targetRef.current = null;
          setTarget(null);
          return;
        }
        pointerRef.current = p;
        recompute();
      },
      drop: (x, y, src) => {
        const p = localPoint(x, y);
        const t = targetRef.current;
        if (!p || !t) return false;
        const source = src.kind === "move" ? ({ kind: "move", id: src.id } as const) : ({ kind: "new", build: src.build } as const);
        const ops = dropOps(live.current.doc, source, t);
        if (ops.length > 0) live.current.onOps(ops, src.kind === "move" ? "ย้ายส่วนของหน้า" : `เพิ่ม${src.label}`);
        return true;
      },
      end: clear,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localPoint]);

  // Fresh measure and constraints whenever a drag starts.
  useEffect(() => {
    constraintsRef.current = null;
    if (drag) measure();
  }, [drag, measure]);

  // Auto-scroll of the iframe near the top and bottom edge.
  useEffect(() => {
    if (!drag) return;
    let raf = 0;
    const step = () => {
      const p = pointerRef.current;
      const root = rootRef.current;
      const frame = iframeRef.current;
      if (p && root && frame && frame.contentWindow) {
        const h = root.clientHeight;
        let dy = 0;
        if (p.y < EDGE) dy = -Math.ceil(((EDGE - p.y) / EDGE) * 18);
        else if (p.y > h - EDGE) dy = Math.ceil(((p.y - (h - EDGE)) / EDGE) * 18);
        if (dy !== 0) {
          try {
            frame.contentWindow.scrollBy(0, dy);
          } catch {
            // frame not reachable
          }
        }
      }
      raf = window.requestAnimationFrame(step);
    };
    raf = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(raf);
  }, [drag, iframeRef]);

  const selected = selectedId && Object.prototype.hasOwnProperty.call(doc.nodes, selectedId) ? (doc.nodes[selectedId] as WbNode) : null;
  const selRect = useMemo(() => (selected ? rects.find((r) => r.id === selected.id) ?? null : null), [rects, selected]);

  const toolbar = (() => {
    if (!selected || !selRect || drag) return null;
    if (selRect.y + selRect.height < 0 || selRect.y > box.h || selRect.x + selRect.width < 0 || selRect.x > box.w) return null;
    const above = selRect.y - TOOLBAR_H - 4 >= 0;
    const top = above ? selRect.y - TOOLBAR_H - 4 : Math.min(selRect.y + selRect.height + 4, Math.max(0, box.h - TOOLBAR_H));
    const left = Math.max(0, Math.min(selRect.x, box.w - TOOLBAR_W));
    const siblings = selected.parentId === null ? doc.roots : (doc.nodes[selected.parentId]?.children ?? []);
    const idx = siblings.indexOf(selected.id);
    const canUp = !disabled && idx > 0;
    const canDown = !disabled && idx >= 0 && idx < siblings.length - 1;
    const canDup = !disabled && duplicateOps(doc, selected.id).length > 0;
    const parentId = selected.parentId;
    return (
      <div
        role="toolbar"
        aria-label={`เครื่องมือของ ${layerLabel(selected)}`}
        className="pointer-events-auto absolute z-10 flex items-center gap-0.5 rounded-xl border border-input bg-white/90 p-0.5 shadow-sm"
        style={{ top, left, height: TOOLBAR_H }}
      >
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn(iconBtn, "cursor-grab touch-none select-none active:cursor-grabbing")}
          aria-label="ลากเพื่อย้าย"
          title="ลากเพื่อย้าย"
          disabled={disabled}
          onPointerDown={(e) => armDrag(e, { kind: "move", id: selected.id, label: layerLabel(selected) })}
        >
          <GripVertical className="h-4 w-4" />
        </Button>
        <Button type="button" variant="ghost" size="icon" className={iconBtn} aria-label="เลื่อนขึ้น" title="เลื่อนขึ้น" disabled={!canUp}
          onClick={() => onOps(moveSiblingOps(doc, selected.id, -1), "ย้ายลำดับ")}>
          <ArrowUp className="h-4 w-4" />
        </Button>
        <Button type="button" variant="ghost" size="icon" className={iconBtn} aria-label="เลื่อนลง" title="เลื่อนลง" disabled={!canDown}
          onClick={() => onOps(moveSiblingOps(doc, selected.id, 1), "ย้ายลำดับ")}>
          <ArrowDown className="h-4 w-4" />
        </Button>
        <Button type="button" variant="ghost" size="icon" className={iconBtn} aria-label="ทำสำเนา" title="ทำสำเนา" disabled={!canDup}
          onClick={() => onOps(duplicateOps(doc, selected.id), "ทำสำเนาส่วนของหน้า")}>
          <Copy className="h-4 w-4" />
        </Button>
        <Button type="button" variant="ghost" size="icon" className={iconBtn} aria-label="เลือกส่วนที่ครอบอยู่" title="เลือกส่วนที่ครอบอยู่" disabled={parentId === null}
          onClick={() => { if (parentId !== null) onSelect(parentId); }}>
          <CornerLeftUp className="h-4 w-4" />
        </Button>
        <Button type="button" variant="ghost" size="icon" className={cn(iconBtn, "text-red-600")} aria-label="ลบ" title="ลบ" disabled={disabled}
          onClick={() => onOps([{ op: "remove", id: selected.id, expectHash: selected.h }], "ลบส่วนของหน้า")}>
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
    );
  })();

  return (
    <div ref={rootRef} className="pointer-events-none absolute inset-0 overflow-hidden">
      {selRect && !drag ? (
        <div
          aria-hidden="true"
          className="absolute rounded-sm border-2 border-brand-blue"
          style={{ left: selRect.x, top: selRect.y, width: selRect.width, height: selRect.height }}
        />
      ) : null}
      {toolbar}
      {drag ? (
        <div className="pointer-events-auto absolute inset-0 z-20 cursor-grabbing touch-none select-none" aria-hidden="true" />
      ) : null}
      {drag && target ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-30 rounded-full bg-brand-blue"
          style={{ left: target.line.x, top: target.line.y, width: Math.max(2, target.line.width), height: Math.max(2, target.line.height) }}
        />
      ) : null}
    </div>
  );
}
