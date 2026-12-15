"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ScanSearch } from "lucide-react";
import { Chip, EmptyState, PageHeader, Panel, SearchPill } from "@/components/ds";
import { HEALTH_BAND_LABEL, healthBand, type AuditOverviewFields } from "@/lib/website-monitor/links/audit-types";
import { scheduleLabel } from "@/lib/website-monitor/links/labels";
import type { LinksOverviewResponse, LinksOverviewRow } from "@/lib/website-monitor/links/types";
import { AuditStorageNotice, BAND_TONE, Delta, ScrollTable, fmtNum } from "./audit/audit-shared";
import { API, LoadError, LoadingBlock, fmtDateTime, selectCls, useApiData } from "./shared";
import AuditNotifyButton from "./AuditNotifyButton";
import { WM_HELP } from "./column-help";
import { HeadHelp } from "./HeadHelp";
import ScanProgress from "./ScanProgress";

const H = WM_HELP.overview;

type Row = LinksOverviewRow & Partial<AuditOverviewFields>;
type SortKey = "health-asc" | "health-desc" | "errors" | "name";

/** undefined and null are the same: no audit yet. */
function num(n: number | null | undefined): number | null {
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

function lastAuditAt(r: Row): string | null {
  return r.auditFinishedAt ?? r.latestScan?.finishedAt ?? null;
}

function sortRows(list: Row[], key: SortKey): Row[] {
  const out = [...list];
  const byName = (a: Row, b: Row) => a.name.localeCompare(b.name);
  if (key === "name") out.sort(byName);
  else if (key === "errors") out.sort((a, b) => (num(b.errors) ?? -1) - (num(a.errors) ?? -1) || byName(a, b));
  else {
    // A site without a score yet goes last in both directions.
    const dir = key === "health-asc" ? 1 : -1;
    out.sort((a, b) => {
      const ha = num(a.healthScore), hb = num(b.healthScore);
      if (ha === null && hb === null) return byName(a, b);
      if (ha === null) return 1;
      if (hb === null) return -1;
      return (ha - hb) * dir || byName(a, b);
    });
  }
  return out;
}

function ScanStatus({ r }: { r: Row }) {
  const s = r.latestScan;
  if (!s) return <Chip tone="muted">ยังไม่เคยสแกน</Chip>;
  if (s.status === "RUNNING") return <ScanProgress scan={s} variant="compact" />;
  if (s.status === "FAILED") return <Chip tone="bad" title={s.error ?? undefined}>ล้มเหลว</Chip>;
  return <Chip tone="ok">เสร็จแล้ว</Chip>;
}

function Count({ n, className }: { n: number | null | undefined; className?: string }) {
  const v = num(n);
  return <td className={`num ${v === null || v === 0 ? "text-gray-400" : className ?? ""}`}>{v === null ? "–" : fmtNum(v)}</td>;
}

/** Site Audit overview: one row per site that has the scan on (or has been scanned before). */
export default function LinksOverviewClient() {
  const router = useRouter();
  const { data, error, storageMissing, loading, reload } = useApiData<LinksOverviewResponse>(`${API}/links`, 15_000);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortKey>("health-asc");

  const sites = useMemo<Row[]>(
    () => ((data?.monitors ?? []) as Row[]).filter((r) => r.config.enabled || r.latestScan !== null),
    [data],
  );
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const filtered = needle ? sites.filter((r) => r.name.toLowerCase().includes(needle) || r.url.toLowerCase().includes(needle)) : sites;
    return sortRows(filtered, sort);
  }, [sites, q, sort]);

  const header = (
    <PageHeader
      eyebrow="Website Monitor"
      title="Site Audit"
      subtitle="ไล่ตรวจทุกหน้าของเว็บลูกค้า หาลิงก์เสีย หน้า error และปัญหา SEO พื้นฐาน แล้วสรุปเป็น Health score"
      actions={<AuditNotifyButton />}
    />
  );

  if (storageMissing) return <div>{header}<AuditStorageNotice /></div>;
  if (loading && !data) return <div>{header}<LoadingBlock /></div>;
  if (!data) return <div>{header}<LoadError message={error ?? "ไม่พบข้อมูล"} onRetry={reload} /></div>;

  return (
    <div>
      {header}
      {sites.length === 0 ? (
        <Panel>
          <EmptyState
            icon={<ScanSearch className="h-6 w-6" />}
            title="ยังไม่มีเว็บที่เปิด Site Audit"
            description="เปิดเว็บที่ต้องการจากหน้า Monitors แล้วกดปุ่ม “Site Audit” ที่อยู่ข้างปุ่ม Test Site Audit เพื่อเปิดการสแกน จากนั้นผลจะมาแสดงที่นี่"
            action={<Link href="/website-monitor" className="text-sm font-medium text-brand-blue hover:underline">ไปหน้า Monitors</Link>}
          />
        </Panel>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <SearchPill value={q} onChange={setQ} placeholder="ค้นหาชื่อหรือ URL" className="w-full sm:w-72" />
            <select aria-label="เรียงลำดับ" className={`${selectCls} !w-auto sm:ml-auto`} value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
              <option value="health-asc">Health score ต่ำสุดก่อน</option>
              <option value="health-desc">Health score สูงสุดก่อน</option>
              <option value="errors">Errors มากสุดก่อน</option>
              <option value="name">ชื่อ A–Z</option>
            </select>
          </div>
          <Panel padded={false} className="overflow-hidden">
            {rows.length === 0 ? (
              <EmptyState title="ไม่พบเว็บที่ตรงกับคำค้น" className="py-8" />
            ) : (
              <ScrollTable>
                <table className="tbl">
                  <thead>
                    <tr>
                      <th><HeadHelp help={H.site} align="start">เว็บไซต์</HeadHelp></th>
                      <th><HeadHelp help={H.health} align="start">Health score</HeadHelp></th>
                      <th><HeadHelp help={H.lastAudit} align="start">Audit ล่าสุด</HeadHelp></th>
                      <th><HeadHelp help={H.scanStatus} align="start">สถานะสแกน</HeadHelp></th>
                      <th className="num"><HeadHelp help={H.urls} align="end">URLs</HeadHelp></th>
                      <th className="num"><HeadHelp help={H.urlsWithErrors} align="end">URLs ที่มี error</HeadHelp></th>
                      <th className="num"><HeadHelp help={H.errors} align="end">Errors</HeadHelp></th>
                      <th className="num"><HeadHelp help={H.warnings} align="end">Warnings</HeadHelp></th>
                      <th className="num"><HeadHelp help={H.notices} align="end">Notices</HeadHelp></th>
                      <th className="num"><HeadHelp help={H.newIssues} align="end">ใหม่</HeadHelp></th>
                      <th className="num"><HeadHelp help={H.broken} align="end">ลิงก์เสีย</HeadHelp></th>
                      <th><HeadHelp help={H.schedule} align="start">ตารางสแกน</HeadHelp></th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const hs = num(r.healthScore);
                      const prev = num(r.previousHealthScore);
                      const band = hs === null ? null : healthBand(hs);
                      return (
                        <tr key={r.id} className="cursor-pointer" onClick={() => router.push(`/website-monitor/links/${r.id}`)}>
                          <td className="min-w-[200px] max-w-[280px]">
                            <Link
                              href={`/website-monitor/links/${r.id}`}
                              onClick={(e) => e.stopPropagation()}
                              className="block truncate font-medium text-brand-navy hover:underline"
                            >
                              {r.name}
                            </Link>
                            <div className="truncate text-xs text-gray-500" title={r.url}>{r.url}</div>
                          </td>
                          <td className="whitespace-nowrap">
                            {hs === null || band === null ? (
                              <span className="text-gray-400">–</span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5">
                                <Chip tone={BAND_TONE[band]} title={HEALTH_BAND_LABEL[band]}>
                                  <span className="font-semibold tabular-nums">{hs}</span>
                                  {HEALTH_BAND_LABEL[band]}
                                </Chip>
                                {prev !== null ? <Delta value={hs - prev} /> : null}
                              </span>
                            )}
                          </td>
                          <td className="whitespace-nowrap text-gray-600">{fmtDateTime(lastAuditAt(r))}</td>
                          <td className="whitespace-nowrap"><ScanStatus r={r} /></td>
                          <Count n={r.internalUrls} className="text-brand-navy" />
                          <Count n={r.urlsWithErrors} className="text-red-700" />
                          <Count n={r.errors} className="text-red-700" />
                          <Count n={r.warnings} className="text-amber-700" />
                          <Count n={r.notices} className="text-brand-navy" />
                          <Count n={r.newIssues} className="text-brand-navy" />
                          <Count n={r.openBroken} className="text-red-700" />
                          <td className="whitespace-nowrap text-gray-600">{r.config.enabled ? scheduleLabel(r.config) : "ปิดอยู่"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </ScrollTable>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
