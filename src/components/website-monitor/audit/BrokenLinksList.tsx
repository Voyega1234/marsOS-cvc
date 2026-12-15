"use client";

import { Fragment, useState } from "react";
import { ChevronDown, ChevronRight, ClipboardCopy, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ds";
import { areaLabel, brokenAdvice, brokenCause, brokenStatusText } from "@/lib/website-monitor/links/labels";
import type { BrokenTargetDto } from "@/lib/website-monitor/links/types";
import { WM_HELP } from "../column-help";
import { HeadHelp } from "../HeadHelp";
import { issuesAsText } from "../LinksPanel";
import { fmtDateTime } from "../shared";
import { fmtNum, ScrollTable } from "./audit-shared";

const H = WM_HELP.broken;

/**
 * The broken links of one tab of the Issues card, shown under the pinned "Broken Links" row.
 * One line per broken URL with its status, cause and advice; a line opens to the pages that link to it.
 * mode "open" lists links that are still broken (with a copy button), mode "fixed" lists links that work again.
 */
export default function BrokenLinksList({ siteName, items, mode, total, caption }: {
  siteName: string;
  items: BrokenTargetDto[];
  mode: "open" | "fixed";
  /** The full number of entries when the server cut the list; absent = the list is complete. */
  total?: number;
  /** One line above the table: what the list covers when that is not plain from the tab. */
  caption?: string;
}) {
  const [open, setOpen] = useState<Set<string>>(new Set());

  function toggle(url: string) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(url)) next.delete(url);
      else next.add(url);
      return next;
    });
  }

  async function copyText() {
    try {
      await navigator.clipboard.writeText(issuesAsText(siteName, items));
      toast.success("คัดลอกรายการแล้ว");
    } catch {
      toast.error("คัดลอกไม่สำเร็จ");
    }
  }

  const cut = typeof total === "number" && total > items.length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-gray-500">
          {caption ? `${caption} · ` : ""}
          {cut ? `แสดง ${fmtNum(items.length)} จาก ${fmtNum(total)} ลิงก์` : `${fmtNum(items.length)} ลิงก์`}
        </p>
        {mode === "open" ? (
          <Button type="button" size="sm" variant="outline" disabled={!items.length} onClick={() => void copyText()}>
            <ClipboardCopy className="mr-1.5 h-4 w-4" />
            คัดลอกเป็นข้อความ
          </Button>
        ) : null}
      </div>

      {items.length === 0 ? (
        <p className="py-4 text-center text-sm text-gray-500">{mode === "open" ? "ไม่มี Broken Links ในรายการนี้" : "ยังไม่มี Broken Links ที่แก้แล้ว"}</p>
      ) : (
        <ScrollTable>
          <table className="tbl tbl-sm">
            <thead>
              <tr>
                <th className="w-8" aria-label="ขยาย" />
                <th><HeadHelp help={H.link} align="start">Broken Link</HeadHelp></th>
                <th><HeadHelp help={H.status} align="start">สถานะ</HeadHelp></th>
                <th className="num"><HeadHelp help={H.inlinks} align="end">หน้าที่ลิงก์มา</HeadHelp></th>
                <th><HeadHelp help={H.firstSeen} align="start">พบครั้งแรก</HeadHelp></th>
                <th><HeadHelp help={mode === "open" ? H.lastOk : H.resolved} align="end">{mode === "open" ? "เคยใช้ได้ล่าสุด" : "แก้เมื่อ"}</HeadHelp></th>
              </tr>
            </thead>
            <tbody>
              {items.map((t) => {
                const isOpen = open.has(t.targetUrl);
                return (
                  <Fragment key={t.targetUrl}>
                    <tr className="cursor-pointer align-top" onClick={() => toggle(t.targetUrl)}>
                      <td className="text-gray-400">
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          aria-label={isOpen ? "ซ่อนหน้าที่ลิงก์มา" : "ดูหน้าที่ลิงก์มา"}
                          onClick={(e) => { e.stopPropagation(); toggle(t.targetUrl); }}
                        >
                          {isOpen ? <ChevronDown className="h-4 w-4" aria-hidden /> : <ChevronRight className="h-4 w-4" aria-hidden />}
                        </button>
                      </td>
                      <td className="max-w-[420px]">
                        <a
                          href={t.targetUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-start gap-1 break-all text-brand-blue hover:underline"
                        >
                          <span>{t.targetUrl}</span>
                          <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
                        </a>
                        {t.isNew ? <Chip tone="info" className="ml-2 align-middle">ใหม่</Chip> : null}
                        <span className="mt-0.5 block text-xs text-gray-500">สาเหตุ: {brokenCause(t.httpStatus, t.error)}</span>
                        <span className="mt-0.5 block text-xs text-gray-500">แนะนำให้ทำ: {brokenAdvice(t.httpStatus, t.error)}</span>
                      </td>
                      <td><Chip tone={mode === "open" ? "bad" : "muted"}>{brokenStatusText(t.httpStatus, t.error)}</Chip></td>
                      <td className="num">{fmtNum(t.inlinkCount)}</td>
                      <td className="whitespace-nowrap text-gray-600">{fmtDateTime(t.firstSeenAt)}</td>
                      <td className="whitespace-nowrap text-gray-600">
                        {mode === "open" ? (t.lastOkAt ? fmtDateTime(t.lastOkAt) : "ไม่เคยพบว่าใช้ได้") : fmtDateTime(t.resolvedAt)}
                      </td>
                    </tr>
                    {isOpen ? (
                      <tr>
                        <td />
                        <td colSpan={5}>
                          {t.sources.length === 0 ? (
                            <p className="text-xs text-gray-500">{areaLabel("none")}</p>
                          ) : (
                            <ul className="grid gap-1.5 text-xs">
                              {t.sources.map((s) => (
                                <li key={`${s.url}|${s.anchor ?? ""}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                                  <a href={s.url} target="_blank" rel="noopener noreferrer" className="break-all text-brand-blue hover:underline">{s.url}</a>
                                  {s.anchor ? <span className="text-gray-600">&ldquo;{s.anchor}&rdquo;</span> : null}
                                  <Chip tone="muted">{areaLabel(s.area)}</Chip>
                                </li>
                              ))}
                              {t.inlinkCount > t.sources.length ? <li className="text-gray-500">และอีก {fmtNum(t.inlinkCount - t.sources.length)} หน้า</li> : null}
                            </ul>
                          )}
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </ScrollTable>
      )}
    </div>
  );
}
