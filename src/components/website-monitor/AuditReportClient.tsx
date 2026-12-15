"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Activity, Download, ExternalLink, History, Radar, ScanSearch } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ds";
import { AUDIT_EXPORT_TYPES, AUDIT_RULE_BY_ID, type AuditExportType, type AuditReportResponse } from "@/lib/website-monitor/links/audit-types";
import { issueTabOf, type IssueTab } from "@/lib/website-monitor/links/issue-tabs";
import type { LinksMonitorResponse } from "@/lib/website-monitor/links/types";
import AuditCharts from "./audit/AuditCharts";
import AuditSkeleton from "./audit/AuditSkeleton";
import { AuditStorageNotice, scanIdParam } from "./audit/audit-shared";
import HealthSection from "./audit/HealthSection";
import IndexabilitySection from "./audit/IndexabilitySection";
import IssuesTable from "./audit/IssuesTable";
import RoundPicker from "./audit/RoundPicker";
import SectionNav, { scrollToSection } from "./audit/SectionNav";
import LinksPanel from "./LinksPanel";
import { API, BackLink, LoadError, fmtDateTime, useApiData } from "./shared";

const EXPORT_LABEL: Record<AuditExportType, string> = {
  urls: "URL ทั้งหมด",
  issues: "ปัญหาทั้งหมด",
  "broken-links": "Broken Links",
  "images-no-alt": "รูปที่ไม่มี alt",
};

/** The server refuses these two for an earlier round. */
const LATEST_ONLY_EXPORTS: AuditExportType[] = ["urls", "images-no-alt"];

const SEC_HEALTH = "audit-health";
const SEC_ISSUES = "audit-issues";
const SEC_CHARTS = "audit-charts";
const SEC_INDEXABILITY = "audit-indexability";
const SEC_SETUP = "audit-setup";
const SEC_EXPORT = "audit-export";

/**
 * Full Site Audit report of one site. The broken links are listed inside the Issues card; the LinksPanel draws only
 * its Set up card (schedule and the scan button) just before Export.
 * Query parameters: `scan=<scanId>` shows an earlier round; `issues=all|new|existing|fixed` opens the Issues card on
 * that tab and scrolls to it once the report is on the page (the link the Slack message uses); `rule=<rule id>` opens
 * that issue in the card and scrolls to it (the links of the SEO Health card of the Crawler page). Other values are ignored.
 */
export default function AuditReportClient({ monitorId }: { monitorId: string }) {
  // null = the latest round. The first value comes from ?scan= once the page is in the browser.
  const [scanId, setScanId] = useState<string | null>(null);
  const [scanReady, setScanReady] = useState(false);
  const [openRule, setOpenRule] = useState<string | null>(null);
  // The tab asked by ?issues= (null = none asked, the Issues card opens on "all").
  const [issuesTab, setIssuesTab] = useState<IssueTab | null>(null);
  // True when ?rule= named a known rule: the page scrolls to the Issues card, where that rule is open.
  const [ruleAsked, setRuleAsked] = useState(false);
  const scrolledToIssues = useRef(false);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const fromUrl = q.get("scan");
    setScanId(fromUrl ? fromUrl : null);
    setIssuesTab(issueTabOf(q.get("issues")));
    const rule = q.get("rule");
    if (rule && Object.prototype.hasOwnProperty.call(AUDIT_RULE_BY_ID, rule)) {
      setOpenRule(rule);
      setRuleAsked(true);
    }
    setScanReady(true);
  }, []);

  useEffect(() => {
    if (!scanReady) return;
    const u = new URL(window.location.href);
    if (scanId) u.searchParams.set("scan", scanId);
    else u.searchParams.delete("scan");
    const next = `${u.pathname}${u.search}${u.hash}`;
    if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      window.history.replaceState(window.history.state, "", next);
    }
  }, [scanId, scanReady]);

  const site = useApiData<LinksMonitorResponse>(`${API}/links/${monitorId}?state=open`);
  const report = useApiData<AuditReportResponse>(
    scanReady ? `${API}/links/${monitorId}/audit${scanId ? `?scanId=${encodeURIComponent(scanId)}` : ""}` : null,
    scanId === null ? 30_000 : undefined,
  );

  const monitor = site.data?.monitor ?? null;
  const title = monitor?.name ?? "Site Audit";
  const data = report.data;
  const run = data?.run ?? null;
  const summary = data?.summary ?? null;

  // The server answered the newest round (or an id it does not know) although an earlier one was asked: back to the latest.
  // Live data of the moment before the answer for a newly chosen round still lists that round, so it does not trigger this.
  const answeredLatest =
    !!data && !!scanId && data.isLatest && (data.run?.scanId === scanId || !data.runs.some((r) => r.scanId === scanId));
  useEffect(() => {
    if (answeredLatest) setScanId(null);
  }, [answeredLatest]);

  const earlier = !!data && !data.isLatest && !!scanId;
  const switching = report.loading && !!data;

  // ?issues=<tab> or ?rule=<id>: scroll to the Issues card once, when the report (and so the card) is on the page.
  const issuesOnPage = !!run && !!summary && !(site.loading && !site.data);
  useEffect(() => {
    if ((!issuesTab && !ruleAsked) || !issuesOnPage || scrolledToIssues.current) return;
    scrolledToIssues.current = true;
    const timer = window.setTimeout(() => scrollToSection(SEC_ISSUES), 150);
    return () => window.clearTimeout(timer);
  }, [issuesTab, ruleAsked, issuesOnPage]);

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
          {run ? <span>{earlier ? `รายงานรอบ ${fmtDateTime(run.finishedAt)}` : `audit ล่าสุด ${fmtDateTime(run.finishedAt)}`}</span> : null}
        </div>
      }
      actions={
        <>
          {data ? (
            <RoundPicker rounds={data.runs.map((r) => ({ id: r.scanId, at: r.finishedAt }))} value={scanId} onChange={setScanId} />
          ) : null}
          <Link href={`/website-monitor/crawler?site=${encodeURIComponent(monitorId)}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
            <Radar className="mr-1.5 h-4 w-4" />เปิด Crawler
          </Link>
          <Link href={`/website-monitor/${monitorId}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
            <Activity className="mr-1.5 h-4 w-4" />หน้า Monitor
          </Link>
        </>
      }
    />
  );

  if (!data && !report.error) return <div>{back}{header}<AuditSkeleton /></div>;
  if (!data) return <div>{back}{header}<LoadError message={report.error ?? "โหลดข้อมูลไม่สำเร็จ"} onRetry={() => void report.reload()} /></div>;
  if (site.loading && !site.data) return <div>{back}{header}<AuditSkeleton /></div>;

  const hasReport = !!run && !!summary;
  const navItems = [
    { id: SEC_HEALTH, label: "Health score" },
    { id: SEC_ISSUES, label: "ปัญหาที่พบ" },
    { id: SEC_CHARTS, label: "กราฟ" },
    { id: SEC_INDEXABILITY, label: "Indexability" },
    { id: SEC_SETUP, label: "Set up" },
    { id: SEC_EXPORT, label: "Export" },
  ];

  return (
    <div className="space-y-5" aria-busy={switching}>
      <div>
        {back}
        {header}
      </div>

      {hasReport ? <SectionNav items={navItems} /> : null}

      {earlier && run ? (
        <div role="status" className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-brand-blue/30 bg-brand-blue/5 px-4 py-3 text-sm text-brand-navy dark:border-brand-blue/40 dark:bg-brand-blue/10">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 font-semibold">
              <History className="h-4 w-4 shrink-0" aria-hidden />
              กำลังดูรายงานรอบ {fmtDateTime(run.finishedAt)} ซึ่งไม่ใช่รอบล่าสุด
            </p>
            <p className="mt-1 text-xs text-gray-600">
              ตัวเลขสรุปและกราฟเป็นตัวเลขจริงของรอบนั้น ส่วนรายการ URL สร้างใหม่จากวันที่พบปัญหาครั้งแรกและวันที่แก้แล้วของแต่ละรายการ
            </p>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => setScanId(null)}>กลับไปรอบล่าสุด</Button>
        </div>
      ) : null}

      <div className={switching ? "space-y-5 opacity-60 transition-opacity" : "space-y-5 transition-opacity"}>
        {!run || !summary ? (
          <Panel>
            <EmptyState
              icon={<ScanSearch className="h-6 w-6" />}
              title="ยังไม่มีผล audit"
              description="ยังไม่เคยสแกนเว็บนี้ เปิดการสแกนและกดสแกนตอนนี้ได้ที่การ์ด Set up ด้านล่างของหน้านี้ ผลจะขึ้นที่นี่เมื่อสแกนเสร็จ"
              action={<Button type="button" variant="outline" onClick={() => scrollToSection(SEC_SETUP)}>ไปที่ปุ่มสแกนตอนนี้</Button>}
            />
          </Panel>
        ) : (
          <>
            {summary.truncated ? (
              <p className="rounded-2xl bg-amber-50 px-4 py-2.5 text-sm text-amber-700">
                เว็บมีหน้ามากกว่าจำนวนสูงสุดของการสแกน 1 รอบ จึงตรวจไม่ครบทุกหน้า ผลด้านล่างเป็นของหน้าที่ตรวจแล้วเท่านั้น
              </p>
            ) : null}

            <section id={SEC_HEALTH} className="scroll-mt-20">
              <HealthSection run={run} previous={data.previous} history={data.history} />
            </section>
            <section id={SEC_ISSUES} className="scroll-mt-20">
              <IssuesTable
                monitorId={monitorId}
                rules={summary.rules}
                scanId={scanId}
                openRule={openRule}
                onOpenRuleChange={setOpenRule}
                initialTab={issuesTab}
                roundKey={run.scanId}
              />
            </section>
          </>
        )}

        {run && summary ? (
          <>
            <section id={SEC_CHARTS} className="scroll-mt-20">
              <AuditCharts summary={summary} />
            </section>
            <section id={SEC_INDEXABILITY} className="scroll-mt-20">
              <IndexabilitySection monitorId={monitorId} rules={summary.rules} scanId={scanId} />
            </section>
          </>
        ) : null}

        <section id={SEC_SETUP} className="scroll-mt-20">
          <LinksPanel monitorId={monitorId} part="setup" />
        </section>

        {run && summary ? (
          <>
            <section id={SEC_EXPORT} className="scroll-mt-20">
              <Panel title="Export" subtitle="ดาวน์โหลดเป็นไฟล์ CSV">
                <div className="flex flex-wrap gap-3">
                  {AUDIT_EXPORT_TYPES.map((t) =>
                    earlier && LATEST_ONLY_EXPORTS.includes(t) ? (
                      <div key={t} className="flex flex-col items-start gap-0.5">
                        <Button type="button" variant="outline" size="sm" disabled title="มีเฉพาะรอบล่าสุด">
                          <Download className="mr-1.5 h-4 w-4" />{EXPORT_LABEL[t]}
                        </Button>
                        <span className="text-[11px] text-gray-500">มีเฉพาะรอบล่าสุด</span>
                      </div>
                    ) : (
                      <a
                        key={t}
                        href={`${API}/links/${monitorId}/audit/export?type=${t}${scanIdParam(earlier ? scanId : null)}`}
                        download
                        className={buttonVariants({ variant: "outline", size: "sm" })}
                      >
                        <Download className="mr-1.5 h-4 w-4" />{EXPORT_LABEL[t]}
                      </a>
                    ),
                  )}
                </div>
              </Panel>
            </section>
          </>
        ) : null}
      </div>
    </div>
  );
}
