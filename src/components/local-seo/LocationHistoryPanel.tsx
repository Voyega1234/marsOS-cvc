"use client";

import { Chip, Panel, type ChipTone } from "@/components/ds";
import { cn } from "@/lib/utils";
import type { ScanListItemDTO, ScanStatus } from "@/lib/local-seo/types";
import { RankDot, fmtDateTime, fmtRank, thb } from "./shared";

export const SCAN_STATUS: Record<ScanStatus, { label: string; tone: ChipTone }> = {
  RUNNING: { label: "กำลังสแกน", tone: "info" },
  DONE: { label: "เสร็จแล้ว", tone: "ok" },
  FAILED: { label: "ไม่สำเร็จ", tone: "bad" },
  CANCELLED: { label: "ยกเลิก", tone: "muted" },
};

export default function LocationHistoryPanel({ scans, selectedId, onSelect }: {
  scans: ScanListItemDTO[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <Panel title="ประวัติการสแกน" subtitle="คลิกเพื่อดูผลของครั้งนั้นบนแผนที่">
      {scans.length === 0 ? (
        <p className="py-6 text-center text-sm text-gray-500">ยังไม่เคยสแกน</p>
      ) : (
        <ul className="grid gap-2">
          {scans.map((s) => {
            const avg = s.summary?.overall.avgRank ?? null;
            return (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onSelect(s.id)}
                  className={cn(
                    "flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border p-3 text-left transition hover:border-brand-blue",
                    s.id === selectedId ? "border-brand-blue bg-brand-mist/60" : "border-input bg-white/80 dark:bg-white/5",
                  )}
                >
                  <RankDot rank={avg == null ? null : Math.round(avg)} size="sm" />
                  <span className="min-w-0 flex-1 basis-40">
                    <span className="block text-sm font-medium text-brand-navy">{fmtDateTime(s.createdAt)}</span>
                    <span className="block text-xs text-gray-500">
                      {s.mode === "live" ? "แบบเร็ว" : "แบบประหยัด"} · {s.trigger === "weekly" ? "อัตโนมัติรายสัปดาห์" : "สั่งเอง"} · {s.pointsDone + s.pointsFailed}/{s.pointsTotal} จุด
                    </span>
                    {s.error ? <span className="mt-0.5 block text-xs text-red-600 dark:text-red-300">{s.error}</span> : null}
                  </span>
                  <span className="text-right text-xs tabular-nums text-gray-500">
                    <span className="block">เฉลี่ย {fmtRank(avg)}</span>
                    <span className="block">{thb(s.costUsd)}</span>
                  </span>
                  <Chip tone={SCAN_STATUS[s.status].tone}>{SCAN_STATUS[s.status].label}</Chip>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
