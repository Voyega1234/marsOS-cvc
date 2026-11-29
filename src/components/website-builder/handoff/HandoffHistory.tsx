"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Chip, Panel } from "@/components/ds";
import type { InterchangeDto } from "@/lib/website-builder/interchange-types";
import { errMsg, fmtDateTime } from "../shared";
import { getJson, handoffUrl } from "./api";

const TARGET_TH: Record<string, string> = { figma: "Figma", stitch: "Google Stitch" };
const DIRECTION_TH: Record<string, string> = { export: "ส่งออก", import: "นำเข้า" };

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** One short Thai line from the summary counts the server records (unknown shapes show "-"). */
function summaryText(row: InterchangeDto): string {
  if (row.status === "FAILED") return row.error ?? "ไม่สำเร็จ";
  const s = row.summary;
  const parts: string[] = [];
  const add = (key: string, label: string, hideZero = false) => {
    const v = num(s[key]);
    if (v !== null && !(hideZero && v === 0)) parts.push(`${label} ${v}`);
  };
  if (row.target === "figma" && row.direction === "export") {
    add("nodes", "องค์ประกอบ");
    add("opaque", "ส่วนที่แก้ใน Figma ไม่ได้", true);
  } else if (row.target === "figma") {
    add("applied", "นำเข้า");
    add("skipped", "ข้าม", true);
    add("ops", "การแก้");
  } else if (row.direction === "export") {
    add("outline", "ส่วนในโครงหน้า");
  } else {
    add("nodes", "เพิ่มองค์ประกอบ");
    add("droppedImages", "ตัดรูป", true);
    add("issues", "ข้อสังเกต", true);
  }
  return parts.length ? parts.join(" · ") : "-";
}

export function HandoffHistory({ pageId, reloadKey }: { pageId: string; reloadKey: number }) {
  const [rows, setRows] = useState<InterchangeDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getJson<{ interchanges: InterchangeDto[] }>(handoffUrl(pageId, ""))
      .then((d) => { if (!cancelled) { setRows(d.interchanges); setError(null); } })
      .catch((e) => { if (!cancelled) setError(errMsg(e, "โหลดประวัติไม่สำเร็จ")); });
    return () => { cancelled = true; };
  }, [pageId, reloadKey]);

  return (
    <Panel title="ประวัติการส่งต่อของหน้านี้" subtitle="ล่าสุดอยู่บนสุด (สูงสุด 50 รายการ)">
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      {rows === null && !error ? (
        <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> กำลังโหลด…</p>
      ) : null}
      {rows && rows.length === 0 ? <p className="text-sm text-gray-500">ยังไม่เคยส่งต่อหน้านี้</p> : null}
      {rows && rows.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead>
              <tr className="text-xs text-gray-500">
                <th className="py-1.5 pr-3 font-medium">วันที่</th>
                <th className="py-1.5 pr-3 font-medium">ปลายทาง</th>
                <th className="py-1.5 pr-3 font-medium">ทิศทาง</th>
                <th className="py-1.5 pr-3 font-medium">สถานะ</th>
                <th className="py-1.5 font-medium">สรุป</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-black/5">
                  <td className="whitespace-nowrap py-2 pr-3">{fmtDateTime(r.createdAt)}</td>
                  <td className="py-2 pr-3">{TARGET_TH[r.target] ?? r.target}</td>
                  <td className="py-2 pr-3">{DIRECTION_TH[r.direction] ?? r.direction}</td>
                  <td className="py-2 pr-3">
                    <Chip tone={r.status === "DONE" ? "ok" : "bad"} dot>{r.status === "DONE" ? "สำเร็จ" : "ไม่สำเร็จ"}</Chip>
                  </td>
                  <td className="py-2 text-gray-600">{summaryText(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Panel>
  );
}
