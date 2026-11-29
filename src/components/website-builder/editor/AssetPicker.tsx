"use client";

import { useRef, useState } from "react";
import { ImageIcon, Loader2, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { AssetRef, WbNode } from "@/lib/website-builder/tree/types";
import { api, errMsg } from "../shared";
import type { EditorAsset, EditorRenderContext, EmitOps } from "./editor-types";
import { compactInput } from "./fields/common";
import { writeAssetOps, type Section } from "./inspector-logic";

const MAX_BYTES = 4 * 1024 * 1024;

function altFor(asset: EditorAsset): string {
  return ((asset.alt && asset.alt.trim()) || asset.name.replace(/\.[A-Za-z0-9]{2,5}$/, "").replace(/[-_]+/g, " ").trim() || "รูปภาพ").slice(0, 200);
}

/** One asset slot of a node (`node.assets["<section>.<key>"]`): preview, alt text, choose / upload / remove. */
export default function AssetPicker({ node, section, fieldKey, altRequired, required, ctx, disabled, onOps, onAssetsChanged }: {
  node: WbNode;
  section: Section;
  fieldKey: string;
  altRequired: boolean;
  required: boolean;
  ctx: EditorRenderContext;
  disabled: boolean;
  onOps: EmitOps;
  onAssetsChanged: () => void;
}) {
  const path = `${section}.${fieldKey}`;
  const ref: AssetRef | undefined = Object.prototype.hasOwnProperty.call(node.assets, path) ? node.assets[path] : undefined;
  const asset = ref ? ctx.assets.filter((a) => a.id === ref.assetId)[0] : undefined;
  const images = ctx.assets.filter((a) => a.mimeType.indexOf("image/") === 0);
  const [open, setOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [altDraft, setAltDraft] = useState<string | null>(null);

  const choose = (a: EditorAsset) => {
    const next: AssetRef = altRequired ? { assetId: a.id, alt: altFor(a) } : { assetId: a.id };
    onOps(writeAssetOps(node, section, fieldKey, next), "เปลี่ยนรูป");
    setOpen(false);
  };

  const upload = async (file: File) => {
    if (file.size > MAX_BYTES) {
      toast.error("ไฟล์ใหญ่เกิน 4 MB");
      return;
    }
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", "IMAGE");
      await api("/api/website-builder/assets", { method: "POST", body: form });
      toast.success("อัปโหลดรูปแล้ว เลือกรูปจากรายการได้เลย");
      onAssetsChanged();
    } catch (e) {
      toast.error(errMsg(e, "อัปโหลดไม่สำเร็จ"));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const alt = ref && typeof ref.alt === "string" ? ref.alt : "";
  const missingAlt = altRequired && ref !== undefined && ref.decorative !== true && alt.trim() === "";
  const commitAlt = () => {
    if (!ref || altDraft === null) return;
    const t = altDraft.trim();
    setAltDraft(null);
    if (t === alt) return;
    const next: AssetRef = { assetId: ref.assetId };
    if (t !== "") next.alt = t;
    onOps(writeAssetOps(node, section, fieldKey, next), "แก้ข้อความแทนรูป");
  };

  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-2">
        <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-input bg-white/90">
          {asset ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={asset.url} alt={alt} className="h-full w-full object-cover" />
          ) : (
            <ImageIcon className="h-6 w-6 text-gray-400" />
          )}
        </div>
        <div className="grid min-w-0 flex-1 gap-1.5">
          <p className="truncate text-[13px]">{asset ? asset.name : ref ? "ไม่พบรูปในคลัง" : "ยังไม่ได้เลือกรูป"}</p>
          <div className="flex gap-1.5">
            <Button type="button" variant="outline" size="sm" className="h-8 rounded-lg" disabled={disabled} onClick={() => setOpen(true)}>
              เลือกรูป
            </Button>
            {ref && !required ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 rounded-lg"
                disabled={disabled}
                aria-label="เอารูปออก"
                onClick={() => onOps(writeAssetOps(node, section, fieldKey, null), "เอารูปออก")}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {altRequired && ref ? (
        <div className="grid gap-1.5">
          <label className="grid gap-0.5">
            <span className="text-[10px] text-gray-500">ข้อความแทนรูป (alt) *</span>
            <Input
              className={cn(compactInput, missingAlt && "border-red-500")}
              value={altDraft ?? alt}
              disabled={disabled || ref.decorative === true}
              onChange={(e) => setAltDraft(e.target.value)}
              onBlur={commitAlt}
              onKeyDown={(e) => { if (e.key === "Enter") commitAlt(); }}
            />
          </label>
          {missingAlt ? <p className="text-xs text-red-600">ต้องใส่ข้อความแทนรูป หรือเลือกว่าเป็นรูปตกแต่ง</p> : null}
          <label className="flex items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-input"
              checked={ref.decorative === true}
              disabled={disabled}
              onChange={(e) => {
                const next: AssetRef = e.target.checked ? { assetId: ref.assetId, decorative: true } : { assetId: ref.assetId, alt: asset ? altFor(asset) : "รูปภาพ" };
                onOps(writeAssetOps(node, section, fieldKey, next), "แก้ข้อความแทนรูป");
              }}
            />
            เป็นรูปตกแต่ง (ไม่ต้องมี alt)
          </label>
        </div>
      ) : null}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>เลือกรูป</DialogTitle>
            <DialogDescription>เลือกจากคลังรูปของเว็บไซต์ หรืออัปโหลดรูปใหม่ (ไม่เกิน 4 MB)</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void upload(f);
              }}
            />
            <Button type="button" variant="outline" size="sm" disabled={disabled || uploading} onClick={() => fileRef.current?.click()}>
              {uploading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Upload className="mr-1.5 h-4 w-4" />}
              อัปโหลดรูป
            </Button>
          </div>
          {images.length === 0 ? (
            <p className="py-6 text-center text-sm text-gray-500">ยังไม่มีรูป อัปโหลดรูปก่อน</p>
          ) : (
            <div className="grid max-h-[50vh] grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
              {images.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => choose(a)}
                  className={cn(
                    "grid gap-1 rounded-xl border border-input p-1.5 text-left hover:ring-2 hover:ring-ring disabled:opacity-50",
                    ref && ref.assetId === a.id && "ring-2 ring-ring",
                  )}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={a.url} alt={a.alt ?? a.name} className="aspect-square w-full rounded-lg object-cover" />
                  <span className="truncate text-xs text-gray-600">{a.name}</span>
                </button>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
