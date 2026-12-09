"use client";

import { MapPin } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PointStatus, ScanPointDTO } from "@/lib/local-seo/types";
import { RankDot } from "./shared";

const STATUS_TEXT: Partial<Record<PointStatus, string>> = {
  PENDING: "ยังไม่ได้สแกน",
  RUNNING: "กำลังสแกน",
  POSTED: "รอผลจาก Google Maps",
  FAILED: "สแกนจุดนี้ไม่สำเร็จ",
  SKIPPED: "ข้ามจุดนี้",
};

/** Side card for the selected map point: our rank there and the first three businesses. */
export default function GridPointCard({ point, ourPlaceId, placeTitles }: {
  point: ScanPointDTO | null;
  ourPlaceId: string;
  placeTitles: Record<string, string>;
}) {
  if (!point) {
    return (
      <div className="flex h-full min-h-[120px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-gray-300 p-4 text-center text-sm text-gray-500 dark:border-gray-600">
        <MapPin className="h-5 w-5" />
        คลิกจุดบนแผนที่เพื่อดูอันดับและคู่แข่งที่จุดนั้น
      </div>
    );
  }
  const done = point.status === "DONE";
  return (
    <div className="rounded-2xl border border-input bg-white/80 p-4 dark:bg-white/5">
      <div className="flex items-center gap-3">
        <RankDot rank={done ? point.rank : null} size="lg" />
        <div className="min-w-0">
          <div className="text-sm font-semibold text-brand-navy">
            {!done ? STATUS_TEXT[point.status] ?? "ยังไม่มีผล" : point.rank == null ? "ร้านไม่ติดในจุดนี้" : `ร้านอยู่อันดับ ${point.rank}`}
          </div>
          <div className="text-xs text-gray-500">
            จุดที่ {point.idx + 1}{point.resultsCount != null ? ` · ผลทั้งหมด ${point.resultsCount} ร้าน` : ""}
          </div>
        </div>
      </div>
      {done && point.top3.length > 0 ? (
        <ol className="mt-3 grid gap-1.5">
          {point.top3.map((pid, i) => {
            const ours = pid === ourPlaceId;
            return (
              <li
                key={`${pid}-${i}`}
                className={cn(
                  "flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-sm",
                  ours ? "bg-brand-mist font-semibold text-brand-navy" : "text-gray-700 dark:text-gray-200",
                )}
              >
                <span className="w-5 shrink-0 text-xs tabular-nums text-gray-500">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate">{placeTitles[pid] ?? "ไม่ทราบชื่อ"}</span>
                {ours ? <span className="shrink-0 text-xs text-brand-blue">ร้านเรา</span> : null}
              </li>
            );
          })}
        </ol>
      ) : null}
    </div>
  );
}
