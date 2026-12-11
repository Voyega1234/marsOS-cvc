"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip, Segmented } from "@/components/ds";
import { AUDIT_RULE_BY_ID, type AuditIssueListResponse } from "@/lib/website-monitor/links/audit-types";
import { API, LoadError, LoadingBlock, fmtDate, useApiData } from "../shared";
import { fmtNum, ScrollTable } from "./audit-shared";

type State = "open" | "resolved";

/**
 * The fix text of one rule and the list of URLs that have the issue (50 per page, open / resolved).
 * Mount it only while the row is open; it fetches on mount. Give it key={rule}.
 */
export default function IssueDetail({ monitorId, rule }: { monitorId: string; rule: string }) {
  const [state, setState] = useState<State>("open");
  const [page, setPage] = useState(1);
  const def = AUDIT_RULE_BY_ID[rule];
  const url = `${API}/links/${monitorId}/audit/issues?rule=${encodeURIComponent(rule)}&state=${state}&page=${page}`;
  const list = useApiData<AuditIssueListResponse>(url);
  const data = list.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / Math.max(1, data.pageSize))) : 1;

  return (
    <div className="space-y-3">
      {def ? (
        <p className="rounded-2xl bg-brand-mist/60 px-3 py-2 text-sm text-brand-navy">
          <span className="font-semibold">วิธีแก้ </span>{def.fix}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented<State>
          size="sm"
          ariaLabel="สถานะ"
          value={state}
          onChange={(v) => { setState(v); setPage(1); }}
          options={[{ value: "open", label: "ยังมีปัญหา" }, { value: "resolved", label: "แก้แล้ว" }]}
        />
        {data ? <span className="text-xs text-gray-500">{fmtNum(data.total)} URL</span> : null}
      </div>

      {list.loading && !data ? (
        <LoadingBlock />
      ) : list.error && !data ? (
        <LoadError message={list.error} onRetry={() => void list.reload()} />
      ) : data && data.items.length === 0 ? (
        <p className="py-4 text-center text-sm text-gray-500">{state === "open" ? "ไม่มี URL ที่ยังมีปัญหานี้" : "ยังไม่มี URL ที่แก้แล้ว"}</p>
      ) : data ? (
        <>
          <ScrollTable>
            <table className="tbl tbl-sm">
              <thead>
                <tr>
                  <th>URL</th>
                  <th>รายละเอียด</th>
                  <th>{state === "open" ? "พบครั้งแรก" : "แก้เมื่อ"}</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((it) => (
                  <tr key={it.url}>
                    <td className="max-w-[360px]">
                      <a href={it.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-start gap-1 break-all text-brand-blue hover:underline">
                        <span>{it.url}</span>
                        <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
                      </a>
                      {it.isNew ? <Chip tone="info" className="ml-2 align-middle">ใหม่</Chip> : null}
                    </td>
                    <td className="max-w-[320px] break-all text-gray-600">{it.detail ?? "–"}</td>
                    <td className="whitespace-nowrap text-gray-600">
                      {state === "open" ? fmtDate(it.firstSeenAt) : (
                        <>
                          {fmtDate(it.resolvedAt)}
                          {it.resolvedHow ? <span className="ml-1 text-gray-500">({it.resolvedHow === "fixed" ? "แก้แล้ว" : "ไม่พบในรอบล่าสุด"})</span> : null}
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollTable>
          {pages > 1 ? (
            <div className="flex items-center justify-end gap-2 text-xs text-gray-500">
              <Button size="sm" variant="outline" disabled={page <= 1 || list.loading} onClick={() => setPage((p) => Math.max(1, p - 1))} aria-label="หน้าก่อนหน้า">
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="tabular-nums">หน้า {page} / {pages}</span>
              <Button size="sm" variant="outline" disabled={page >= pages || list.loading} onClick={() => setPage((p) => Math.min(pages, p + 1))} aria-label="หน้าถัดไป">
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
