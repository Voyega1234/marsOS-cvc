"use client";

import { useState } from "react";
import { Loader2, ScanSearch } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ds";
import type { SampleScanResponse } from "@/lib/website-builder/ai/api-types";
import { readSampleScan, SCAN_COLOR_KEYS, type ScanColorKey } from "@/lib/website-builder/sources/sample-scan-logic";
import type { SourceDto } from "@/lib/website-builder/sources/types";
import AiCostNotice from "../ai/AiCostNotice";
import { ColorSwatch } from "../design-library/DesignPreviewMock";
import { ConfirmDialog, api, errMsg } from "../shared";
import { postRaw } from "./build-api";
import { cropSamplePhotos } from "./sample-crop";

const COLOR_LABEL: Record<ScanColorKey, string> = {
  background: "พื้นหลัง",
  surface: "กล่อง",
  text: "ตัวอักษร",
  mutedText: "ตัวอักษรรอง",
  accent: "สีหลัก",
  accentText: "ตัวอักษรบนสีหลัก",
  border: "เส้น",
};

/**
 * The AI reading of the main page design: menu, colours and photos.
 * The scan is a paid call and only runs from the button. Photos are cut out right after the scan;
 * colours reach the project only from the "ใช้สีชุดนี้" button.
 */
export default function SampleScanCard({ projectId, source, original, disabled, onScanned, onPhotosSaved, onColorsApplied }: {
  projectId: string;
  source: SourceDto;
  /** The file the owner picked, when it was uploaded in this tab: gives sharper photos. */
  original: File | null;
  disabled?: boolean;
  onScanned: () => Promise<void> | void;
  onPhotosSaved: () => void;
  onColorsApplied: () => void;
}) {
  const scan = readSampleScan(source.meta.scan);
  const [busy, setBusy] = useState("");
  const [confirmRescan, setConfirmRescan] = useState(false);
  const [colorBusy, setColorBusy] = useState(false);

  const palette = scan ? SCAN_COLOR_KEYS.filter((k) => scan.palette[k]) : [];

  async function cropPhotos() {
    setBusy("กำลังตัดรูปจากรูปตัวอย่าง...");
    try {
      const r = await cropSamplePhotos(projectId, source.id, original);
      if (r.saved > 0) {
        toast.success(`เพิ่มรูปจากตัวอย่างแล้ว ${r.saved} รูป`);
        onPhotosSaved();
      }
      for (const f of r.failed) toast.error(f);
    } catch (e) {
      toast.error(errMsg(e, "ตัดรูปไม่สำเร็จ"));
    } finally {
      setBusy("");
    }
  }

  async function runScan() {
    setConfirmRescan(false);
    setBusy("AI กำลังอ่านรูปตัวอย่าง...");
    const r = await postRaw<SampleScanResponse>(`/api/website-builder/projects/${encodeURIComponent(projectId)}/ai/sample-scan`, { sourceId: source.id });
    if (!r.ok) {
      setBusy("");
      toast.error(r.error);
      return;
    }
    toast.success("AI อ่านรูปตัวอย่างแล้ว");
    await onScanned();
    if (r.data.scan.photos.length > 0) await cropPhotos();
    else setBusy("");
  }

  async function applyColors() {
    if (!scan) return;
    setColorBusy(true);
    try {
      await api(`/api/website-builder/projects/${encodeURIComponent(projectId)}/design-system`, { method: "PUT", json: { colors: scan.palette } });
      toast.success("ใช้สีจากรูปตัวอย่างแล้ว");
      onColorsApplied();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setColorBusy(false);
    }
  }

  return (
    <div className="mt-3 rounded-2xl border border-brand-blue/30 bg-brand-mist/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-brand-navy">ให้ AI อ่านรูปตัวอย่างหลัก</p>
          <p className="text-xs text-gray-500">AI หาเมนู สี และรูปถ่ายในรูปนี้ ระบบตัดรูปถ่ายมาเป็นรูปของเว็บให้ แล้ววางในตำแหน่งเดิม</p>
        </div>
        <Button
          type="button"
          variant={scan ? "outline" : "default"}
          disabled={disabled || busy !== ""}
          onClick={() => (scan ? setConfirmRescan(true) : void runScan())}
        >
          {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <ScanSearch className="mr-1.5 h-4 w-4" />}
          {scan ? "อ่านใหม่" : "ให้ AI อ่านรูปตัวอย่าง"}
        </Button>
      </div>
      <AiCostNotice className="mt-1" />
      {busy ? <p className="mt-2 flex items-center gap-2 text-xs text-gray-500"><Loader2 className="h-3.5 w-3.5 animate-spin" />{busy}</p> : null}

      {scan ? (
        <div className="mt-3 grid gap-3">
          <div>
            <p className="text-xs font-medium text-brand-navy">เมนูที่พบ</p>
            {scan.menu.length ? (
              <div className="mt-1 flex flex-wrap gap-1.5">
                {scan.menu.map((m, i) => <Chip key={`${m}-${i}`} tone="info">{m}</Chip>)}
              </div>
            ) : (
              <p className="mt-1 text-xs text-gray-500">ไม่พบเมนูในรูป จึงสร้างได้แบบหน้าเดียวเท่านั้น</p>
            )}
          </div>

          {palette.length ? (
            <div>
              <p className="text-xs font-medium text-brand-navy">สีที่พบ</p>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                {palette.map((k) => (
                  <span key={k} className="flex items-center gap-1 text-xs text-gray-600">
                    <ColorSwatch value={scan.palette[k] as string} className="h-4 w-4" />
                    {COLOR_LABEL[k]}
                  </span>
                ))}
              </div>
              <Button type="button" size="sm" variant="outline" className="mt-2" disabled={disabled || colorBusy} onClick={applyColors}>
                {colorBusy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
                ใช้สีชุดนี้
              </Button>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
            <span>รูปถ่ายที่พบ {scan.photos.length} รูป</span>
            {scan.photos.length > 0 ? (
              <Button type="button" size="sm" variant="ghost" disabled={disabled || busy !== ""} onClick={() => void cropPhotos()}>
                ตัดรูปอีกครั้ง
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirmRescan}
        onOpenChange={setConfirmRescan}
        title="ให้ AI อ่านรูปตัวอย่างใหม่หรือไม่"
        description="ผลเดิมจะถูกแทนที่ และเรียก AI อีกครั้งซึ่งมีค่าใช้จ่าย รูปที่ตัดไว้แล้วยังอยู่ ลบเองได้ในส่วนรูปที่จะใช้ในเว็บ"
        confirmLabel="อ่านใหม่"
        busy={false}
        onConfirm={runScan}
      />
    </div>
  );
}
