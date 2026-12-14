"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Panel } from "@/components/ds";
import { AUDIT_RULES, type AuditRuleRow } from "@/lib/website-monitor/links/audit-types";
import { LevelDot, fmtNum } from "./audit-shared";
import IssueDetail from "./IssueDetail";

const INDEXABILITY_RULES = AUDIT_RULES.filter((r) => r.group === "indexability");

/** Every rule of the "indexability" group with its count; a row opens the same URL list as the issues table. */
export default function IndexabilitySection({ monitorId, rules, scanId = null }: { monitorId: string; rules: AuditRuleRow[]; scanId?: string | null }) {
  const [openRule, setOpenRule] = useState<string | null>(null);
  const byRule = new Map(rules.map((r) => [r.rule, r]));

  return (
    <Panel title="Indexability" subtitle="canonical, noindex, nofollow และ og:url ของหน้าเว็บ">
      <ul className="divide-y divide-gray-100">
        {INDEXABILITY_RULES.map((def) => {
          const crawled = byRule.get(def.id)?.crawled ?? 0;
          const open = openRule === def.id;
          return (
            <li key={def.id} className="py-1">
              <button
                type="button"
                disabled={crawled === 0}
                aria-expanded={open}
                onClick={() => setOpenRule(open ? null : def.id)}
                className="flex w-full items-center gap-2 py-2 text-left text-sm disabled:cursor-default"
              >
                {open ? <ChevronDown className="h-4 w-4 shrink-0 text-gray-500" aria-hidden /> : <ChevronRight className="h-4 w-4 shrink-0 text-gray-500" aria-hidden />}
                <LevelDot level={def.level} />
                <span className="min-w-0 flex-1 font-medium text-brand-navy">{def.title}</span>
                <span className={`font-semibold tabular-nums ${crawled === 0 ? "text-gray-400" : "text-brand-navy"}`}>{fmtNum(crawled)}</span>
              </button>
              {open ? <div className="pb-3 pl-6"><IssueDetail key={`${def.id}:${scanId ?? ""}`} monitorId={monitorId} rule={def.id} scanId={scanId} /></div> : null}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
