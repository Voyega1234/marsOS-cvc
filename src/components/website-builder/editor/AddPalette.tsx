"use client";

import type { ComponentType } from "react";
import { Box, Columns, Heading, ImageIcon, LayoutGrid, Megaphone, MousePointerClick, MoveVertical, PanelTop, Type, Video } from "lucide-react";
import { cn } from "@/lib/utils";
import { NODE_TYPE_LABEL } from "./inspector-labels";
import type { AddPaletteProps } from "./editor-types";
import { armDrag } from "./drag-store";
import { blockOps, firstImageAsset, insertOps, insertPosition, type BlockKind } from "./inspector-logic";

const WIDGETS: Array<{ type: string; icon: ComponentType<{ className?: string }> }> = [
  { type: "container", icon: Box },
  { type: "heading", icon: Heading },
  { type: "text", icon: Type },
  { type: "image", icon: ImageIcon },
  { type: "video", icon: Video },
  { type: "button", icon: MousePointerClick },
  { type: "icon-box", icon: LayoutGrid },
  { type: "spacer", icon: MoveVertical },
];

const BLOCKS: Array<{ kind: BlockKind; label: string; icon: ComponentType<{ className?: string }> }> = [
  { kind: "hero", label: "ส่วนหัวเรื่อง (Hero)", icon: PanelTop },
  { kind: "columns3", label: "แถว 3 คอลัมน์", icon: Columns },
  { kind: "cta", label: "ส่วนเชิญชวน (CTA)", icon: Megaphone },
];

const tileCls =
  "flex flex-col items-center justify-center gap-1.5 rounded-xl border border-input bg-white/90 px-2 py-3 text-[13px] text-brand-navy transition touch-none select-none hover:ring-2 hover:ring-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:ring-0";

export default function AddPalette({ doc, selectedId, ctx, disabled, onOps }: AddPaletteProps) {
  const off = disabled || ctx.locked;
  const hasImage = firstImageAsset(ctx.assets) !== undefined;
  const pos = () => insertPosition(doc, selectedId);
  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <p className="text-[13px] font-medium text-brand-navy">เพิ่มองค์ประกอบ</p>
        <div className="grid grid-cols-2 gap-2">
          {WIDGETS.map(({ type, icon: Icon }) => {
            const label = NODE_TYPE_LABEL[type] ?? type;
            const needsImage = type === "image" && !hasImage;
            return (
              <button
                key={type}
                type="button"
                className={cn(tileCls)}
                disabled={off || needsImage}
                title={needsImage ? "อัปโหลดรูปก่อน" : `เพิ่ม${label}`}
                onClick={() => onOps(insertOps(type, pos(), ctx), `เพิ่ม${label}`)}
                onPointerDown={(e) => armDrag(e, { kind: "new", label, newType: type, newHeight: 1, build: (at) => insertOps(type, at, ctx) })}
              >
                <Icon className="h-5 w-5" />
                <span>{label}</span>
                {needsImage ? <span className="text-[11px] text-gray-500">อัปโหลดรูปก่อน</span> : null}
              </button>
            );
          })}
        </div>
      </div>
      <div className="grid gap-2">
        <p className="text-[13px] font-medium text-brand-navy">บล็อกสำเร็จรูป</p>
        <div className="grid gap-2">
          {BLOCKS.map(({ kind, label, icon: Icon }) => (
            <button
              key={kind}
              type="button"
              className={cn(tileCls, "flex-row justify-start gap-2.5 px-3")}
              disabled={off}
              onClick={() => onOps(blockOps(kind, pos(), ctx), `เพิ่ม${label}`)}
              onPointerDown={(e) => armDrag(e, { kind: "new", label, newType: "container", newHeight: kind === "columns3" ? 3 : 2, build: (at) => blockOps(kind, at, ctx) })}
            >
              <Icon className="h-5 w-5 shrink-0" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>
      <p className="text-xs text-gray-500">
        ลากองค์ประกอบไปวางบนหน้าได้เลย หรือกดเพื่อเพิ่มในกล่องที่เลือก, ต่อท้ายองค์ประกอบที่เลือก หรือท้ายหน้าถ้ายังไม่ได้เลือกอะไร
      </p>
    </div>
  );
}
