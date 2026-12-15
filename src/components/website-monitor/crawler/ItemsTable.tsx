"use client";

import { useState } from "react";
import { ImageOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { CrawlerItemRow, CrawlerTab } from "@/lib/website-monitor/links/crawler-types";
import { WM_HELP } from "../column-help";
import type { CrawlerQuery } from "./crawler-query";
import { ExtLink, IssueChips, NumCell, ScopeChip, StatusBadge, TableHead, TableShell, fmtN, splitUrl, type Column } from "./crawler-shared";

const HL = WM_HELP.crawlerLinks;
const HI = WM_HELP.crawlerImages;

const LINK_COLUMNS: Column[] = [
  { label: "Target", sort: "url", help: HL.target },
  { label: "Status", sort: "status", help: HL.status },
  { label: "Source pages", sort: "sources", num: true, help: HL.sources },
  { label: "Empty anchors", num: true, help: HL.emptyAnchors },
  { label: "Issues", help: HL.issues },
  { label: "", className: "w-px" },
];

const IMAGE_COLUMNS: Column[] = [
  { label: "", className: "w-px" },
  { label: "Image", sort: "url", help: HI.image },
  { label: "Status", sort: "status", help: HI.status },
  { label: "Source pages", sort: "sources", num: true, help: HI.sources },
  { label: "Alt", help: HI.alt },
  { label: "Dimensions", help: HI.dimensions },
  { label: "Srcset", help: HI.srcset },
  { label: "Issues", help: HI.issues },
  { label: "", className: "w-px" },
];

/** Small lazy thumbnail in a fixed box; the picture is hidden when it fails to load. */
function Thumb({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-lg bg-gray-100">
      {failed ? (
        <ImageOff className="h-4 w-4 text-gray-400" aria-hidden />
      ) : (
        <img
          src={url}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      )}
    </div>
  );
}

/** "ครบ", "ขาด n", or a dash when the scan did not record the flags of the image. */
function FlagCell({ known, missing }: { known: boolean; missing: number }) {
  if (!known) return <td className="text-gray-400">–</td>;
  if (missing === 0) return <td className="whitespace-nowrap text-emerald-700">ครบ</td>;
  return <td className="whitespace-nowrap font-medium text-red-700">ขาด {fmtN(missing)}</td>;
}

function TargetCell({ row }: { row: CrawlerItemRow }) {
  const { host, path } = splitUrl(row.url);
  return (
    <div className="min-w-[220px] max-w-[380px]">
      <ExtLink url={row.url} className="block truncate font-medium text-brand-navy">{row.internal ? path : row.url}</ExtLink>
      <div className="mt-0.5 flex items-center gap-1.5">
        <ScopeChip internal={row.internal} />
        {host ? <span className="truncate text-[11px] text-gray-400">{host}</span> : null}
      </div>
    </div>
  );
}

export default function ItemsTable({ tab, rows, query, busy, onSort, onShowSources }: {
  tab: Exclude<CrawlerTab, "pages">;
  rows: CrawlerItemRow[];
  query: CrawlerQuery;
  busy: boolean;
  onSort: (column: string) => void;
  onShowSources: (row: CrawlerItemRow) => void;
}) {
  const images = tab === "images";
  const sourcesBtn = (r: CrawlerItemRow) => (
    <td className="whitespace-nowrap">
      <Button type="button" variant="outline" size="sm" onClick={() => onShowSources(r)} disabled={r.sources.length === 0}>
        หน้าที่ลิงก์มา
      </Button>
    </td>
  );
  return (
    <TableShell busy={busy}>
      <table className="tbl">
        <TableHead tab={tab} columns={images ? IMAGE_COLUMNS : LINK_COLUMNS} query={query} onSort={onSort} />
        <tbody>
          {rows.map((r) => (
            <tr key={r.url}>
              {images ? <td><Thumb url={r.url} /></td> : null}
              <td><TargetCell row={r} /></td>
              <td className="whitespace-nowrap">
                <StatusBadge httpStatus={r.httpStatus} error={r.error} redirectUrl={r.redirectUrl} emptyLabel="ยังไม่ได้ตรวจ" />
              </td>
              <NumCell n={r.sourcePages} />
              {images ? (
                <>
                  <FlagCell known={r.flagsKnown} missing={r.noAlt} />
                  <FlagCell known={r.flagsKnown} missing={r.noDimensions} />
                  <FlagCell known={r.flagsKnown} missing={r.noSrcset} />
                </>
              ) : (
                <td className={cn("num", r.emptyAnchors > 0 ? "font-medium text-red-700" : "text-gray-400")}>{fmtN(r.emptyAnchors)}</td>
              )}
              <td className="min-w-[230px] max-w-[300px]"><IssueChips tab={tab} issues={r.issues} /></td>
              {sourcesBtn(r)}
            </tr>
          ))}
        </tbody>
      </table>
    </TableShell>
  );
}
