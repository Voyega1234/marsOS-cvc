import type { ReactNode } from "react";
import { BarCell, BLUE } from "@/components/line-tracking/OverviewBlocks";
import { DeltaBadge } from "@/components/line-tracking/CompareFilter";
import { ResizableTable } from "@/components/line-tracking/ResizableTable";
import { SectionCard, EmptyRow } from "@/components/line-tracking/ui";
import { fmtMoney } from "@/lib/line-tracking/format";
import { conversionPercent } from "@/lib/line-tracking/funnelStages";
import { pageTableRows, type PageFunnelRow, type SourcePage } from "@/lib/line-tracking/sourcePage";

/** Which website page the LINE friends come from: the Lead CRM cell and the two page tables. */

const TH = "px-3 py-3 text-left font-semibold";
const TD = "px-3 py-3 text-sm text-gray-700";

const SOURCE_NOTE =
  "หน้า = หน้าที่กดปุ่ม LINE · lead ที่ระบบยังไม่มีข้อมูลหน้าที่กด จะนับตามหน้าแรกที่เข้าเว็บแทน";

/** The page as a link to it, with the website under it. `note` goes on the small line. */
export function SourcePageCell({ page, note }: { page: SourcePage; note?: string }) {
  const small = [page.host, note].filter(Boolean).join(" · ");
  return (
    <div className="min-w-0">
      {page.href ? (
        <a
          href={page.href}
          target="_blank"
          rel="noopener noreferrer"
          title={page.key}
          className="block truncate font-medium text-gray-900 hover:text-blue-600 hover:underline"
        >
          {page.label}
        </a>
      ) : (
        <span className="text-gray-500">{page.label}</span>
      )}
      {small && <div className="truncate text-xs text-gray-500" title={small}>{small}</div>}
    </div>
  );
}

/** "3 จาก 10 นับจากหน้าแรกที่เข้า": only when part of the row's leads has no pressed page. */
function entryNote(row: PageFunnelRow): string | undefined {
  if (row.entryLeads === 0) return undefined;
  return row.entryLeads === row.leads
    ? "นับจากหน้าแรกที่เข้า"
    : `${row.entryLeads.toLocaleString()} จาก ${row.leads.toLocaleString()} นับจากหน้าแรกที่เข้า`;
}

const share = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(0)}%` : "—");

/** The page with the most added friends. Undefined while no website page has any. */
const topPageKey = (rows: PageFunnelRow[]) => rows.find((r) => r.page.host !== null && r.leads > 0)?.page.key;

function TopMark() {
  return <span className="mr-1 shrink-0" title="หน้าที่คนเพิ่มเพื่อนมากที่สุด">⭐</span>;
}

/**
 * Overview: the pages that bring the most LINE friends. Without `currency` (the Lead / LINE /
 * CPA view, which has no closed sales) only the friends and their share are listed.
 */
export function TopPagesTable({ rows, currency, action }: { rows: PageFunnelRow[]; currency?: string; action?: ReactNode }) {
  // A page with presses or a sale of an earlier lead only says nothing about who was added here.
  const list = pageTableRows(rows.filter((r) => r.leads > 0 || (currency && r.revenue > 0)), null, 8).map((r) => r.cur);
  const total = list.reduce((n, r) => n + r.leads, 0);
  const maxLeads = Math.max(1, ...list.map((r) => r.leads));
  const maxClosed = Math.max(1, ...list.map((r) => r.purchases));
  const top = topPageKey(list);
  return (
    <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-100 px-5 py-4">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-gray-900">หน้าเว็บที่คนเพิ่มเพื่อนมากที่สุด</h2>
          <p className="mt-0.5 text-xs text-gray-500">{SOURCE_NOTE}</p>
        </div>
        {action}
      </div>
      <div className="overflow-x-auto">
        <ResizableTable storageKey={currency ? "lt-overview-pages" : "lt-overview-pages-lead"} className="min-w-full">
          <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className={`${TH} px-5`}>หน้าเว็บ</th>
              <th className={`${TH} ${currency ? "w-[24%]" : "w-[40%]"}`}>เพิ่มเพื่อน (Leads)</th>
              <th className={`${TH} text-right ${currency ? "" : "px-5"}`}>สัดส่วน</th>
              {currency && (
                <>
                  <th className={`${TH} w-[22%]`}>ปิดการขาย (Closed)</th>
                  <th className={`${TH} text-right`}>Close Rate</th>
                  <th className={`${TH} px-5 text-right`}>Sales</th>
                </>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {list.length === 0 && <EmptyRow colSpan={currency ? 6 : 3} text="ยังไม่มีคนเพิ่มเพื่อนในช่วงนี้" />}
            {list.map((r) => (
              <tr key={r.page.key} className="hover:bg-gray-50">
                <td className={`${TD} max-w-[320px] px-5`}>
                  <div className="flex items-start">
                    {top === r.page.key && <TopMark />}
                    <SourcePageCell page={r.page} note={entryNote(r)} />
                  </div>
                </td>
                <td className={TD}>
                  <BarCell value={r.leads} max={maxLeads} color={BLUE} />
                </td>
                <td className={`${TD} text-right tabular-nums text-gray-500 ${currency ? "" : "px-5"}`}>{share(r.leads, total)}</td>
                {currency && (
                  <>
                    <td className={TD}>
                      <BarCell value={r.purchases} max={maxClosed} color="var(--chart-navy)" />
                    </td>
                    <td className={`${TD} text-right tabular-nums text-gray-500`}>{share(r.purchases, r.leads)}</td>
                    <td className={`${TD} whitespace-nowrap px-5 text-right font-medium tabular-nums text-gray-900`}>
                      {fmtMoney(r.revenue, currency)}
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </ResizableTable>
      </div>
    </div>
  );
}

const NUM = "px-1.5 py-3 text-right text-sm tabular-nums";

/** The comparison period's value under the number. Nothing when no comparison is on. */
function Was({ cur, prev, text }: { cur: number; prev: number | undefined; text?: string }) {
  if (prev === undefined) return null;
  return (
    <div className="text-xs font-normal leading-tight text-gray-500">
      {text ?? prev.toLocaleString()} <DeltaBadge cur={cur} prev={prev} className="text-xs font-semibold" />
    </div>
  );
}

/** Marketing Funnel: button press to purchase per page, next to the channel table's columns. */
export function PageFunnelTable({
  rows,
  before,
  currency,
}: {
  rows: PageFunnelRow[];
  /** The comparison period. Null while no comparison is on. */
  before: PageFunnelRow[] | null;
  currency: string;
}) {
  const list = pageTableRows(rows, before, 20);
  const total = rows.reduce((n, r) => n + r.leads, 0);
  const top = topPageKey(rows);
  return (
    <SectionCard title="Funnel แยกตามหน้าเว็บ (หน้าไหนดึงคนมาเพิ่มเพื่อนได้มากที่สุด)">
      <p className="-mt-2 mb-3 text-xs text-gray-500">
        {SOURCE_NOTE} · CVR = ปิดการขาย ÷ เพิ่มเพื่อน
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] table-fixed border-separate border-spacing-0">
          <colgroup>
            <col className="w-[28%]" />
            {Array.from({ length: 9 }).map((_, i) => <col key={i} />)}
          </colgroup>
          <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className={TH}>หน้าเว็บ</th>
              <th className="px-1.5 py-3 text-right font-semibold">Click</th>
              <th className="px-1.5 py-3 text-right font-semibold">Add</th>
              <th className="px-1.5 py-3 text-right font-semibold" title="สัดส่วนจากคนเพิ่มเพื่อนทั้งหมดในช่วงนี้">% Add</th>
              <th className="px-1.5 py-3 text-right font-semibold">Chat</th>
              <th className="px-1.5 py-3 text-right font-semibold">Quality</th>
              <th className="px-1.5 py-3 text-right font-semibold">Offer</th>
              <th className="px-1.5 py-3 text-right font-semibold">Closed</th>
              <th className="px-1.5 py-3 text-right font-semibold">CVR</th>
              <th className="px-3 py-3 text-right font-semibold">Sales</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {list.length === 0 && <EmptyRow colSpan={10} text="ยังไม่มีข้อมูลในช่วงนี้" />}
            {list.map(({ cur: r, prev: p }) => {
              const rate = conversionPercent(r.purchases, r.leads);
              const best = top === r.page.key;
              return (
                <tr key={r.page.key} className={`hover:bg-gray-50 ${best ? "bg-blue-50/60" : ""}`}>
                  <td className="px-3 py-3 text-sm">
                    <div className="flex items-start">
                      {best && <TopMark />}
                      <SourcePageCell page={r.page} note={entryNote(r)} />
                    </div>
                  </td>
                  <td className={`${NUM} text-gray-500`}>{r.btnClicks.toLocaleString()}<Was cur={r.btnClicks} prev={p?.btnClicks} /></td>
                  <td className={`${NUM} font-medium text-gray-900`}>{r.leads.toLocaleString()}<Was cur={r.leads} prev={p?.leads} /></td>
                  <td className={`${NUM} text-gray-500`}>{share(r.leads, total)}</td>
                  <td className={NUM}>{r.contacted.toLocaleString()}<Was cur={r.contacted} prev={p?.contacted} /></td>
                  <td className={NUM}>{r.qualified.toLocaleString()}<Was cur={r.qualified} prev={p?.qualified} /></td>
                  <td className={NUM}>{r.quoted.toLocaleString()}<Was cur={r.quoted} prev={p?.quoted} /></td>
                  <td className={`${NUM} font-medium text-gray-900`}>{r.purchases.toLocaleString()}<Was cur={r.purchases} prev={p?.purchases} /></td>
                  <td className={`${NUM} text-gray-500`}>{rate ? `${rate.toFixed(2)}%` : "—"}</td>
                  <td className="px-3 py-3 text-right text-sm font-medium tabular-nums text-gray-900">
                    {fmtMoney(r.revenue, currency)}
                    <Was cur={r.revenue} prev={p?.revenue} text={fmtMoney(p?.revenue ?? 0, currency)} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
}
