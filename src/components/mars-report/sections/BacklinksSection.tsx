"use client";

import { BarChart, DonutChart, KpiTile, Panel } from "@/components/ds";
import { money } from "@/components/backlink-management/shared";
import { STATUS_LABEL, type BlmStatus } from "@/lib/backlink-management/types";
import type { BacklinksData } from "@/lib/mars-report/collect/backlinks";
import type { SourceResult } from "@/lib/mars-report/types";

/** Undefined (no badge) when there is nothing before to compare with */
const change = (now: number, was: number | undefined) => (was ? Math.round(((now - was) / was) * 1000) / 10 : undefined);

/** The Report tab of Backlink Management for one project */
export default function BacklinksSection({ result }: { result: SourceResult<BacklinksData> }) {
  const data = result.data;
  if (result.empty || !data) {
    return (
      <Panel title="Backlink Management" subtitle={result.target.name}>
        <p className="text-sm text-gray-600">{result.emptyReason ?? "ไม่มีข้อมูลในช่วงนี้"}</p>
      </Panel>
    );
  }
  const t = data.totals;
  const p = data.previous;
  const before = (v: string | number) => (p ? `ช่วงก่อน ${v}` : undefined);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiTile label="คำขอทั้งหมด" value={t.requests} tone="blue" delta={change(t.requests, p?.requests)} hint={before(p?.requests ?? 0)} />
        <KpiTile label="เผยแพร่แล้ว" value={t.published} tone="sky" delta={change(t.published, p?.published)} hint={before(p?.published ?? 0)} />
        <KpiTile label="ลิงก์ปกติ (ตรวจแล้ว)" value={t.verifiedLive} tone="mist" hint={`หาย ${t.lost} · nofollow ${t.nofollow}`} />
        <KpiTile label="ใช้จริง" value={money(t.spendActual)} tone="navy" hint={t.costPerLiveLink !== null ? `ต้นทุนต่อลิงก์ปกติ ${money(t.costPerLiveLink)}` : undefined} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="ค่าใช้จ่ายรายเดือน" className="lg:col-span-2">
          <BarChart data={data.byMonth.map((m) => ({ label: m.period, value: m.spend }))} formatValue={(n) => money(n)} ariaLabel="ค่าใช้จ่ายรายเดือน" />
        </Panel>
        <Panel title="สถานะคำขอ">
          <DonutChart segments={data.byStatus.map((s) => ({ label: STATUS_LABEL[s.status as BlmStatus] ?? s.status, value: s.count }))} centerValue={t.requests} centerLabel="คำขอ" ariaLabel="สัดส่วนสถานะ" />
        </Panel>
      </div>
      <Panel title="เว็บที่ใช้จ่ายสูงสุด 20 อันดับ" padded={false} bodyClassName="p-4 pt-3 md:p-5 md:pt-4">
        <div className="overflow-x-auto rounded-2xl border border-white/80 bg-white/70 shadow-sm">
          <table className="tbl w-full text-xs">
            <thead><tr><th className="text-left">เว็บ</th><th className="num">คำขอ</th><th className="num">เผยแพร่</th><th className="num">ปกติ</th><th className="num">ใช้จริง</th><th className="num">% ลิงก์ยังอยู่</th></tr></thead>
            <tbody>
              {data.byVendor.length === 0 ? <tr><td colSpan={6} className="py-6 text-center text-gray-400">ไม่มีข้อมูล</td></tr> : data.byVendor.slice(0, 20).map((v) => (
                <tr key={v.domain}><td>{v.domain}</td><td className="num">{v.requests}</td><td className="num">{v.published}</td><td className="num">{v.live}</td><td className="num">{money(v.spend)}</td><td className="num">{v.liveRate !== null ? `${v.liveRate}%` : "—"}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
