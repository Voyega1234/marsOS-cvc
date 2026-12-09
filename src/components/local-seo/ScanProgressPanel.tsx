"use client";

import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MeterBar, Panel } from "@/components/ds";
import type { ScanProgressDTO } from "@/lib/local-seo/types";
import { thb } from "./shared";

function statusLine(p: ScanProgressDTO): string {
  if (p.mode === "queue" && p.pointsPosted > 0 && p.pointsPending === 0) return "ส่งคำขอครบแล้ว กำลังรอผลจาก Google Maps";
  if (p.mode === "queue" && p.pointsPending > 0) return "กำลังส่งคำขอไปยัง Google Maps";
  return "กำลังดึงผลจาก Google Maps";
}

/** Progress of the scan the page is stepping. Closing the page does not stop a scan; reopening the shop page resumes it. */
export default function ScanProgressPanel({ progress, loopError, onRetry, onCancel }: {
  progress: ScanProgressDTO | null;
  loopError: string | null;
  onRetry: () => void;
  onCancel: () => void;
}) {
  const settled = progress ? progress.pointsDone + progress.pointsFailed : 0;
  const total = progress?.pointsTotal ?? 0;
  return (
    <Panel
      title="กำลังสแกน"
      actions={<Button type="button" variant="outline" size="sm" onClick={onCancel}>ยกเลิก</Button>}
    >
      <MeterBar value={settled} max={total > 0 ? total : 1} tone="blue" ariaLabel="ความคืบหน้าการสแกน" />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="tabular-nums text-brand-navy">
          {progress ? `${settled} จาก ${total} จุด` : "กำลังเริ่ม…"}
          {progress && progress.pointsFailed > 0 ? <span className="ml-2 text-xs text-red-600 dark:text-red-300">ไม่สำเร็จ {progress.pointsFailed} จุด</span> : null}
        </span>
        <span className="text-xs tabular-nums text-gray-500">ค่าใช้จ่ายถึงตอนนี้ {thb(progress?.costUsd ?? 0)}</span>
      </div>
      {loopError ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-500/10 dark:text-red-200">
          <span className="min-w-0 flex-1">เชื่อมต่อไม่ได้หลายครั้งติดกัน: {loopError}</span>
          <Button type="button" size="sm" variant="outline" onClick={onRetry}>ลองต่อ</Button>
        </div>
      ) : (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-gray-500">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {progress ? statusLine(progress) : "กำลังเริ่มสแกน"} (เปิดหน้านี้ค้างไว้ระหว่างสแกน)
        </p>
      )}
    </Panel>
  );
}
