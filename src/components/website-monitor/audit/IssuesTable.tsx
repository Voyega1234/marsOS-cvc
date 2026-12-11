"use client";

import { Fragment, useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { EmptyState, Panel, Segmented, UnderlineTabs } from "@/components/ds";
import { AUDIT_RULE_BY_ID, type AuditLevel, type AuditRuleRow } from "@/lib/website-monitor/links/audit-types";
import { LEVEL_ORDER, LevelDot, Delta, ScrollTable, fmtNum } from "./audit-shared";
import IssueDetail from "./IssueDetail";

type Tab = "new" | "all";
type LevelFilter = "all" | AuditLevel;

function isChanged(r: AuditRuleRow): boolean {
  return r.added + r.fresh + r.removed + r.missing > 0;
}

function NumCell({ n }: { n: number }) {
  return <td className={`num ${n === 0 ? "text-gray-400" : ""}`}>{fmtNum(n)}</td>;
}

/** The issues table: "what's new" in this audit and all issues, with the URL list of a rule opening under its row. */
export default function IssuesTable({ monitorId, rules }: { monitorId: string; rules: AuditRuleRow[] }) {
  const [tab, setTab] = useState<Tab>("new");
  const [level, setLevel] = useState<LevelFilter>("all");
  const [openRule, setOpenRule] = useState<string | null>(null);

  const newRows = useMemo(
    () => rules.filter(isChanged).sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || b.fresh + b.added - (a.fresh + a.added) || b.crawled - a.crawled),
    [rules],
  );
  const allRows = useMemo(
    () => rules.filter((r) => r.crawled > 0).sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || b.crawled - a.crawled),
    [rules],
  );

  const base = tab === "new" ? newRows : allRows;
  const levelCounts = useMemo(() => ({
    all: base.length,
    error: base.filter((r) => r.level === "error").length,
    warning: base.filter((r) => r.level === "warning").length,
    notice: base.filter((r) => r.level === "notice").length,
  }), [base]);
  const rows = level === "all" ? base : base.filter((r) => r.level === level);

  return (
    <Panel
      title="Issues"
      subtitle="คลิกที่แถวเพื่อดูสิ่งที่แนะนำให้ทำและรายการ URL"
      actions={
        <Segmented<LevelFilter>
          size="sm"
          ariaLabel="กรองตามระดับ"
          value={level}
          onChange={setLevel}
          options={[
            { value: "all", label: "All", count: levelCounts.all },
            { value: "error", label: "Errors", count: levelCounts.error },
            { value: "warning", label: "Warnings", count: levelCounts.warning },
            { value: "notice", label: "Notices", count: levelCounts.notice },
          ]}
        />
      }
    >
      <UnderlineTabs<Tab>
        value={tab}
        onChange={(t) => { setTab(t); setOpenRule(null); }}
        tabs={[
          { id: "new", label: "มีอะไรใหม่", count: newRows.length },
          { id: "all", label: "ปัญหาทั้งหมด", count: allRows.length },
        ]}
        className="mb-3"
      />
      {rows.length === 0 ? (
        <EmptyState
          title={tab === "new" ? "ไม่มีอะไรเปลี่ยนจากรอบก่อน" : "ไม่พบปัญหา"}
          description={tab === "new" ? "ดูปัญหาที่มีอยู่ทั้งหมดได้ที่แท็บ ปัญหาทั้งหมด" : undefined}
          className="py-8"
        />
      ) : (
        <ScrollTable>
          <table className="tbl">
            <thead>
              <tr>
                <th className="w-8" aria-label="ระดับ" />
                <th>Issue</th>
                <th className="num">Crawled</th>
                <th className="num">Change</th>
                <th className="num">Added</th>
                <th className="num">New</th>
                <th className="num">Removed</th>
                <th className="num">Missing</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const open = openRule === r.rule;
                const def = AUDIT_RULE_BY_ID[r.rule];
                return (
                  <Fragment key={r.rule}>
                    <tr
                      className="cursor-pointer"
                      onClick={() => setOpenRule(open ? null : r.rule)}
                    >
                      <td><LevelDot level={r.level} /></td>
                      <td className="min-w-[240px]">
                        <button
                          type="button"
                          aria-expanded={open}
                          onClick={(e) => { e.stopPropagation(); setOpenRule(open ? null : r.rule); }}
                          className="flex items-start gap-1.5 text-left font-medium text-brand-navy"
                        >
                          {open ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}
                          <span>{def?.title ?? r.rule}</span>
                        </button>
                        {def ? <p className="mt-0.5 pl-[22px] text-xs font-normal text-gray-500">แนะนำให้ทำ: {def.fix}</p> : null}
                      </td>
                      <td className="num font-semibold text-brand-navy">{fmtNum(r.crawled)}</td>
                      <td className="num"><Delta value={r.change} invert /></td>
                      <NumCell n={r.added} />
                      <NumCell n={r.fresh} />
                      <NumCell n={r.removed} />
                      <NumCell n={r.missing} />
                    </tr>
                    {open ? (
                      <tr>
                        <td colSpan={8} className="bg-brand-mist/30">
                          <IssueDetail key={r.rule} monitorId={monitorId} rule={r.rule} />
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
    </Panel>
  );
}
