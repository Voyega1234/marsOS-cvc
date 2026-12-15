"use client";

import { useMemo, useState } from "react";
import { BarChart, EmptyState, Panel } from "@/components/ds";
import { fmtCost, fmtInt, fmtPct } from "@/lib/ai-cost-format";
import type { WmCostMonth } from "@/lib/website-monitor/cost";
import type { WmCostSummary } from "@/lib/website-monitor/cost-record";
import { WM_HELP } from "./column-help";
import { HeadHelp } from "./HeadHelp";
import { API, LoadError, LoadingBlock, selectCls, useApiData } from "./shared";

const H = WM_HELP.cost;

const DAY_OPTIONS = [7, 30, 90];
const ALL = "ALL";

const MONTHS_TH = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

const NOTE =
  "ตัวเลขเป็นค่าประมาณจากเวลาทำงานของ Vercel Function ของทั้งสองส่วน คือ Website Monitor (ตรวจ uptime / SSL / โดเมน) และ Site Audit (สแกนลิงก์เสีย) (CPU $0.128/ชม., หน่วยความจำ 2 GB × $0.0106/GB-ชม., $0.60 ต่อ 1 ล้านครั้งที่เรียก) ไม่ใช้ AI และไม่มีค่า API เริ่มบันทึกตั้งแต่วันที่อัปเดตระบบ ดูรายละเอียดรายวันได้ที่หน้า AI Cost";

const labelCls = "mb-1 block text-xs font-medium text-gray-600";

function monthLabel(key: string, short = false): string {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  const name = m ? MONTHS_TH[Number(m[2]) - 1] : undefined;
  if (!m || !name) return key;
  return short ? name : `${name} ${m[1]}`;
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0 rounded-2xl border border-gray-100 bg-white/70 p-3">
      <div className={labelCls}>{label}</div>
      <div className="break-words text-lg font-semibold text-brand-navy">{value}</div>
      {sub ? <div className="mt-0.5 text-xs text-gray-500">{sub}</div> : null}
    </div>
  );
}

/** Running cost of the module (Website Monitor + Site Audit) per project and in total. Only rendered (and fetched) for ADMIN. */
export default function CostSection() {
  const [days, setDays] = useState(30);
  const [projectId, setProjectId] = useState(ALL);
  const cost = useApiData<WmCostSummary>(`${API}/cost?days=${days}`);
  const data = cost.data;

  const view = useMemo(() => {
    if (!data) return null;
    const history: WmCostMonth[] = data.history ?? [];
    const site = projectId === ALL ? null : data.sites.find((s) => s.monitorId === projectId) ?? null;
    if (!site) {
      return {
        site: null,
        uptimeUsd: data.uptimeUsd ?? 0,
        uptimeRuns: data.uptimeRuns ?? 0,
        scanUsd: data.scanUsd ?? 0,
        scanCount: data.scanCount ?? 0,
        totalUsd: data.totalUsd,
        history,
      };
    }
    return {
      site,
      uptimeUsd: site.uptimeUsd,
      uptimeRuns: site.uptimeRuns,
      scanUsd: site.scanUsd,
      scanCount: site.scanCount,
      totalUsd: site.totalUsd,
      history: data.historyBySite?.[site.monitorId] ?? history.map((h) => ({ month: h.month, uptimeUsd: 0, scanUsd: 0, totalUsd: 0 })),
    };
  }, [data, projectId]);

  return (
    <Panel
      title="ต้นทุน Website Monitor + Site Audit"
      subtitle="ค่าเวลาทำงานของเซิร์ฟเวอร์ แยกเป็นสองส่วน แสดงรายโปรเจกต์และรวมทั้งหมด"
      className="mt-4"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="โปรเจกต์"
            className={`${selectCls} !h-9 !w-auto max-w-[220px]`}
            value={view?.site ? projectId : ALL}
            onChange={(e) => setProjectId(e.target.value)}
          >
            <option value={ALL}>โปรเจกต์: ทั้งหมด</option>
            {(data?.sites ?? []).map((s) => <option key={s.monitorId} value={s.monitorId}>{s.name}</option>)}
          </select>
          <select
            aria-label="ช่วงเวลา"
            className={`${selectCls} !h-9 !w-auto`}
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            {DAY_OPTIONS.map((d) => <option key={d} value={d}>{d} วันล่าสุด</option>)}
          </select>
        </div>
      }
    >
      <div className="mt-3 grid gap-4">
        {cost.loading && !data ? (
          <LoadingBlock />
        ) : !data || !view ? (
          <LoadError message={cost.error ?? "โหลดข้อมูลไม่สำเร็จ"} onRetry={cost.reload} />
        ) : data.sites.length === 0 ? (
          <EmptyState title="ยังไม่มีข้อมูลต้นทุนในช่วงนี้" className="py-6" />
        ) : (
          <>
            <div>
              <div className="mb-1.5 text-xs font-medium text-gray-600">
                {view.site ? `โปรเจกต์ ${view.site.name}` : "รวมทุกโปรเจกต์"} ({data.days} วันล่าสุด)
              </div>
              <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                <Tile label="รวมทั้งหมด" value={fmtCost(view.totalUsd)} />
                <Tile label="Website Monitor" value={fmtCost(view.uptimeUsd)} sub={`ตรวจ ${fmtInt(view.uptimeRuns)} รอบ`} />
                <Tile label="Site Audit" value={fmtCost(view.scanUsd)} sub={`สแกน ${fmtInt(view.scanCount)} ครั้ง`} />
                {view.site ? (
                  <Tile label="เฉลี่ยต่อวัน" value={fmtCost(view.totalUsd / Math.max(1, data.days))} />
                ) : (
                  <Tile
                    label="เฉลี่ยต่อโปรเจกต์"
                    value={fmtCost(view.totalUsd / Math.max(1, data.sites.length))}
                    sub={`${fmtInt(data.sites.length)} โปรเจกต์`}
                  />
                )}
              </div>
            </div>

            <div>
              <div className="mb-1 text-xs font-medium text-gray-600">แยกรายโปรเจกต์</div>
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th><HeadHelp help={H.project} align="start">โปรเจกต์</HeadHelp></th>
                      <th className="num"><HeadHelp help={H.uptime} align="end">Website Monitor</HeadHelp></th>
                      <th className="num"><HeadHelp help={H.audit} align="end">Site Audit</HeadHelp></th>
                      <th className="num"><HeadHelp help={H.total} align="end">รวม</HeadHelp></th>
                      <th className="num"><HeadHelp help={H.share} align="end">สัดส่วน</HeadHelp></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sites.map((s) => (
                      <tr key={s.monitorId} className={s.monitorId === view.site?.monitorId ? "font-medium" : ""}>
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
                        <td className="num whitespace-nowrap">{fmtPct(s.totalUsd, data.totalUsd)}</td>
                      </tr>
                    ))}
                    <tr>
                      <td className="font-semibold text-brand-navy">รวมทุกโปรเจกต์</td>
                      <td className="num whitespace-nowrap">
                        {fmtCost(data.uptimeUsd)}
                        <div className="text-xs text-gray-500">{fmtInt(data.uptimeRuns)} รอบ</div>
                      </td>
                      <td className="num whitespace-nowrap">
                        {fmtCost(data.scanUsd)}
                        <div className="text-xs text-gray-500">{fmtInt(data.scanCount)} สแกน</div>
                      </td>
                      <td className="num whitespace-nowrap font-semibold text-brand-navy">{fmtCost(data.totalUsd)}</td>
                      <td className="num whitespace-nowrap">{data.totalUsd > 0 ? "100%" : "0%"}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {view.history.length > 0 && (
              <div>
                <div className="mb-1 text-xs font-medium text-gray-600">
                  6 เดือนล่าสุด ({view.site ? view.site.name : "รวมทุกโปรเจกต์"})
                </div>
                <div className="overflow-x-auto">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th><HeadHelp help={H.month} align="start">เดือน</HeadHelp></th>
                        <th className="num"><HeadHelp help={H.uptimeMonth} align="end">Website Monitor</HeadHelp></th>
                        <th className="num"><HeadHelp help={H.auditMonth} align="end">Site Audit</HeadHelp></th>
                        <th className="num"><HeadHelp help={H.total} align="end">รวม</HeadHelp></th>
                      </tr>
                    </thead>
                    <tbody>
                      {view.history.slice().reverse().map((h, i) => (
                        <tr key={h.month} className={i === 0 ? "font-medium text-brand-navy" : ""}>
                          <td className="whitespace-nowrap">{monthLabel(h.month)}</td>
                          <td className="num whitespace-nowrap">{fmtCost(h.uptimeUsd)}</td>
                          <td className="num whitespace-nowrap">{fmtCost(h.scanUsd)}</td>
                          <td className="num whitespace-nowrap">{fmtCost(h.totalUsd)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <BarChart
                  className="mt-3"
                  height={140}
                  formatValue={(n) => fmtCost(n)}
                  data={view.history.map((h) => ({ label: monthLabel(h.month, true), value: h.totalUsd }))}
                  ariaLabel="ต้นทุนรวมรายเดือน 6 เดือนล่าสุด"
                />
              </div>
            )}
          </>
        )}
        <p className="text-xs text-gray-500">{NOTE}</p>
      </div>
    </Panel>
  );
}
