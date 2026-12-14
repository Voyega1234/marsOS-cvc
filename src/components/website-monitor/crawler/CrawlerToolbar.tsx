"use client";

import { Download } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { SearchPill } from "@/components/ds";
import { fmtN } from "./crawler-shared";

/** Search box, name of the active filter with the number of rows, and the CSV link. */
export function CrawlerToolbar({ search, onSearch, filterLabel, total, exportHref }: {
  search: string;
  onSearch: (v: string) => void;
  filterLabel: string;
  total: number;
  exportHref: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-gray-200/70 px-4 py-3">
      <SearchPill value={search} onChange={onSearch} placeholder="ค้นหา URL, title หรือข้อความ" className="w-full sm:w-72" />
      <div className="min-w-0 flex-1 text-sm text-gray-600">
        <span className="font-semibold text-brand-navy">{filterLabel}</span>
        <span className="ml-2 tabular-nums">{fmtN(total)} รายการ</span>
      </div>
      <a href={exportHref} download className={buttonVariants({ variant: "outline", size: "sm" })}>
        <Download className="mr-1.5 h-4 w-4" />Export CSV
      </a>
    </div>
  );
}

export function CrawlerPager({ page, pageSize, total, busy, onPage }: {
  page: number;
  pageSize: number;
  total: number;
  busy: boolean;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  return (
    <div className="flex items-center justify-between gap-2 border-t border-gray-200/70 px-4 py-3 text-sm">
      <Button type="button" variant="outline" size="sm" disabled={busy || page <= 1} onClick={() => onPage(page - 1)}>ก่อนหน้า</Button>
      <span className="tabular-nums text-gray-600">หน้า {fmtN(page)} จาก {fmtN(pages)}</span>
      <Button type="button" variant="outline" size="sm" disabled={busy || page >= pages} onClick={() => onPage(page + 1)}>ถัดไป</Button>
    </div>
  );
}
