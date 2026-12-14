"use client";

import type { CrawlerPageRow } from "@/lib/website-monitor/links/crawler-types";
import type { CrawlerQuery } from "./crawler-query";
import { Dash, IssueChips, NumCell, PathCell, StatusBadge, TableHead, TableShell, fmtN, type Column } from "./crawler-shared";

const COLUMNS: Column[] = [
  { label: "URL", sort: "url" },
  { label: "Status", sort: "status" },
  { label: "Response", sort: "ttfb", num: true, title: "เวลาที่เว็บเริ่มตอบ (ms)" },
  { label: "Words", sort: "words", num: true },
  { label: "SEO", sort: "issues" },
  { label: "Links", num: true, title: "ลิงก์ภายในเว็บ / ลิงก์ไปเว็บอื่นที่อยู่ในหน้านี้" },
  { label: "Images", num: true, title: "รูปทั้งหมด / รูปที่ไม่มี alt" },
  { label: "Depth", sort: "depth", num: true, title: "จำนวนคลิกจากหน้าแรก" },
  { label: "Inlinks", sort: "inlinks", num: true, title: "จำนวนหน้าที่ลิงก์มาหน้านี้" },
];

export default function PagesTable({ rows, query, busy, onSort }: {
  rows: CrawlerPageRow[];
  query: CrawlerQuery;
  busy: boolean;
  onSort: (column: string) => void;
}) {
  return (
    <TableShell busy={busy}>
      <table className="tbl">
        <TableHead tab="pages" columns={COLUMNS} query={query} onSort={onSort} />
        <tbody>
          {rows.map((r) => (
            <tr key={r.url}>
              <td><PathCell url={r.url} subtitle={r.title} /></td>
              <td className="whitespace-nowrap">
                <StatusBadge httpStatus={r.httpStatus} error={r.error} redirectUrl={r.redirectUrl} emptyLabel="ไม่ตอบ" />
              </td>
              <td className="num whitespace-nowrap">{r.ttfbMs === null ? <Dash /> : `${fmtN(r.ttfbMs)} ms`}</td>
              <NumCell n={r.words} />
              <td className="min-w-[250px] max-w-[320px]"><IssueChips tab="pages" issues={r.issues} /></td>
              <td className="num whitespace-nowrap">
                {r.linksIn === null && r.linksOut === null ? (
                  <Dash />
                ) : (
                  <>
                    {fmtN(r.linksIn)}
                    <span className="text-gray-400"> / </span>
                    <span title="ลิงก์ไปเว็บอื่น">{fmtN(r.linksOut)} ext</span>
                  </>
                )}
              </td>
              <td className="num whitespace-nowrap">
                {r.images === null ? (
                  <Dash />
                ) : (
                  <>
                    {fmtN(r.images)}
                    <span className="text-gray-400"> / </span>
                    <span className={r.imagesNoAlt > 0 ? "text-red-700" : "text-gray-500"} title="รูปที่ไม่มี alt">{fmtN(r.imagesNoAlt)} no alt</span>
                  </>
                )}
              </td>
              <td className="num">
                {r.depth < 0 ? <span title="ไม่มีลิงก์ที่พาไปถึงหน้านี้จากหน้าแรก" className="cursor-help text-gray-400">–</span> : fmtN(r.depth)}
              </td>
              <NumCell n={r.inlinks} />
            </tr>
          ))}
        </tbody>
      </table>
    </TableShell>
  );
}
