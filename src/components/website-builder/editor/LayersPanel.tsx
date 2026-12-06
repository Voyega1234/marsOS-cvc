"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowDown, ArrowUp, Box, ChevronDown, ChevronRight, Heading, Image as ImageIcon, MousePointerClick, Shapes, Trash2,
  Type, MoveVertical, Video,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { WbDocument, WbNode } from "@/lib/website-builder/tree/types";
import { dropConstraints, dropOps, pickLayerDropTarget, type DropConstraints, type DropRect, type DropTarget } from "./drag-logic";
import { armDrag, registerZone, useDrag } from "./drag-store";
import { layerLabel } from "./editor-logic";
import type { EmitOps } from "./editor-types";

const TYPE_ICON: Record<string, LucideIcon> = {
  container: Box,
  heading: Heading,
  text: Type,
  image: ImageIcon,
  video: Video,
  button: MousePointerClick,
  "icon-box": Shapes,
  spacer: MoveVertical,
};

export interface LayersPanelProps {
  doc: WbDocument;
  selectedId: string | null;
  disabled: boolean;
  onSelect: (id: string) => void;
  onOps: EmitOps;
}

export default function LayersPanel({ doc, selectedId, disabled, onSelect, onOps }: LayersPanelProps) {
  const [collapsed, setCollapsed] = useState<Record<string, true>>({});
  const boxRef = useRef<HTMLDivElement>(null);
  const pendingScroll = useRef<string | null>(null);
  const docRef = useRef(doc);
  docRef.current = doc;
  const onOpsRef = useRef(onOps);
  onOpsRef.current = onOps;
  const [dropMark, setDropMark] = useState<{ x: number; y: number; width: number } | null>(null);
  const targetRef = useRef<DropTarget | null>(null);
  const drag = useDrag();

  // Drag zone: rows can be dropped before, after or inside another row (reorder and re-parent).
  useEffect(() => {
    const rowsAt = (): { rows: DropRect[]; origin: { left: number; top: number } } | null => {
      const box = boxRef.current;
      if (!box) return null;
      const b = box.getBoundingClientRect();
      const rows: DropRect[] = [];
      box.querySelectorAll("[data-layer-id]").forEach((el) => {
        const id = el.getAttribute("data-layer-id");
        const n = id ? docRef.current.nodes[id] : undefined;
        if (!id || !n) return;
        const r = el.getBoundingClientRect();
        rows.push({ id, parentId: n.parentId, x: r.left, y: r.top, width: r.width, height: r.height });
      });
      return { rows, origin: { left: b.left, top: b.top } };
    };
    const compute = (x: number, y: number, src: { kind: string; id?: string }): DropTarget | null => {
      if (src.kind !== "move" || !src.id) return null;
      const m = rowsAt();
      if (!m) return null;
      const c: DropConstraints = dropConstraints(docRef.current, src.id, null);
      return pickLayerDropTarget(m.rows, { x, y }, c, docRef.current);
    };
    return registerZone({
      move: (x, y, src) => {
        const t = compute(x, y, src);
        targetRef.current = t;
        const m = rowsAt();
        setDropMark(t && m ? { x: t.line.x - m.origin.left, y: t.line.y - m.origin.top, width: t.line.width } : null);
      },
      drop: (x, y, src) => {
        const t = compute(x, y, src);
        if (!t || src.kind !== "move") return false;
        const ops = dropOps(docRef.current, { kind: "move", id: src.id }, t);
        if (ops.length > 0) onOpsRef.current(ops, "ย้ายลำดับ");
        return true;
      },
      end: () => {
        targetRef.current = null;
        setDropMark(null);
      },
    });
  }, []);

  // A selected node is always visible: open its ancestors.
  useEffect(() => {
    if (!selectedId) return;
    pendingScroll.current = selectedId;
    const ancestors: string[] = [];
    const nodes = docRef.current.nodes;
    let cur = nodes[selectedId];
    while (cur && cur.parentId) {
      ancestors.push(cur.parentId);
      cur = nodes[cur.parentId];
    }
    setCollapsed((prev) => {
      if (!ancestors.some((a) => prev[a])) return prev;
      const next = { ...prev };
      for (const a of ancestors) delete next[a];
      return next;
    });
  }, [selectedId]);

  useEffect(() => {
    if (!selectedId || pendingScroll.current !== selectedId || !boxRef.current) return;
    const row = boxRef.current.querySelector(`[data-layer-id="${selectedId}"]`);
    if (!row) return;
    pendingScroll.current = null;
    if (typeof (row as HTMLElement).scrollIntoView === "function") (row as HTMLElement).scrollIntoView({ block: "nearest" });
  }, [selectedId, collapsed, doc]);

  const toggle = (id: string) =>
    setCollapsed((prev) => {
      const next = { ...prev };
      if (next[id]) delete next[id];
      else next[id] = true;
      return next;
    });

  const move = (node: WbNode, dir: -1 | 1) => {
    const siblings = node.parentId === null ? doc.roots : (doc.nodes[node.parentId]?.children ?? []);
    const idx = siblings.indexOf(node.id);
    const to = idx + dir;
    if (idx < 0 || to < 0 || to >= siblings.length) return;
    onOps([{ op: "move", id: node.id, parentId: node.parentId, index: to, expectHash: node.h }], "ย้ายลำดับ");
  };

  const renderRow = (id: string, depth: number): JSX.Element | null => {
    const node = doc.nodes[id];
    if (!node) return null;
    const siblings = node.parentId === null ? doc.roots : (doc.nodes[node.parentId]?.children ?? []);
    const idx = siblings.indexOf(id);
    const isOpen = !collapsed[id];
    const hasKids = node.children.length > 0;
    const selected = id === selectedId;
    const Icon = TYPE_ICON[node.type] ?? Box;
    return (
      <div key={id}>
        <div
          role="treeitem"
          aria-selected={selected}
          tabIndex={0}
          data-layer-id={id}
          onClick={() => onSelect(id)}
          onPointerDown={(e) => {
            if (disabled || (e.target as HTMLElement).closest("button")) return;
            armDrag(e, { kind: "move", id, label: layerLabel(node) });
          }}
          onKeyDown={(e) => {
            if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
              e.preventDefault();
              onSelect(id);
            }
          }}
          className={cn(
            "group flex cursor-pointer select-none items-center gap-1 rounded-lg py-1 pr-1 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring",
            selected ? "bg-brand-mist font-medium text-brand-navy" : "text-gray-700 hover:bg-muted",
          )}
          style={{ paddingLeft: 4 + depth * 14 }}
        >
          {hasKids ? (
            <button
              type="button"
              aria-label={isOpen ? "ซ่อนส่วนย่อย" : "แสดงส่วนย่อย"}
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-gray-500 hover:bg-white/60"
              onClick={(e) => {
                e.stopPropagation();
                toggle(id);
              }}
            >
              {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </button>
          ) : (
            <span className="h-5 w-5 shrink-0" />
          )}
          <Icon className="h-3.5 w-3.5 shrink-0 text-gray-500" />
          <span className="min-w-0 flex-1 truncate">{layerLabel(node)}</span>
          <span className={cn("flex shrink-0 items-center", selected ? "" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100")}>
            <button
              type="button"
              aria-label="เลื่อนขึ้น"
              title="เลื่อนขึ้น"
              disabled={disabled || idx <= 0}
              className="flex h-6 w-6 items-center justify-center rounded text-gray-500 hover:bg-white/60 disabled:opacity-30"
              onClick={(e) => {
                e.stopPropagation();
                move(node, -1);
              }}
            >
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="เลื่อนลง"
              title="เลื่อนลง"
              disabled={disabled || idx < 0 || idx >= siblings.length - 1}
              className="flex h-6 w-6 items-center justify-center rounded text-gray-500 hover:bg-white/60 disabled:opacity-30"
              onClick={(e) => {
                e.stopPropagation();
                move(node, 1);
              }}
            >
              <ArrowDown className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="ลบ"
              title="ลบ"
              disabled={disabled}
              className="flex h-6 w-6 items-center justify-center rounded text-red-600 hover:bg-white/60 disabled:opacity-30"
              onClick={(e) => {
                e.stopPropagation();
                onOps([{ op: "remove", id: node.id, expectHash: node.h }], "ลบส่วนของหน้า");
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </span>
        </div>
        {hasKids && isOpen ? <div role="group">{node.children.map((c) => renderRow(c, depth + 1))}</div> : null}
      </div>
    );
  };

  return (
    <div ref={boxRef} role="tree" aria-label="เลเยอร์ของหน้า" className="relative grid gap-0.5 p-2">
      {doc.roots.length === 0 ? <p className="p-3 text-sm text-gray-500">หน้านี้ยังว่าง เพิ่มส่วนจากแท็บเพิ่ม</p> : null}
      {doc.roots.map((r) => renderRow(r, 0))}
      {drag && dropMark ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-10 h-0.5 rounded-full bg-brand-blue"
          style={{ left: dropMark.x, top: dropMark.y, width: dropMark.width }}
        />
      ) : null}
    </div>
  );
}
