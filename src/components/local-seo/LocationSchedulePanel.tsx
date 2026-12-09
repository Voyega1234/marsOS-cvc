"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Panel } from "@/components/ds";
import { WEEKLY_HOUR_BKK, estimateScanUsd } from "@/lib/local-seo/config";
import type { LocationDTO, UpdateLocationBody } from "@/lib/local-seo/types";
import { LS_API, api, errMsg, fmtDateTime, selectCls, thb } from "./shared";

const DAYS = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"];
const RUNS_PER_MONTH = 4.35;

export default function LocationSchedulePanel({ location, onChanged }: { location: LocationDTO; onChanged: () => void }) {
  const [day, setDay] = useState(location.scheduleDay);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const on = location.schedule === "weekly";

  const keywordCount = location.keywords.filter((k) => k.active).length;
  const perRun = estimateScanUsd(location.gridSize, keywordCount, "queue").costUsd;

  async function patch(body: UpdateLocationBody, okText: string) {
    setBusy(true);
    try {
      await api(`${LS_API}/locations/${location.id}`, { method: "PATCH", json: body });
      toast.success(okText);
      setConfirmOpen(false);
      onChanged();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="สแกนอัตโนมัติ">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="ls-weekly" className="text-sm font-medium text-brand-navy">สแกนอัตโนมัติทุกสัปดาห์</label>
        <Switch
          id="ls-weekly"
          checked={on}
          disabled={busy}
          onCheckedChange={(v) => { if (v) setConfirmOpen(true); else void patch({ schedule: "manual" }, "ปิดการสแกนอัตโนมัติแล้ว"); }}
        />
      </div>
      <div className="mt-3 grid gap-1.5">
        <label htmlFor="ls-weekly-day" className="text-xs text-gray-500">วันที่สแกน (เวลา {String(WEEKLY_HOUR_BKK).padStart(2, "0")}:00 น. เวลาประเทศไทย)</label>
        <select
          id="ls-weekly-day"
          className={selectCls}
          value={day}
          disabled={busy}
          onChange={(e) => {
            const d = Number(e.target.value);
            setDay(d);
            if (on) void patch({ scheduleDay: d }, "เปลี่ยนวันสแกนแล้ว");
          }}
        >
          {DAYS.map((n, i) => <option key={n} value={i}>วัน{n}</option>)}
        </select>
      </div>
      {on ? <p className="mt-3 text-xs text-gray-500">สแกนครั้งถัดไป: {fmtDateTime(location.nextRunAt)}</p> : <p className="mt-3 text-xs text-gray-500">ปิดอยู่ ระบบจะไม่สแกนเองและไม่คิดเงินโดยที่คุณไม่ได้กด</p>}

      <Dialog open={confirmOpen} onOpenChange={(v) => { if (!busy) setConfirmOpen(v); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>เปิดสแกนอัตโนมัติทุกสัปดาห์</DialogTitle>
            <DialogDescription>ระบบจะสแกนแบบประหยัดทุกวัน{DAYS[day]} เวลา {String(WEEKLY_HOUR_BKK).padStart(2, "0")}:00 น. โดยไม่ต้องกด และหักจากงบประจำเดือน</DialogDescription>
          </DialogHeader>
          <dl className="grid grid-cols-2 gap-3 rounded-2xl bg-brand-mist/60 p-3 text-sm">
            <div>
              <dt className="text-xs text-gray-500">ต่อครั้ง</dt>
              <dd className="font-semibold tabular-nums text-brand-navy">{thb(perRun)}</dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">ต่อเดือน (ประมาณ {RUNS_PER_MONTH} ครั้ง)</dt>
              <dd className="font-semibold tabular-nums text-brand-navy">{thb(perRun * RUNS_PER_MONTH)}</dd>
            </div>
          </dl>
          {keywordCount === 0 ? <p className="text-sm text-red-600 dark:text-red-300">ร้านนี้ยังไม่มีคำค้นหา เพิ่มคำค้นหาก่อนจึงจะเปิดได้</p> : null}
          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirmOpen(false)}>ยกเลิก</Button>
            <Button type="button" disabled={busy || keywordCount === 0} onClick={() => void patch({ schedule: "weekly", scheduleDay: day }, "เปิดสแกนอัตโนมัติแล้ว")}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
              เปิดใช้งาน
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Panel>
  );
}
