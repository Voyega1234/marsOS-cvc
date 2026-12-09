"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Segmented } from "@/components/ds";
import { estimateScanUsd } from "@/lib/local-seo/config";
import type { BudgetDTO, LocationDTO, ScanMode } from "@/lib/local-seo/types";
import { LS_API, api, errMsg, thb } from "./shared";

/** Choose the scan mode, see what it costs, and start it. Nothing is paid until the confirm button is pressed. */
export default function ScanDialog({ open, onOpenChange, location, budget, providerReady, onStarted }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  location: LocationDTO;
  budget: BudgetDTO;
  providerReady: boolean;
  onStarted: (scanId: string) => void;
}) {
  const [mode, setMode] = useState<ScanMode>("queue");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setMode("queue"); }, [open]);

  const keywordCount = location.keywords.filter((k) => k.active).length;
  const est = estimateScanUsd(location.gridSize, keywordCount, mode);
  let blocked: string | null = null;
  if (!providerReady) blocked = "เซิร์ฟเวอร์นี้ยังไม่ได้ตั้งค่า DataForSEO จึงสแกนไม่ได้";
  else if (keywordCount === 0) blocked = "ร้านนี้ยังไม่มีคำค้นหา กด แก้ไข เพื่อเพิ่มคำค้นหาก่อน";
  else if (est.costUsd > budget.remainingUsd) blocked = "ราคาสแกนนี้เกินงบที่เหลือในเดือนนี้ เพิ่มงบที่หน้าตั้งค่า หรือเลือกแบบประหยัด";

  async function start() {
    setBusy(true);
    try {
      const r = await api<{ scanId: string }>(`${LS_API}/scans`, { method: "POST", json: { locationId: location.id, mode } });
      onOpenChange(false);
      onStarted(r.scanId);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!busy) onOpenChange(v); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>สแกนตอนนี้</DialogTitle>
          <DialogDescription>{location.name}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Segmented
            ariaLabel="โหมดสแกน"
            value={mode}
            onChange={setMode}
            options={[
              { value: "queue", label: "ประหยัด" },
              { value: "live", label: "เร็ว" },
            ]}
          />
          <p className="text-sm text-gray-600 dark:text-gray-300">
            {mode === "queue"
              ? "แบบประหยัด: ส่งเข้าคิว ได้ผลภายในประมาณ 2-5 นาที"
              : "แบบเร็ว: ดึงผลสด ได้ผลภายในไม่ถึง 1 นาที แต่ราคาประมาณ 3 เท่า"}
          </p>
          <dl className="grid grid-cols-2 gap-3 rounded-2xl bg-brand-mist/60 p-3 text-sm">
            <div>
              <dt className="text-xs text-gray-500">จำนวนจุดที่สแกน</dt>
              <dd className="font-semibold tabular-nums text-brand-navy">{est.points} จุด</dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">ราคาสแกนนี้</dt>
              <dd className="font-semibold tabular-nums text-brand-navy">{thb(est.costUsd)}</dd>
            </div>
            <div className="col-span-2">
              <dt className="text-xs text-gray-500">งบที่เหลือเดือนนี้</dt>
              <dd className="font-semibold tabular-nums text-brand-navy">{thb(budget.remainingUsd)}</dd>
            </div>
          </dl>
          {blocked ? <p className="text-sm text-red-600 dark:text-red-300">{blocked}</p> : null}
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>ยกเลิก</Button>
          <Button type="button" disabled={busy || blocked !== null} onClick={() => void start()}>
            {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
            เริ่มสแกน ({thb(est.costUsd)})
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
