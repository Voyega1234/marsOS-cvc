"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, Download, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Chip, EmptyState, PageHeader, Panel, SearchPill, Segmented, downloadCsv } from "@/components/ds";
import { formatDuration } from "@/lib/website-monitor/format";
import type { IncidentDto, IncidentsResponse } from "@/lib/website-monitor/types";
import { WM_HELP } from "./column-help";
import { HeadHelp } from "./HeadHelp";
import { API, LoadError, LoadingBlock, StorageMissingNotice, fmtDateTime, selectCls, useApiData } from "./shared";

const H = WM_HELP.incidents;

type StatusFilter = "all" | "open" | "resolved";
type SortKey = "newest" | "oldest" | "longest";

function sortIncidents(list: IncidentDto[], key: SortKey): IncidentDto[] {
  const out = [...list];
  if (key === "oldest") out.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  else if (key === "longest") out.sort((a, b) => b.durationSec - a.durationSec);
  else out.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return out;
}

export default function IncidentsClient() {
  const router = useRouter();
  const params = useSearchParams();
  const monitorId = params.get("monitorId") ?? "";

  const [status, setStatus] = useState<StatusFilter>("all");
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sort, setSort] = useState<SortKey>("newest");

  // Status, monitor and dates are filtered by the API; the search box filters what came back.
  const url = useMemo(() => {
    const p = new URLSearchParams({ status });
    if (monitorId) p.set("monitorId", monitorId);
    if (from) p.set("from", new Date(`${from}T00:00:00`).toISOString());
    if (to) p.set("to", new Date(`${to}T23:59:59`).toISOString());
    return `${API}/incidents?${p.toString()}`;
  }, [status, monitorId, from, to]);

  const { data, error, storageMissing, loading, reload } = useApiData<IncidentsResponse>(url);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = (data?.incidents ?? []).filter((i) =>
      !needle || [i.monitorName, i.monitorUrl, i.causeDetail].some((v) => v.toLowerCase().includes(needle)));
    return sortIncidents(list, sort);
  }, [data, q, sort]);

  if (storageMissing) return <StorageMissingNotice title="Incidents" />;

  const monitorLabel = monitorId ? (data?.incidents.find((i) => i.monitorId === monitorId)?.monitorName ?? "Selected monitor") : "";

  function exportCsv() {
    downloadCsv("incidents.csv", [
      ["Status", "Monitor", "URL", "Root cause", "HTTP status", "Started", "Resolved", "Duration (s)"],
      ...rows.map((i) => [
        i.resolvedAt ? "Resolved" : "Ongoing", i.monitorName, i.monitorUrl, i.causeDetail, i.httpStatus,
        i.startedAt, i.resolvedAt ?? "", Math.round(i.durationSec),
      ]),
    ]);
  }

  return (
    <div>
      <PageHeader
        eyebrow="Website Monitor"
        title="Incidents"
        subtitle="ประวัติเว็บล่มและสาเหตุ"
        actions={<Button variant="outline" disabled={rows.length === 0} onClick={exportCsv}><Download className="mr-1.5 h-4 w-4" />Export CSV</Button>}
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchPill value={q} onChange={setQ} placeholder="ค้นหาเว็บหรือสาเหตุ" className="w-full sm:w-72" />
        <Segmented<StatusFilter>
          ariaLabel="Status"
          value={status}
          onChange={setStatus}
          options={[{ value: "all", label: "All" }, { value: "open", label: "Ongoing" }, { value: "resolved", label: "Resolved" }]}
        />
        <Input type="date" aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
        <Input type="date" aria-label="To" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
        <select aria-label="Sort" className={`${selectCls} !w-auto`} value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
          <option value="newest">Newest</option>
          <option value="oldest">Oldest</option>
          <option value="longest">Longest</option>
        </select>
        {monitorId ? (
          <Chip tone="info" onClick={() => router.push("/website-monitor/incidents")} title="Remove filter">
            {monitorLabel}
            <X className="h-3 w-3" aria-hidden />
          </Chip>
        ) : null}
      </div>

      {loading && !data ? (
        <LoadingBlock />
      ) : !data ? (
        <LoadError message={error ?? "ไม่พบข้อมูล"} onRetry={reload} />
      ) : (
        <Panel padded={false} className="overflow-hidden">
          {rows.length === 0 ? (
            <EmptyState icon={<AlertTriangle className="h-6 w-6" />} title="ไม่พบ incident" description="ลองเปลี่ยนตัวกรองหรือช่วงวันที่" />
          ) : (
            <>
              <div className="hidden grid-cols-[110px_minmax(0,1.3fr)_minmax(0,1.5fr)_150px_150px_90px] gap-3 border-b border-gray-100 px-4 py-2 text-xs font-medium text-gray-500 lg:grid">
                <span><HeadHelp help={H.status} align="start">Status</HeadHelp></span>
                <span><HeadHelp help={H.monitor} align="start">Monitor</HeadHelp></span>
                <span><HeadHelp help={H.cause} align="start">Root cause</HeadHelp></span>
                <span><HeadHelp help={H.started} align="start">Started</HeadHelp></span>
                <span><HeadHelp help={H.resolved} align="start">Resolved</HeadHelp></span>
                <span><HeadHelp help={H.duration} align="end">Duration</HeadHelp></span>
              </div>
              <ul className="divide-y divide-gray-100">
                {rows.map((i) => (
                  <li key={i.id} className="grid gap-x-3 gap-y-1 px-4 py-3 text-sm lg:grid-cols-[110px_minmax(0,1.3fr)_minmax(0,1.5fr)_150px_150px_90px] lg:items-center">
                    <span><Chip tone={i.resolvedAt ? "ok" : "bad"} dot>{i.resolvedAt ? "Resolved" : "Ongoing"}</Chip></span>
                    <div className="min-w-0">
                      <Link href={`/website-monitor/${i.monitorId}`} className="block truncate font-medium text-brand-navy hover:underline">{i.monitorName}</Link>
                      <span className="block truncate text-xs text-gray-500">{i.monitorUrl}</span>
                    </div>
                    <span className="min-w-0 break-words text-gray-700">{i.causeDetail}</span>
                    <span className="text-xs text-gray-500"><span className="lg:hidden">Started: </span>{fmtDateTime(i.startedAt)}</span>
                    <span className="text-xs text-gray-500"><span className="lg:hidden">Resolved: </span>{i.resolvedAt ? fmtDateTime(i.resolvedAt) : "–"}</span>
                    <span className="text-xs font-medium tabular-nums text-brand-navy"><span className="font-normal text-gray-500 lg:hidden">Duration: </span>{formatDuration(i.durationSec)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {data.truncated ? (
            <p className="border-t border-gray-100 px-4 py-2 text-xs text-gray-500">แสดงเฉพาะ 500 รายการล่าสุด ใช้ตัวกรองเพื่อดูส่วนที่เหลือ</p>
          ) : null}
        </Panel>
      )}
    </div>
  );
}
