"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip, Segmented } from "@/components/ds";
import { auditCauseOf } from "@/lib/website-monitor/links/audit-cause";
import { auditGuideOf } from "@/lib/website-monitor/links/audit-guide";
import { AUDIT_RULE_BY_ID, type AuditIssueListResponse } from "@/lib/website-monitor/links/audit-types";
import type { IssueTab } from "@/lib/website-monitor/links/issue-tabs";
import { WM_HELP } from "../column-help";
import { HeadHelp } from "../HeadHelp";
import { API, LoadError, LoadingBlock, fmtDate, useApiData } from "../shared";
import { fmtNum, scanIdParam, ScrollTable } from "./audit-shared";

const H = WM_HELP.issueDetail;

type State = "open" | "resolved";

const EMPTY_TEXT: Record<Exclude<IssueTab, "all">, string> = {
  new: "ไม่มี URL ที่พบปัญหานี้ใหม่ในรอบนี้",
  existing: "ไม่มี URL ที่มีปัญหานี้ค้างมาจากรอบก่อน",
  fixed: "ไม่มี URL ที่แก้ปัญหานี้แล้วในรอบนี้",
};

/**
 * The cause and the "what to do" guide of one rule, and the list of URLs that have the issue (50 per page).
 * Mount it only while the row is open; it fetches on mount. Give it key={rule + scanId + view}.
 * scanId (optional) shows the list as it stood at that earlier round; null / absent = the latest round.
 * view "all" (default) lists open URLs with a switch to the resolved ones; "new", "existing" and "fixed"
 * lock the list to that tab of the Issues card (the API's `only` filter) and show no switch.
 */
export default function IssueDetail({ monitorId, rule, scanId = null, view = "all" }: {
  monitorId: string;
  rule: string;
  scanId?: string | null;
  view?: IssueTab;
}) {
  const [ownState, setState] = useState<State>("open");
  const [page, setPage] = useState(1);
  const locked = view !== "all";
  const state: State = locked ? (view === "fixed" ? "resolved" : "open") : ownState;
  const def = AUDIT_RULE_BY_ID[rule];
  const cause = auditCauseOf(rule);
  const guide = auditGuideOf(rule);
  const url = `${API}/links/${monitorId}/audit/issues?rule=${encodeURIComponent(rule)}&state=${state}&page=${page}${locked ? `&only=${view}` : ""}${scanIdParam(scanId)}`;
  const list = useApiData<AuditIssueListResponse>(url);
  const data = list.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / Math.max(1, data.pageSize))) : 1;

  return (
    <div className="space-y-3">
      {def ? (
        <div className="rounded-2xl border border-brand-blue/30 bg-brand-blue/5 px-4 py-3 text-sm text-brand-navy dark:border-brand-blue/40 dark:bg-brand-blue/10">
          {cause ? (
            <>
              <p className="text-xs font-semibold uppercase tracking-wide text-brand-blue">สาเหตุ</p>
              <p className="mt-1 font-medium">{cause}</p>
            </>
          ) : null}
          <p className={`text-xs font-semibold uppercase tracking-wide text-brand-blue${cause ? " mt-3" : ""}`}>แนะนำให้ทำ</p>
          <p className="mt-1 font-medium">{def.fix}</p>
          {guide ? (
            <>
              <p className="mt-2 text-gray-600">
                <span className="font-semibold text-brand-navy">ทำไมต้องแก้ </span>{guide.why}
              </p>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-gray-700">
                {guide.steps.map((step, i) => <li key={i}>{step}</li>)}
              </ol>
            </>
          ) : null}
        </div>
      ) : null}

      <div className={`flex flex-wrap items-center gap-2 ${locked ? "justify-end" : "justify-between"}`}>
        {locked ? null : (
          <Segmented<State>
            size="sm"
            ariaLabel="สถานะ"
            value={state}
            onChange={(v) => { setState(v); setPage(1); }}
            options={[{ value: "open", label: "ยังมีปัญหา" }, { value: "resolved", label: "แก้แล้ว" }]}
          />
        )}
        {data ? <span className="text-xs text-gray-500">{fmtNum(data.total)} URL</span> : null}
      </div>

      {list.loading && !data ? (
        <LoadingBlock />
      ) : list.error && !data ? (
        <LoadError message={list.error} onRetry={() => void list.reload()} />
      ) : data && data.items.length === 0 ? (
        <p className="py-4 text-center text-sm text-gray-500">
          {view !== "all" ? EMPTY_TEXT[view] : state === "open" ? "ไม่มี URL ที่ยังมีปัญหานี้" : "ยังไม่มี URL ที่แก้แล้ว"}
        </p>
      ) : data ? (
        <>
          <ScrollTable>
            <table className="tbl tbl-sm">
              <thead>
                <tr>
                  <th><HeadHelp help={H.url} align="start">URL</HeadHelp></th>
                  <th><HeadHelp help={H.detail} align="start">รายละเอียด</HeadHelp></th>
                  <th><HeadHelp help={state === "open" ? H.firstSeen : H.resolved} align="end">{state === "open" ? "พบครั้งแรก" : "แก้เมื่อ"}</HeadHelp></th>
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
