"use client";

import { useState, type ReactNode } from "react";
import { Chip } from "@/components/ds";
import GscTable, { type GscTableColumn } from "@/components/upload-article/report/GscTable";
import { GscBucketPanel, GscKpiRow, GscTrendPanel } from "@/components/upload-article/report/GscCharts";
import type {
  CannibalRow, GscDimensionRow, GscMetric, GscPageRow, GscQueryRow, LowCtrRow, StrikingDistanceRow, UploadedArticleReportRow,
} from "@/lib/upload-article/gsc-report";
import type { GscData } from "@/lib/mars-report/collect/gsc";
import type { SectionProps } from "./types";

const TOP = 20;
const TOP_SMALL = 10;

const fmtNum = (n: number) => Math.round(n).toLocaleString();
const fmtCtr = (n: number) => `${(n * 100).toFixed(2)}%`;
const fmtPos = (n: number) => (n ? n.toFixed(1) : "—");

function ChangeCell({ current, prev, isNew, isLost }: { current: number; prev: number; isNew?: boolean; isLost?: boolean }) {
  if (isNew) return <Chip tone="info">ใหม่</Chip>;
  if (isLost) return <Chip tone="bad">หาย</Chip>;
  const diff = current - prev;
  if (diff === 0) return <span className="text-gray-400">—</span>;
  return <span className={diff > 0 ? "text-emerald-600" : "text-red-500"}>{diff > 0 ? "+" : ""}{fmtNum(diff)}</span>;
}

/** The four Search Console numbers, same labels and formats as the report page */
function metricColumns<T extends GscMetric>(): GscTableColumn<T>[] {
  return [
    { key: "clicks", label: "คลิก", align: "right", sortValue: (r) => r.clicks, render: (r) => fmtNum(r.clicks) },
    { key: "impressions", label: "การแสดงผล", align: "right", sortValue: (r) => r.impressions, render: (r) => fmtNum(r.impressions) },
    { key: "ctr", label: "CTR", align: "right", sortValue: (r) => r.ctr, render: (r) => fmtCtr(r.ctr) },
    { key: "position", label: "อันดับ", align: "right", sortValue: (r) => r.position, render: (r) => fmtPos(r.position) },
  ];
}

const QUERY_COLS: GscTableColumn<GscQueryRow>[] = [
  { key: "query", label: "คำค้นหา", sortValue: (r) => r.query, render: (r) => <span className="font-medium text-brand-navy">{r.query}</span> },
  ...metricColumns<GscQueryRow>(),
  { key: "change", label: "เปลี่ยนแปลง (คลิก)", align: "right", sortValue: (r) => r.changeClicks, render: (r) => <ChangeCell current={r.clicks} prev={r.prevClicks} isNew={r.isNew} isLost={r.isLost} /> },
];

const PAGE_COLS: GscTableColumn<GscPageRow>[] = [
  { key: "page", label: "หน้าเว็บ", sortValue: (r) => r.page, render: (r) => <a href={r.page} target="_blank" rel="noreferrer" className="text-brand-blue block min-w-[11rem] font-mono text-[11px] hover:underline break-all">{r.page}</a> },
  ...metricColumns<GscPageRow>(),
  { key: "change", label: "เปลี่ยนแปลง (คลิก)", align: "right", sortValue: (r) => r.changeClicks, render: (r) => <ChangeCell current={r.clicks} prev={r.prevClicks} isNew={r.isNew} isLost={r.isLost} /> },
];

const ARTICLE_COLS: GscTableColumn<UploadedArticleReportRow>[] = [
  { key: "title", label: "บทความ", sortValue: (r) => r.title, render: (r) => (
    <div>
      <p className="font-medium text-brand-navy">{r.title}</p>
      <a href={r.url} target="_blank" rel="noreferrer" className="text-brand-blue block min-w-[11rem] font-mono text-[10px] hover:underline break-all">{r.url}</a>
    </div>
  ) },
  { key: "pushedAt", label: "เผยแพร่เมื่อ", sortValue: (r) => r.pushedAt ?? "", render: (r) => (r.pushedAt ? new Date(r.pushedAt).toLocaleDateString("th-TH-u-ca-gregory", { timeZone: "Asia/Bangkok" }) : "—") },
  ...metricColumns<UploadedArticleReportRow>(),
  { key: "change", label: "เปลี่ยนแปลง (คลิก)", align: "right", sortValue: (r) => r.changeClicks, render: (r) => <ChangeCell current={r.clicks} prev={r.prevClicks} /> },
];

const STRIKING_COLS: GscTableColumn<StrikingDistanceRow>[] = [
  { key: "query", label: "คำค้นหา", sortValue: (r) => r.query },
  { key: "position", label: "อันดับ", align: "right", sortValue: (r) => r.position, render: (r) => fmtPos(r.position) },
  { key: "impressions", label: "การแสดงผล", align: "right", sortValue: (r) => r.impressions, render: (r) => fmtNum(r.impressions) },
  { key: "clicks", label: "คลิก", align: "right", sortValue: (r) => r.clicks, render: (r) => fmtNum(r.clicks) },
  { key: "ctr", label: "CTR", align: "right", sortValue: (r) => r.ctr, render: (r) => fmtCtr(r.ctr) },
];

const LOW_CTR_COLS: GscTableColumn<LowCtrRow>[] = [
  { key: "query", label: "คำค้นหา", sortValue: (r) => r.query },
  { key: "impressions", label: "การแสดงผล", align: "right", sortValue: (r) => r.impressions, render: (r) => fmtNum(r.impressions) },
  { key: "ctr", label: "CTR", align: "right", sortValue: (r) => r.ctr, render: (r) => fmtCtr(r.ctr) },
  { key: "bucketAvgCtr", label: "CTR เฉลี่ยของช่วงอันดับ", align: "right", sortValue: (r) => r.bucketAvgCtr, render: (r) => fmtCtr(r.bucketAvgCtr) },
  { key: "position", label: "อันดับ", align: "right", sortValue: (r) => r.position, render: (r) => fmtPos(r.position) },
];

const CANNIBAL_COLS: GscTableColumn<CannibalRow>[] = [
  { key: "query", label: "คำค้นหา", sortValue: (r) => r.query, render: (r) => <span className="font-medium text-brand-navy">{r.query}</span> },
  { key: "pages", label: "จำนวนหน้าที่แข่งกัน", align: "right", sortValue: (r) => r.pages.length },
  { key: "impressions", label: "การแสดงผลรวม", align: "right", sortValue: (r) => r.totalImpressions, render: (r) => fmtNum(r.totalImpressions) },
  { key: "clicks", label: "คลิกรวม", align: "right", sortValue: (r) => r.totalClicks, render: (r) => fmtNum(r.totalClicks) },
];

function dimensionColumns(label: string): GscTableColumn<GscDimensionRow & { name?: string }>[] {
  return [
    { key: "label", label, sortValue: (r) => r.name ?? r.label, render: (r) => <span className="font-medium text-brand-navy">{r.name ?? r.label}</span> },
    ...metricColumns<GscDimensionRow & { name?: string }>(),
  ];
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="section-label mb-2">{title}</p>
      {children}
    </div>
  );
}

/** The four totals and the trend: the metric toggle is state of this block only */
function KpiTrend({ data }: { data: GscData }) {
  const [metric, setMetric] = useState<"clicks" | "impressions">("clicks");
  const line = (rows: GscData["daily"]) => rows.map((d) => ({ date: d.date, value: d[metric] }));
  return (
    <div className="space-y-4">
      <GscKpiRow overview={data.overview} />
      <GscTrendPanel current={line(data.daily)} previous={line(data.dailyPrev)} metric={metric} onMetricChange={setMetric} />
    </div>
  );
}

/** "20 อันดับแรกจาก 134" when the list is cut, nothing when all rows are shown */
const cut = (title: string, shown: number, all: number) => (all > shown ? `${title} (${shown} อันดับแรก)` : title);

export default function GscSection({ result, block }: SectionProps<GscData>) {
  const data = result.data;
  if (!data) return null;
  switch (block) {
    case "kpi-trend": return <KpiTrend data={data} />;
    case "buckets": return <GscBucketPanel buckets={data.positionBuckets} />;
    case "queries":
      return (
        <Block title={cut("คำค้นหา", TOP, data.queries.length)}>
          <GscTable rows={data.queries.slice(0, TOP)} columns={QUERY_COLS} rowKey={(r) => r.query} />
        </Block>
      );
    case "pages":
      return (
        <Block title={cut("หน้าเว็บ", TOP, data.pages.length)}>
          <GscTable rows={data.pages.slice(0, TOP)} columns={PAGE_COLS} rowKey={(r) => r.page} />
        </Block>
      );
    case "articles":
      return (
        <Block title={cut("บทความที่อัปโหลด", TOP, data.uploadedArticles.length)}>
          <GscTable rows={data.uploadedArticles.slice(0, TOP)} columns={ARTICLE_COLS} rowKey={(r) => r.id} />
        </Block>
      );
    case "striking":
      return (
        <Block title="Striking Distance — อันดับ 4-20 ที่ผลักขึ้นหน้าแรกได้ (เรียงตามการแสดงผล)">
          <GscTable rows={data.strikingDistance.slice(0, TOP_SMALL)} columns={STRIKING_COLS} rowKey={(r) => r.query} />
        </Block>
      );
    case "low-ctr":
      return (
        <Block title="CTR ต่ำกว่าที่ควร — การแสดงผล ≥ 100 และ CTR ต่ำกว่าครึ่งของค่าเฉลี่ยช่วงอันดับเดียวกัน">
          <GscTable rows={data.lowCtr.slice(0, TOP_SMALL)} columns={LOW_CTR_COLS} rowKey={(r) => r.query} />
        </Block>
      );
    case "cannibalization":
      return (
        <Block title="Cannibalization — คำค้นหาที่มีหลายหน้าแข่งกันเอง">
          <GscTable rows={data.cannibalization.slice(0, TOP_SMALL)} columns={CANNIBAL_COLS} rowKey={(r) => r.query} />
        </Block>
      );
    case "devices-countries":
      return (
        <div className="grid gap-4 lg:grid-cols-2">
          <Block title="อุปกรณ์">
            <GscTable rows={data.devices} columns={dimensionColumns("รายการ")} rowKey={(r) => r.label} />
          </Block>
          <Block title={cut("ประเทศ", TOP_SMALL, data.countries.length)}>
            <GscTable rows={data.countries.slice(0, TOP_SMALL)} columns={dimensionColumns("ประเทศ")} rowKey={(r) => r.label} />
          </Block>
        </div>
      );
    default: return null;
  }
}
