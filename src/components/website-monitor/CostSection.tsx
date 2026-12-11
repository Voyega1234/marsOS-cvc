"use client";

import { useState } from "react";
import { EmptyState, Panel } from "@/components/ds";
import { fmtCost, fmtInt } from "@/lib/ai-cost-format";
import type { WmCostSummary } from "@/lib/website-monitor/cost-record";
import { API, LoadError, LoadingBlock, selectCls, useApiData } from "./shared";

const DAY_OPTIONS = [7, 30, 90];

const NOTE =
  "ตัวเลขเป็นค่าประมาณจากเวลาทำงานของ Vercel Function (CPU $0.128/ชม., หน่วยความจำ 2 GB × $0.0106/GB-ชม., $0.60 ต่อ 1 ล้านครั้งที่เรียก) ไม่ใช้ AI และไม่มีค่า API เริ่มบันทึกตั้งแต่วันที่อัปเดตระบบ ดูรายละเอียดรายวันได้ที่หน้า AI Cost";

/** Running cost of the module per website. Only rendered (and fetched) for ADMIN. */
export default function CostSection() {
  const [days, setDays] = useState(30);
  const cost = useApiData<WmCostSummary>(`${API}/cost?days=${days}`);
  const data = cost.data;

  return (
    <Panel
      title="ต้นทุนของ Website Monitor"
      subtitle="ค่าเวลาทำงานของเซิร์ฟเวอร์ที่ใช้ตรวจ uptime และสแกนลิงก์ / Site Audit แยกรายเว็บ"
      className="mt-4"
      actions={
        <select
          aria-label="ช่วงเวลา"
          className={`${selectCls} !h-9 !w-auto`}
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
        >
          {DAY_OPTIONS.map((d) => <option key={d} value={d}>{d} วันล่าสุด</option>)}
        </select>
      }
    >
      <div className="mt-3 grid gap-3">
        {cost.loading && !data ? (
          <LoadingBlock />
        ) : !data ? (
          <LoadError message={cost.error ?? "โหลดข้อมูลไม่สำเร็จ"} onRetry={cost.reload} />
        ) : data.sites.length === 0 ? (
          <EmptyState title="ยังไม่มีข้อมูลต้นทุนในช่วงนี้" className="py-6" />
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>เว็บ</th>
                  <th className="num">ตรวจ uptime</th>
                  <th className="num">สแกนลิงก์ / Site Audit</th>
                  <th className="num">รวม</th>
                </tr>
              </thead>
              <tbody>
                {data.sites.map((s) => (
                  <tr key={s.monitorId}>
                    <td className="min-w-[200px] max-w-[280px]">
                      <div className="truncate font-medium text-brand-navy">{s.name}</div>
                      {s.url ? <div className="truncate text-xs text-gray-500" title={s.url}>{s.url}</div> : null}
                    </td>
                    <td className="num whitespace-nowrap">
                      {fmtCost(s.uptimeUsd)}
                      <div className="text-xs text-gray-500">{fmtInt(s.uptimeRuns)} รอบ</div>
                    </td>
                    <td className="num whitespace-nowrap">
                      {fmtCost(s.scanUsd)}
                      <div className="text-xs text-gray-500">{fmtInt(s.scanCount)} สแกน</div>
                    </td>
                    <td className="num whitespace-nowrap font-medium text-brand-navy">{fmtCost(s.totalUsd)}</td>
                  </tr>
                ))}
                <tr>
                  <td className="font-semibold text-brand-navy">รวมทุกเว็บ ({data.days} วันล่าสุด)</td>
                  <td className="num whitespace-nowrap">{fmtCost(data.sites.reduce((a, s) => a + s.uptimeUsd, 0))}</td>
                  <td className="num whitespace-nowrap">{fmtCost(data.sites.reduce((a, s) => a + s.scanUsd, 0))}</td>
                  <td className="num whitespace-nowrap font-semibold text-brand-navy">{fmtCost(data.totalUsd)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-gray-500">{NOTE}</p>
      </div>
    </Panel>
  );
}
