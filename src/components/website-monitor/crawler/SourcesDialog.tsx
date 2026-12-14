"use client";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { areaLabel } from "@/lib/website-monitor/links/labels";
import type { CrawlerItemRow } from "@/lib/website-monitor/links/crawler-types";
import { ExtLink, fmtN } from "./crawler-shared";

/** The pages that point at a link or an image (up to MAX_ITEM_SOURCES are stored). */
export default function SourcesDialog({ row, kind, onClose }: {
  row: CrawlerItemRow | null;
  kind: "links" | "images";
  onClose: () => void;
}) {
  const isImage = kind === "images";
  return (
    <Dialog open={row !== null} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-w-2xl">
        {row ? (
          <>
            <DialogHeader>
              <DialogTitle>{isImage ? "หน้าที่ใช้รูปนี้" : "หน้าที่ลิงก์มา"}</DialogTitle>
              <DialogDescription className="break-all text-left" title={row.url}>{row.url}</DialogDescription>
            </DialogHeader>
            {row.sourcePages > row.sources.length ? (
              <p className="text-sm text-gray-600">แสดง {fmtN(row.sources.length)} จาก {fmtN(row.sourcePages)} หน้า</p>
            ) : null}
            <ul className="max-h-[55vh] divide-y divide-gray-100 overflow-y-auto rounded-xl border border-gray-200">
              {row.sources.map((s, i) => (
                <li key={`${s.url}-${i}`} className="px-3 py-2.5 text-sm">
                  <ExtLink url={s.url} className="block break-all font-medium text-brand-blue">{s.url}</ExtLink>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-gray-500">
                    {!isImage ? <span>Anchor: {s.anchor ? `“${s.anchor}”` : "ไม่มีข้อความ"}</span> : null}
                    <span>ตำแหน่ง: {areaLabel(s.area)}</span>
                  </div>
                </li>
              ))}
              {row.sources.length === 0 ? <li className="px-3 py-4 text-sm text-gray-500">ไม่มีรายการหน้าที่บันทึกไว้</li> : null}
            </ul>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
