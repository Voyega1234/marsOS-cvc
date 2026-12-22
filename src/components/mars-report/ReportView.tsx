"use client";

import dynamic from "next/dynamic";
import NextImage from "next/image";
import { memo, type ComponentType, type ReactNode } from "react";
import { AlertTriangle, ArrowDownRight, ArrowUpRight, ExternalLink, Eye, Minus } from "lucide-react";
import { Chip, type ChipTone } from "@/components/ds";
import { SOURCES } from "@/lib/mars-report/sources";
import { OUTSIDE_NOTICE, compareLabel, createdLabel, labels, originLine, periodLabel, priorityLabel, reportTitle, sentence, sourceLabel, tableIn, unverifiedLine } from "@/lib/mars-report/text";
import { localId } from "@/lib/mars-report/blocks";
import { MARS_LOGO_SRC } from "@/lib/mars-report/export/brand";
import { buildSlides, type Slide } from "@/lib/mars-report/slides";
import type { AnalysisAction, DataTable, MarsReport, SourceId, Tone } from "@/lib/mars-report/types";
import { cn } from "@/lib/utils";
import { SourceIcon } from "./SourceIcon";
import type { SectionProps } from "./sections/types";

// The existing screens of each module, fed with the data of the report. The type of `data` belongs to its own source.
type SectionComponent = ComponentType<SectionProps<never>>;
const Loading = () => <div data-loading className="h-40 animate-pulse rounded-3xl bg-gray-100" />;
const LOAD = {
  "brand-radar": () => import("./sections/BrandRadarSection"),
  gsc: () => import("./sections/GscSection"),
  articles: () => import("./sections/ArticlesSection"),
  backlinks: () => import("./sections/BacklinksSection"),
  "website-monitor": () => import("./sections/WebsiteMonitorSection"),
  "local-seo": () => import("./sections/LocalSeoSection"),
  "line-tracking": () => import("./sections/LineTrackingSection"),
};
const SECTIONS: Record<SourceId, SectionComponent> = {
  "brand-radar": dynamic(() => import("./sections/BrandRadarSection"), { loading: Loading }) as SectionComponent,
  gsc: dynamic(() => import("./sections/GscSection"), { loading: Loading }) as SectionComponent,
  articles: dynamic(() => import("./sections/ArticlesSection"), { loading: Loading }) as SectionComponent,
  backlinks: dynamic(() => import("./sections/BacklinksSection"), { loading: Loading }) as SectionComponent,
  "website-monitor": dynamic(() => import("./sections/WebsiteMonitorSection"), { loading: Loading }) as SectionComponent,
  "local-seo": dynamic(() => import("./sections/LocalSeoSection"), { loading: Loading }) as SectionComponent,
  "line-tracking": dynamic(() => import("./sections/LineTrackingSection"), { loading: Loading }) as SectionComponent,
};

/** The code of the charts, fetched while the analysis is being written: text and charts then appear together */
export const preloadSections = (report: MarsReport) => Promise.allSettled(report.results.map((r) => LOAD[r.source]()));

export const APPENDIX_ROWS = 20;

const TONE: Record<Tone, { icon: typeof Minus; box: string; ink: string }> = {
  good: { icon: ArrowUpRight, box: "border-emerald-200 bg-emerald-50", ink: "text-emerald-700" },
  bad: { icon: ArrowDownRight, box: "border-red-200 bg-red-50", ink: "text-red-700" },
  neutral: { icon: Minus, box: "border-gray-200 bg-gray-50", ink: "text-gray-600" },
};
const PRIORITY_TONE: Record<AnalysisAction["priority"], ChipTone> = { high: "bad", medium: "warn", low: "muted" };
function Heading({ children }: { children: ReactNode }) {
  return <h2 className="text-lg font-semibold text-brand-navy">{children}</h2>;
}

function AppendixTable({ report, table: raw }: { report: MarsReport; table: DataTable }) {
  const table = tableIn(report, raw);
  const rows = table.rows.slice(0, APPENDIX_ROWS);
  const numeric = table.columns.map((_, i) => table.rows.some((r) => typeof r[i] === "number"));
  return (
    <div className="space-y-2">
      <h4 className="text-sm font-medium text-brand-navy">{table.title}</h4>
      <div className="overflow-x-auto rounded-2xl border border-white/80 bg-white/70 shadow-sm">
        <table className="tbl w-full text-xs">
          <thead><tr>{table.columns.map((c, i) => <th key={i} className={numeric[i] ? "num" : "text-left"}>{c}</th>)}</tr></thead>
          <tbody>
            {rows.map((r, y) => (
              <tr key={y}>{table.columns.map((_, i) => <td key={i} className={numeric[i] ? "num" : "max-w-md break-words"}>{typeof r[i] === "number" ? (r[i] as number).toLocaleString("en-US", { maximumFractionDigits: 2 }) : r[i] ?? "—"}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {table.rows.length > rows.length && <p className="text-xs text-gray-500">{sentence(report, `แสดง ${rows.length} จาก ${table.rows.length.toLocaleString("en-US")} แถว ครบทุกแถวในไฟล์ Google Sheet`)}</p>}
    </div>
  );
}

/** The MarsOS logo, top-right of the report and of each slide: the logo alone, no name. Also in the HTML file and the pictures. */
function MarsLogo({ size, className }: { size: number; className: string }) {
  return <NextImage src={MARS_LOGO_SRC} alt="MarsOS" width={size} height={size} unoptimized className={cn("shrink-0 object-contain", className)} />;
}

/** One slide: a thin header, the title, then the write-up and the module's own card side by side (or stacked for wide cards). */
function SlideFrame({ report, total, n, label, title, source, anchor, children }: { report: MarsReport; total: number; n: number; label: string; title: string; source?: SourceId; anchor?: string; children: ReactNode }) {
  return (
    <section id={anchor} data-slide className="report-slide scroll-mt-24 space-y-4 rounded-3xl border border-white/80 bg-white/60 p-5 shadow-sm md:p-8">
      <div className="flex items-center gap-2 border-b border-border pb-3 text-xs text-gray-500">
        {source && <SourceIcon source={source} className="size-4 text-brand-blue" />}
        <span className="font-medium text-gray-600">{label}</span>
        <span>· {report.subject}</span>
        <span className="ml-auto tabular-nums">{n} / {total}</span>
        <MarsLogo size={24} className="ml-2 size-6" />
      </div>
      <h2 className="text-lg font-semibold text-brand-navy md:text-xl">{title}</h2>
      {children}
    </section>
  );
}

function BlockSlide({ slide, report, total, first }: { slide: Extract<Slide, { kind: "block" }>; report: MarsReport; total: number; first: boolean }) {
  const { result, block, text, notes } = slide;
  const tr = labels(report);
  const meta = SOURCES[result.source];
  const Section = SECTIONS[result.source];
  const written = text !== null && (text.headline !== "" || text.lines.length > 0 || text.watch.length > 0);
  const side = written && block.layout === "side";
  const writeUp = written && text && (
    <div className="space-y-3">
      {text.headline && <p className="text-base font-semibold leading-relaxed text-brand-navy">{text.headline}</p>}
      {text.lines.length > 0 && (text.lines.length === 1
        ? <p className="text-sm leading-7 text-gray-700">{text.lines[0]}</p>
        : <ul className="list-disc space-y-1.5 pl-5 text-sm leading-7 text-gray-700">{text.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>)}
      {text.watch.length > 0 && (
        <div>
          <p className="flex items-center gap-2 text-sm font-medium text-brand-navy"><Eye aria-hidden className="size-4 text-brand-blue" />{tr("สิ่งที่ต้องติดตาม")}</p>
          <ul className="mt-1.5 list-disc space-y-1 pl-6 text-sm leading-6 text-gray-700">{text.watch.map((w, i) => <li key={i}>{w}</li>)}</ul>
        </div>
      )}
    </div>
  );
  return (
    <SlideFrame report={report} total={total} n={slide.n} label={meta.label} title={tr(block.title)} source={result.source} anchor={first ? `${report.id}-${result.source}` : undefined}>
      <div className={cn(side ? "grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" : "space-y-4")}>
        {writeUp}
        <div data-snapshot={block.id} className="min-w-0"><Section result={result as never} block={localId(block.id)} /></div>
      </div>
      {first && (
        <a href={meta.href} target="_blank" rel="noreferrer" data-export-hide className="inline-block text-xs text-brand-blue hover:underline">เปิดหน้า {meta.label}</a>
      )}
      {notes.length > 0 && <ul className="space-y-1 text-xs text-gray-500">{notes.map((n, i) => <li key={i}>{tr("หมายเหตุ")}: {sentence(report, n)}</li>)}</ul>}
    </SlideFrame>
  );
}

/** The report as a document. The same markup is the screen and the HTML file. */
export const ReportView = memo(function ReportView({ report }: { report: MarsReport }) {
  const a = report.analysis;
  const tr = labels(report);
  const slides = buildSlides(report);
  const total = slides.length;
  const tables = report.results.filter((r) => r.tables.some((t) => t.rows.length > 0));
  return (
    <article className="space-y-8">
      <header data-slide className="report-slide rounded-3xl border border-white/80 bg-white/70 p-5 shadow-sm backdrop-blur-xl md:p-8">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm font-medium text-brand-blue">{report.subject}</p>
            <h1 className="mt-1 max-w-3xl text-2xl font-semibold leading-snug text-brand-navy md:text-3xl">{reportTitle(report)}</h1>
          </div>
          <MarsLogo size={48} className="size-10 md:size-12" />
        </div>
        <dl className="mt-5 grid gap-x-8 gap-y-3 text-sm sm:grid-cols-3">
          <div><dt className="text-xs text-gray-500">{tr("ช่วงเวลา")}</dt><dd className="mt-0.5 font-medium text-brand-navy">{periodLabel(report)}</dd></div>
          <div><dt className="text-xs text-gray-500">{tr("เทียบกับ")}</dt><dd className="mt-0.5 font-medium text-brand-navy">{compareLabel(report)}</dd></div>
          <div><dt className="text-xs text-gray-500">{tr("สร้างเมื่อ")}</dt><dd className="mt-0.5 font-medium text-brand-navy">{createdLabel(report)}</dd></div>
        </dl>
        <nav aria-label={tr("หัวข้อในรายงาน")} className="mt-5 flex flex-wrap gap-1.5">
          {report.results.filter((r) => !report.hidden?.length || slides.some((s) => s.kind === "block" && s.source === r.source)).map((r) => (
            <a key={r.source} href={`#${report.id}-${r.source}`} className="flex items-center gap-1.5 rounded-full bg-accent px-3 py-1 text-xs font-medium text-accent-foreground"><SourceIcon source={r.source} className="size-3.5" />{SOURCES[r.source].label}</a>
          ))}
        </nav>
      </header>

      {slides.slice(1).map((slide) => {
        if (slide.kind === "summary") {
          return (
            <SlideFrame key="summary" report={report} total={total} n={slide.n} label={tr("สรุป")} title={tr("บทสรุปผู้บริหาร")}>
              <div className="max-w-3xl space-y-3">{slide.paragraphs.map((p, i) => <p key={i} className="text-[15px] leading-8 text-gray-700">{p}</p>)}</div>
            </SlideFrame>
          );
        }
        if (slide.kind === "highlights") {
          return (
            <SlideFrame key="highlights" report={report} total={total} n={slide.n} label={tr("สรุป")} title={tr("ประเด็นสำคัญ")}>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {slide.items.map((h, i) => {
                  const t = TONE[h.tone];
                  return (
                    <div key={i} className={cn("rounded-2xl border p-4", t.box)}>
                      <p className="flex items-start gap-2 text-sm font-semibold leading-6 text-brand-navy"><t.icon aria-hidden className={cn("mt-1 size-4 shrink-0", t.ink)} />{h.title}</p>
                      <p className="mt-1 pl-6 text-sm leading-6 text-gray-700">{h.detail}</p>
                    </div>
                  );
                })}
              </div>
            </SlideFrame>
          );
        }
        if (slide.kind === "block") {
          return <BlockSlide key={slide.block.id} slide={slide} report={report} total={total} first={slide.first} />;
        }
        if (slide.kind === "outside") {
          return (
            <SlideFrame key="outside" report={report} total={total} n={slide.n} label={tr("ข้อมูลภายนอก")} title={tr("ข้อมูลภายนอกที่เกี่ยวข้อง")}>
              <p className="text-xs leading-5 text-gray-500">{tr(OUTSIDE_NOTICE)}</p>
              <ul className="max-w-4xl divide-y divide-border">
                {slide.items.map((o, i) => (
                  <li key={i} className="py-4 first:pt-0 last:pb-0">
                    <p className="text-sm font-semibold leading-6 text-brand-navy">{o.title}</p>
                    <p className="mt-1 text-sm leading-7 text-gray-700">{o.detail}</p>
                    <a href={o.url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-brand-blue hover:underline">{o.site}<ExternalLink aria-hidden className="size-3" /></a>
                  </li>
                ))}
              </ul>
            </SlideFrame>
          );
        }
        if (slide.kind === "actions") {
          return (
            <SlideFrame key="actions" report={report} total={total} n={slide.n} label={tr("สรุป")} title={tr("สิ่งที่ควรทำต่อ")}>
              <div className="overflow-x-auto rounded-2xl border border-white/80 bg-white/70 shadow-sm">
                <table className="tbl w-full text-sm">
                  <thead><tr><th className="text-left">{tr("ความสำคัญ")}</th><th className="text-left">{tr("สิ่งที่ต้องทำ")}</th><th className="text-left">{tr("เหตุผล")}</th><th className="text-left">{tr("ข้อมูลจาก")}</th></tr></thead>
                  <tbody>
                    {slide.items.map((x, i) => (
                      <tr key={i} className="align-top">
                        <td><Chip tone={PRIORITY_TONE[x.priority]}>{priorityLabel(report, x.priority)}</Chip></td>
                        <td className="min-w-48 font-medium text-brand-navy">{x.title}</td>
                        <td className="min-w-64 leading-6 text-gray-700">{x.reason}</td>
                        <td className="whitespace-nowrap text-gray-600">{sourceLabel(x.source)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SlideFrame>
          );
        }
        return null;
      })}

      {a && a.unverified.length > 0 && (
        <p data-report-note className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-800">
          <AlertTriangle aria-hidden className="mt-1 size-4 shrink-0" />
          <span>{unverifiedLine(report)}</span>
        </p>
      )}

      {tables.length > 0 && (
        <details className="group border-t border-border pt-6">
          <summary className="cursor-pointer text-lg font-semibold text-brand-navy">{tr("ภาคผนวก: ตารางข้อมูล")}</summary>
          <div className="mt-4 space-y-6">
            {tables.map((r) => (
              <div key={r.source} className="space-y-4">
                <h3 className="text-base font-semibold text-brand-navy">{SOURCES[r.source].label}</h3>
                {r.tables.filter((t) => t.rows.length > 0).map((t) => <AppendixTable key={t.key} report={report} table={t} />)}
              </div>
            ))}
          </div>
        </details>
      )}

      <footer data-report-note className="border-t border-border pt-4 text-xs leading-6 text-gray-500">
        {originLine(report)}
      </footer>
    </article>
  );
});
