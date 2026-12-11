"use client";

import Link from "next/link";
import { Activity, Download, ExternalLink, ScanSearch } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ds";
import { AUDIT_EXPORT_TYPES, type AuditExportType, type AuditReportResponse } from "@/lib/website-monitor/links/audit-types";
import type { LinksMonitorResponse } from "@/lib/website-monitor/links/types";
import AuditCharts from "./audit/AuditCharts";
import { AuditStorageNotice } from "./audit/audit-shared";
import HealthSection from "./audit/HealthSection";
import IndexabilitySection from "./audit/IndexabilitySection";
import IssuesTable from "./audit/IssuesTable";
import LinksPanel from "./LinksPanel";
import { API, BackLink, LoadError, LoadingBlock, fmtDateTime, useApiData } from "./shared";

const EXPORT_LABEL: Record<AuditExportType, string> = {
  urls: "URL ทั้งหมด",
  issues: "ปัญหาทั้งหมด",
  "broken-links": "ลิงก์เสีย",
  "images-no-alt": "รูปที่ไม่มี alt",
};

/** Full Site Audit report of one site. Broken-link settings and the scan button live in the LinksPanel at the bottom. */
export default function AuditReportClient({ monitorId }: { monitorId: string }) {
  const site = useApiData<LinksMonitorResponse>(`${API}/links/${monitorId}?state=open`);
  const report = useApiData<AuditReportResponse>(`${API}/links/${monitorId}/audit`, 30_000);

  const monitor = site.data?.monitor ?? null;
  const title = monitor?.name ?? "Site Audit";
  const data = report.data;
  const run = data?.run ?? null;
  const summary = data?.summary ?? null;

  const back = <BackLink href="/website-monitor/links">← Site Audit ทั้งหมด</BackLink>;

  if (site.notFound || report.notFound) {
    return <div>{back}<Panel><EmptyState title="ไม่พบเว็บนี้" description="เว็บนี้อาจถูกลบไปแล้ว" /></Panel></div>;
  }
  if (report.storageMissing || (data && !data.storageReady)) {
    return <div>{back}<PageHeader eyebrow="Website Monitor · Site Audit" title={title} /><AuditStorageNotice /></div>;
  }

  const header = (
    <PageHeader
      eyebrow="Website Monitor · Site Audit"
      title={title}
      subtitle={
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {monitor ? (
            <a href={monitor.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 break-all text-brand-blue hover:underline">
              {monitor.url}<ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
            </a>
          ) : null}
          {run ? <span>audit ล่าสุด {fmtDateTime(run.finishedAt)}</span> : null}
        </div>
      }
      actions={
        <Link href={`/website-monitor/${monitorId}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
          <Activity className="mr-1.5 h-4 w-4" />หน้า Monitor
        </Link>
      }
    />
  );

  if ((report.loading && !data) || (site.loading && !site.data)) return <div>{back}{header}<LoadingBlock /></div>;
  if (!data) return <div>{back}{header}<LoadError message={report.error ?? "โหลดข้อมูลไม่สำเร็จ"} onRetry={() => void report.reload()} /></div>;

  return (
    <div className="space-y-5">
      <div>
        {back}
        {header}
      </div>

      {!run || !summary ? (
        <Panel>
          <EmptyState
            icon={<ScanSearch className="h-6 w-6" />}
            title="ยังไม่มีผล audit"
            description="เปิดการสแกนและกดสแกนตอนนี้ได้ที่ส่วนลิงก์เสียด้านล่างของหน้านี้ ผลจะขึ้นที่นี่เมื่อสแกนเสร็จ"
          />
        </Panel>
      ) : (
        <>
          {summary.truncated ? (
            <p className="rounded-2xl bg-amber-50 px-4 py-2.5 text-sm text-amber-700">
              เว็บมีหน้ามากกว่าจำนวนสูงสุดของการสแกน 1 รอบ จึงตรวจไม่ครบทุกหน้า ผลด้านล่างเป็นของหน้าที่ตรวจแล้วเท่านั้น
            </p>
          ) : null}

          <HealthSection run={run} previous={data.previous} history={data.history} />
          <IssuesTable monitorId={monitorId} rules={summary.rules} />
        </>
      )}

      <LinksPanel monitorId={monitorId} />

      {run && summary ? (
        <>
          <AuditCharts summary={summary} />
          <IndexabilitySection monitorId={monitorId} rules={summary.rules} />
          <Panel title="Export" subtitle="ดาวน์โหลดเป็นไฟล์ CSV">
            <div className="flex flex-wrap gap-2">
              {AUDIT_EXPORT_TYPES.map((t) => (
                <a
                  key={t}
                  href={`${API}/links/${monitorId}/audit/export?type=${t}`}
                  download
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  <Download className="mr-1.5 h-4 w-4" />{EXPORT_LABEL[t]}
                </a>
              ))}
            </div>
          </Panel>
        </>
      ) : null}
    </div>
  );
}
