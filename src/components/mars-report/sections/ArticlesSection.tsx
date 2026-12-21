"use client";

import { BarChart, DonutChart, KpiTile, Panel } from "@/components/ds";
import { SOURCE_CONFIG, STATUS_CONFIG, SourceBadge, StatusChip } from "@/components/articles/article-status";
import type { ArticlesData } from "@/lib/mars-report/collect/articles";
import type { SourceResult } from "@/lib/mars-report/types";

const TOP = 30;
const change = (now: number, was: number) => (was > 0 ? Math.round(((now - was) / was) * 1000) / 10 : undefined);
/** The bars of a full month leave no room for the month, and the report header already names it */
const dayLabel = (d: string, oneMonth: boolean) => (oneMonth ? String(Number(d.slice(8, 10))) : `${d.slice(8, 10)}/${d.slice(5, 7)}`);

export default function ArticlesSection({ result }: { result: SourceResult<ArticlesData> }) {
  const data = result.data;
  if (result.empty || !data) {
    return (
      <Panel title="Articles" subtitle={result.target.name}>
        <p className="text-sm text-gray-600">{result.emptyReason ?? "ไม่มีข้อมูลในช่วงนี้"}</p>
      </Panel>
    );
  }
  const rows = data.articles.slice(0, TOP);
  const oneMonth = new Set(data.byDay.map((d) => d.day.slice(0, 7))).size === 1;
  const th = "px-4 py-2.5 text-[11px] font-bold text-gray-400 uppercase tracking-wide whitespace-nowrap";
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiTile label="บทความในช่วงนี้" value={data.total} tone="blue" delta={change(data.total, data.previousTotal)} hint={`ช่วงก่อน ${data.previousTotal}`} />
        <KpiTile label="ขึ้นเว็บแล้ว" value={data.pushed} tone="sky" delta={change(data.pushed, data.previousPushed)} hint={`ช่วงก่อน ${data.previousPushed}`} />
        <KpiTile label="ยังไม่ขึ้นเว็บ" value={data.total - data.pushed} tone="mist" />
        <KpiTile label="ยังไม่กำหนดวันเผยแพร่" value={data.undated} tone="warm" hint="ไม่นับในช่วงนี้" />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="จำนวนบทความรายวัน" className="lg:col-span-2">
          <BarChart data={data.byDay.map((d) => ({ label: dayLabel(d.day, oneMonth), value: d.count }))} ariaLabel="จำนวนบทความรายวัน" />
        </Panel>
        <Panel title="สถานะบทความ">
          <DonutChart segments={data.byStatus.map((s) => ({ label: STATUS_CONFIG[s.status].label, value: s.count }))} centerValue={data.total} centerLabel="บทความ" ariaLabel="สัดส่วนสถานะบทความ" />
        </Panel>
      </div>
      {data.bySource.length > 1 && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {data.bySource.map((s) => (
            <KpiTile key={s.source} label={SOURCE_CONFIG[s.source].label} value={s.count} tone="mist" hint={`ขึ้นเว็บแล้ว ${s.pushed}`} />
          ))}
        </div>
      )}
      <div className="min-w-0">
        <p className="section-label mb-2">{data.articles.length > TOP ? `บทความ (${TOP} รายการล่าสุด)` : "บทความ"}</p>
        <div className="glass rounded-3xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="tbl w-full text-left">
              <thead>
                <tr className="border-b border-gray-100/70 bg-brand-mist/60">
                  <th className={th}>บทความ</th><th className={th}>ระบบ</th><th className={th}>สถานะ</th><th className={th}>วันเผยแพร่</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {rows.map((a) => (
                  <tr key={`${a.source}:${a.id}`} className="hover:bg-brand-mist/50 transition-colors">
                    <td className="min-w-[14rem] px-4 py-3">
                      <span className="text-xs text-gray-800 font-medium block">{a.title}</span>
                      {a.keyword && a.keyword !== a.title && <span className="text-xs text-gray-500 block">{a.keyword}</span>}
                    </td>
                    <td className="px-4 py-3"><SourceBadge source={a.source} /></td>
                    <td className="px-4 py-3"><StatusChip status={a.status} /></td>
                    <td className="px-4 py-3 text-[11px] text-gray-400 whitespace-nowrap">{a.day}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
