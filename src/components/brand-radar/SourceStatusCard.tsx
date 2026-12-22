"use client";

/**
 * Brand Radar — "how the AI used each website as a source": Cited next to Found but not cited, per website.
 * Shown on the Overview under the Top Competitors / Sources tables and on the AI Responses tab; both read the same
 * `sourceStatus` block of the answers feed, so the numbers follow the report-wide filters and nothing else.
 * Presentation only: filtering and sorting here work on the rows already loaded.
 */
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip, Panel, Segmented } from "@/components/ds";
import type { SourceStatusDTO, SourceStatusRow } from "@/lib/brand-radar/types";
import { BrandLogo, domainFavicon } from "./BrandLogo";
import { ColumnHelp } from "./ColumnHelp";
import type { ColumnHelpKey } from "./column-help";
import { fmtNum, providerShort, type TabId } from "./shared";

export type SourceStatusFilter = "all" | "cited" | "found";
export type SourceStatusColumn = "domain" | "cited" | "found";
/** `column: null` = the order the list arrives in (most cited first), or most found first under the Found filter */
export interface SourceStatusSort { column: SourceStatusColumn | null; dir: "asc" | "desc" }

/** First press sorts a number high to low (a name A to Z), the second press turns it round, the third goes back to the default order. */
export function nextSourceStatusSort(current: SourceStatusSort, column: SourceStatusColumn): SourceStatusSort {
  const natural: "asc" | "desc" = column === "domain" ? "asc" : "desc";
  if (current.column !== column) return { column, dir: natural };
  if (current.dir === natural) return { column, dir: natural === "asc" ? "desc" : "asc" };
  return { column: null, dir: "desc" };
}

/** The rows of one status, in the chosen order. Does not change `rows`. */
export function sourceStatusRows(rows: readonly SourceStatusRow[], filter: SourceStatusFilter, sort: SourceStatusSort): SourceStatusRow[] {
  const kept = rows.filter((r) => (filter === "cited" ? r.cited > 0 : filter === "found" ? r.foundOnly > 0 : true));
  const byName = (a: SourceStatusRow, b: SourceStatusRow) => a.domain.localeCompare(b.domain);
  if (sort.column === null) {
    // the Found filter is about the websites read without being cited, so it leads with them
    return filter === "found" ? kept.sort((a, b) => b.foundOnly - a.foundOnly || b.cited - a.cited || byName(a, b)) : kept;
  }
  const sign = sort.dir === "asc" ? 1 : -1;
  if (sort.column === "domain") return kept.sort((a, b) => sign * byName(a, b));
  const key = sort.column === "cited" ? "cited" : "foundOnly";
  return kept.sort((a, b) => sign * (a[key] - b[key]) || byName(a, b));
}

const TH = "py-1.5 pr-3 font-medium";
const STICKY_HEAD = "sticky top-0 z-10 bg-white text-left text-xs text-gray-500 shadow-[0_1px_0_0_rgb(0_0_0/0.06)]";

function SortTh({ column, label, help, align = "end", className, sort, onSort }: {
  column: SourceStatusColumn;
  label: string;
  help: ColumnHelpKey;
  align?: "start" | "end";
  className?: string;
  sort: SourceStatusSort;
  onSort: (next: SourceStatusSort) => void;
}) {
  const on = sort.column === column;
  const Icon = !on ? ChevronsUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
  const order = column === "domain" ? (sort.dir === "asc" ? "A ถึง Z" : "Z ถึง A") : sort.dir === "asc" ? "น้อยไปมาก" : "มากไปน้อย";
  return (
    <th className={className} aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
      <ColumnHelp k={help} align={align}>
        <button
          type="button"
          onClick={() => onSort(nextSourceStatusSort(sort, column))}
          title={on ? `เรียงตาม ${label}: ${order}` : `กดเพื่อเรียงตาม ${label}`}
          className={`inline-flex items-center gap-1 rounded font-medium hover:text-brand-navy focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${on ? "text-brand-navy" : ""}`}
        >
          {label}
          <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
        </button>
      </ColumnHelp>
    </th>
  );
}

/** A count that opens the answers behind it when the page can show them; plain text otherwise. */
function CountCell({ n, label, onOpen }: { n: number; label: string; onOpen?: () => void }) {
  const body = <><span className="font-medium text-brand-navy">{fmtNum(n)}</span> <span className="hidden text-xs text-gray-500 sm:inline">คำตอบ</span></>;
  if (!onOpen) return body;
  return (
    <button
      type="button"
      onClick={onOpen}
      title={`ดูคำตอบที่ ${label}`}
      className="rounded px-1 underline decoration-dotted underline-offset-4 hover:bg-gray-100 hover:decoration-solid focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {body}
    </button>
  );
}

export function SourceStatusCard({ status, onGoTab, compact, onOpenSite }: {
  /** absent while an older backend answers: the card is left out */
  status: SourceStatusDTO | null | undefined;
  onGoTab?: (t: TabId) => void;
  /** a shorter list, for pages where this card is not the main content */
  compact?: boolean;
  /** show the answers behind a count; absent = the counts are plain text */
  onOpenSite?: (domain: string, status: "cited" | "found") => void;
}) {
  const [filter, setFilter] = useState<SourceStatusFilter>("all");
  const [sort, setSort] = useState<SourceStatusSort>({ column: null, dir: "desc" });
  const rows = useMemo(() => sourceStatusRows(status?.rows ?? [], filter, sort), [status, filter, sort]);
  if (!status) return null;

  const hasFound = status.withFound > 0;
  const whose = status.providers.map(providerShort).join(", ");
  return (
    <Panel
      title="สถานะการใช้เว็บเป็นแหล่งข้อมูล"
      subtitle="Cited = AI ใส่ลิงก์เว็บนี้ในคำตอบ · Found but not cited = AI เปิดอ่านเว็บนี้ตอนหาคำตอบ แต่ไม่ได้ใส่เป็นแหล่งอ้างอิงในคำตอบนั้น"
      actions={onGoTab ? <Button size="sm" variant="outline" onClick={() => onGoTab("citations")}>ดูทั้งหมด</Button> : undefined}
    >
      <div className="mb-3 max-w-full overflow-x-auto">
        <Segmented<SourceStatusFilter>
          size="sm"
          ariaLabel="กรองตามสถานะการใช้เว็บเป็นแหล่งข้อมูล"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "ทั้งหมด", count: status.counts.all },
            { value: "cited", label: "Cited", count: status.counts.cited },
            { value: "found", label: "Found but not cited", count: status.counts.foundOnly },
          ]}
        />
      </div>

      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-gray-500">
          {status.rows.length === 0 ? "ยังไม่มีข้อมูล"
            : filter === "found" ? (hasFound ? "ไม่มีเว็บที่ AI อ่านแล้วไม่ได้อ้างอิงในช่วงนี้" : "ยังไม่มีข้อมูลว่า AI เปิดอ่านเว็บไหนในช่วงนี้")
            : "ไม่มีเว็บในสถานะนี้"}
        </p>
      ) : (
        <div className={`${compact ? "max-h-80" : "max-h-[28rem]"} overflow-auto`}>
          {/* on a phone both number columns stay in view: narrower columns, no sideways scroll */}
          <table className="w-full text-sm sm:min-w-[460px]">
            <thead>
              <tr className={STICKY_HEAD}>
                <SortTh column="domain" label="เว็บไซต์" help="domain" align="start" className={TH} sort={sort} onSort={setSort} />
                <SortTh column="cited" label="Cited" help="citedDomainResponses" className="w-16 py-1.5 pr-3 text-right font-medium sm:w-28" sort={sort} onSort={setSort} />
                <SortTh column="found" label="Found but not cited" help="foundNotCited" className="w-28 py-1.5 text-right font-medium sm:w-44" sort={sort} onSort={setSort} />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const never = r.cited === 0 && r.foundOnly > 0;
                return (
                  <tr key={`${r.domain}-${r.ownerType}`} className={`border-t border-gray-100 ${r.ownerType === "own" ? "bg-emerald-50/60 dark:bg-emerald-500/10" : ""}`}>
                    <td className="py-2 pr-3">
                      <span className="flex min-w-0 flex-wrap items-center gap-2">
                        <BrandLogo name={r.domain} favicon={domainFavicon(r.domain)} size={20} rounded="rounded" />
                        <span className="min-w-0 max-w-[16rem] truncate text-gray-800" title={r.domain}>{r.domain}</span>
                        {r.ownerType === "own" ? <Chip tone="ok">เว็บเรา</Chip>
                          : r.ownerType === "competitor" ? <Chip tone="warn">{r.competitorName ? `คู่แข่ง: ${r.competitorName}` : "คู่แข่ง"}</Chip>
                          : null}
                        {never ? <Chip tone="info" title="AI เปิดอ่านเว็บนี้ แต่ยังไม่เคยอ้างอิงในช่วงที่เลือก">ยังไม่ถูกอ้างอิง</Chip> : null}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {r.cited > 0 ? <CountCell n={r.cited} label={`อ้างอิง ${r.domain}`} onOpen={onOpenSite ? () => onOpenSite(r.domain, "cited") : undefined} /> : <span className="text-gray-400">0</span>}
                    </td>
                    <td className="py-2 text-right tabular-nums">
                      {!hasFound ? <span className="text-gray-400" title="ช่วงนี้ยังไม่มีข้อมูลว่า AI เปิดอ่านเว็บไหน">-</span>
                        : r.foundOnly > 0 ? <CountCell n={r.foundOnly} label={`เปิดอ่าน ${r.domain} แต่ไม่อ้างอิง`} onOpen={onOpenSite ? () => onOpenSite(r.domain, "found") : undefined} />
                        : <span className="text-gray-400">0</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-2 text-xs text-gray-500">
        {hasFound
          ? `ตัวเลข Found but not cited นับจาก ${whose} ${fmtNum(status.withFound)} คำตอบ เพราะเป็น AI ที่บอกว่าเปิดอ่านหน้าไหนบ้าง ส่วน AI ตัวอื่นมีเฉพาะตัวเลข Cited`
          : "ช่วงนี้ยังไม่มีคำตอบที่บอกว่า AI เปิดอ่านหน้าไหนบ้าง (ตอนนี้มีคำตอบจาก ChatGPT, Claude, Grok, Perplexity และ DeepSeek ที่บอก โดยทุกตัวยกเว้น ChatGPT มีเฉพาะคำตอบที่สแกนใหม่) คอลัมน์ Found but not cited จึงยังว่าง"}
        {status.truncated ? ` · แสดงเฉพาะเว็บที่ถูกอ้างอิงมากที่สุดและเว็บที่ AI อ่านแต่ไม่อ้างอิงมากที่สุด${onGoTab ? ' ดูครบทุกเว็บได้ที่ปุ่ม "ดูทั้งหมด"' : ""}` : ""}
      </p>
    </Panel>
  );
}
