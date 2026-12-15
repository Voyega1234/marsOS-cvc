"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { EmptyState, Panel, Segmented, UnderlineTabs } from "@/components/ds";
import { auditCauseOf } from "@/lib/website-monitor/links/audit-cause";
import { AUDIT_RULE_BY_ID, type AuditLevel, type AuditRuleRow } from "@/lib/website-monitor/links/audit-types";
import {
  ISSUE_TABS, ISSUE_TAB_LABEL, brokenOfTab, brokenRoundStart, missingTotal, rowsOfTab, tabCount, type IssueTab,
} from "@/lib/website-monitor/links/issue-tabs";
import type { LinksMonitorResponse } from "@/lib/website-monitor/links/types";
import { WM_HELP } from "../column-help";
import { HeadHelp } from "../HeadHelp";
import { API, useApiData } from "../shared";
import { LevelDot, Delta, ScrollTable, fmtNum, scanIdParam } from "./audit-shared";
import BrokenLinksList from "./BrokenLinksList";
import IssueDetail from "./IssueDetail";

type LevelFilter = "all" | AuditLevel;

/** Heading of the single count column of the new / existing / fixed tabs. */
const COUNT_HEAD: Record<Exclude<IssueTab, "all">, string> = {
  new: "ใหม่ในรอบนี้",
  existing: "ค้างจากรอบก่อน",
  fixed: "แก้แล้วในรอบนี้",
};

const H = WM_HELP.issues;

/** Help text of that single count column. */
const COUNT_HELP: Record<Exclude<IssueTab, "all">, string> = {
  new: H.countNew,
  existing: H.countExisting,
  fixed: H.countFixed,
};

const EMPTY_TITLE: Record<IssueTab, string> = {
  all: "ไม่พบปัญหา",
  new: "ไม่มีปัญหาใหม่ในรอบนี้",
  existing: "ไม่มีปัญหาเดิมที่ค้างอยู่",
  fixed: "ยังไม่มีปัญหาที่ได้รับการแก้ไขในรอบนี้",
};

/** Broken links are an error: the pinned row shows under the "All" and "Errors" level filters only. */
const BROKEN_LEVEL: AuditLevel = "error";
const BROKEN_CAUSE = "ลิงก์ในเว็บชี้ไป URL ที่เปิดไม่ได้ (ถูกลบ เปลี่ยนที่อยู่ หรือปลายทางล่ม)";
const BROKEN_FIX = "เปิดแถวนี้เพื่อดูหน้าที่ลิงก์มา แล้วแก้ลิงก์ให้ชี้ไป URL ที่ใช้ได้ หรือทำ redirect 301 จาก URL เดิม";

function NumCell({ n }: { n: number }) {
  return <td className={`num ${n === 0 ? "text-gray-400" : ""}`}>{fmtNum(n)}</td>;
}

/**
 * The issues card of the report, in four tabs: all, new in this round, existing before it, fixed by it.
 * Every row names the cause and what to do; a row opens to the URL list of that tab.
 * A pinned "Broken Links" row at the top lists the broken links of the tab (it replaces the separate Broken Links card).
 */
export default function IssuesTable({ monitorId, rules, scanId = null, openRule: openRuleProp, onOpenRuleChange, initialTab = null, roundKey }: {
  monitorId: string;
  rules: AuditRuleRow[];
  /** An earlier round to list URLs for; null / absent = the latest round. */
  scanId?: string | null;
  /** Optional control from the parent: the rule whose URL list is open. Without it the table keeps its own state. */
  openRule?: string | null;
  onOpenRuleChange?: (rule: string | null) => void;
  /** The tab to open on (the `issues` query parameter of the report page). Null / absent = "all". */
  initialTab?: IssueTab | null;
  /** Id of the round on screen. When it changes while the same round is asked (a new scan finished), the broken links are loaded again. */
  roundKey?: string;
}) {
  const [tab, setTab] = useState<IssueTab>(initialTab ?? "all");
  const [level, setLevel] = useState<LevelFilter>("all");
  const [ownOpenRule, setOwnOpenRule] = useState<string | null>(null);
  const [brokenOpen, setBrokenOpen] = useState(false);
  const controlled = openRuleProp !== undefined;
  const openRule = controlled ? openRuleProp : ownOpenRule;
  function setOpenRule(rule: string | null) {
    if (!controlled) setOwnOpenRule(rule);
    onOpenRuleChange?.(rule);
  }

  // A tab asked from outside after the card is on the page (the deep link is read once the page is in the browser).
  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  // Broken links of the round: the open list and the fixed list are two answers of the same endpoint.
  const roundParam = scanIdParam(scanId);
  const openLinks = useApiData<LinksMonitorResponse>(`${API}/links/${monitorId}?state=open${roundParam}`);
  const fixedLinks = useApiData<LinksMonitorResponse>(`${API}/links/${monitorId}?state=fixed${roundParam}`);
  const seenRound = useRef({ scanId, roundKey });
  useEffect(() => {
    const prev = seenRound.current;
    seenRound.current = { scanId, roundKey };
    // A change of scanId already loads again through the URL.
    if (prev.roundKey !== roundKey && prev.scanId === scanId) {
      void openLinks.reload();
      void fixedLinks.reload();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanId, roundKey]);

  const openData = openLinks.data;
  const fixedData = fixedLinks.data;
  const broken = useMemo(() => {
    const open = openData?.issues ?? [];
    const fixed = fixedData?.issues ?? [];
    const start = brokenRoundStart(fixedData ?? openData);
    const of = (t: IssueTab) => brokenOfTab(t, open, fixed, start);
    return { all: of("all"), new: of("new"), existing: of("existing"), fixed: of("fixed") };
  }, [openData, fixedData]);
  // The server may cut a long list; the "all" tab then counts with the full number.
  const brokenCount = (t: IssueTab) => (t === "all" ? Math.max(openData?.openCount ?? 0, broken.all.items.length) : broken[t].items.length);
  const earlierRound = !!openData && !openData.isLatest;
  const siteName = openData?.monitor.name ?? fixedData?.monitor.name ?? "";

  const byTab = useMemo(
    () => ({ all: rowsOfTab(rules, "all"), new: rowsOfTab(rules, "new"), existing: rowsOfTab(rules, "existing"), fixed: rowsOfTab(rules, "fixed") }),
    [rules],
  );

  const base = byTab[tab];
  const hasBroken = brokenCount(tab) > 0;
  const brokenRows = hasBroken ? 1 : 0;
  const levelCounts = {
    all: base.length + brokenRows,
    error: base.filter((r) => r.level === "error").length + brokenRows,
    warning: base.filter((r) => r.level === "warning").length,
    notice: base.filter((r) => r.level === "notice").length,
  };
  const rows = level === "all" ? base : base.filter((r) => r.level === level);
  const showBroken = hasBroken && (level === "all" || level === BROKEN_LEVEL);
  const missing = tab === "fixed" ? missingTotal(level === "all" ? rules : rules.filter((r) => r.level === level)) : 0;

  // A rule opened from outside (Top issues) may be hidden by the tab / level filter: show everything then.
  useEffect(() => {
    if (!controlled || !openRuleProp) return;
    if (!rows.some((r) => r.rule === openRuleProp)) {
      setTab("all");
      setLevel("all");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRuleProp]);

  const wide = tab === "all";
  const cols = wide ? 8 : 3;
  const brokenList = broken[tab];
  const brokenCaption =
    tab !== "fixed" || brokenList.inRound
      ? undefined
      : earlierRound ? "แก้แล้วใน 30 วันก่อนรอบนี้ (ไม่ทราบเวลาเริ่มของรอบนี้)" : "แก้แล้วใน 30 วันที่ผ่านมา (ยังไม่มีรอบสแกนที่เสร็จ)";

  return (
    <Panel
      title="Issues"
      subtitle="คลิกที่แถวเพื่อดูสาเหตุ สิ่งที่แนะนำให้ทำ และรายการ URL"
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
      <UnderlineTabs<IssueTab>
        value={tab}
        onChange={(t) => { setTab(t); setOpenRule(null); setBrokenOpen(false); }}
        tabs={ISSUE_TABS.map((t) => ({ id: t, label: ISSUE_TAB_LABEL[t], count: byTab[t].length + (brokenCount(t) > 0 ? 1 : 0) }))}
        className="mb-3"
      />
      {rows.length === 0 && !showBroken ? (
        <EmptyState
          title={level === "all" ? EMPTY_TITLE[tab] : "ไม่มีรายการในระดับนี้"}
          description={tab === "all" ? undefined : "ดูปัญหาที่มีอยู่ทั้งหมดได้ที่แท็บ ปัญหาทั้งหมด"}
          className="py-8"
        />
      ) : (
        <ScrollTable>
          <table className="tbl">
            <thead>
              <tr>
                <th className="w-8" aria-label="ระดับ" />
                <th><HeadHelp help={H.issue} align="start">Issue</HeadHelp></th>
                {wide ? (
                  <>
                    <th className="num"><HeadHelp help={H.crawled} align="end">Crawled</HeadHelp></th>
                    <th className="num"><HeadHelp help={H.change} align="end">Change</HeadHelp></th>
                    <th className="num"><HeadHelp help={H.added} align="end">Added</HeadHelp></th>
                    <th className="num"><HeadHelp help={H.fresh} align="end">New</HeadHelp></th>
                    <th className="num"><HeadHelp help={H.removed} align="end">Removed</HeadHelp></th>
                    <th className="num"><HeadHelp help={H.missing} align="end">Missing</HeadHelp></th>
                  </>
                ) : (
                  <th className="num"><HeadHelp help={COUNT_HELP[tab]} align="end">{COUNT_HEAD[tab]}</HeadHelp></th>
                )}
              </tr>
            </thead>
            <tbody>
              {showBroken ? (
                <>
                  <tr className="cursor-pointer" onClick={() => setBrokenOpen((v) => !v)}>
                    <td><LevelDot level={BROKEN_LEVEL} /></td>
                    <td className="min-w-[240px]">
                      <button
                        type="button"
                        aria-expanded={brokenOpen}
                        onClick={(e) => { e.stopPropagation(); setBrokenOpen((v) => !v); }}
                        className="flex items-start gap-1.5 text-left font-medium text-brand-navy"
                      >
                        {brokenOpen ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}
                        <span>Broken Links</span>
                      </button>
                      <p className="mt-0.5 pl-[22px] text-xs font-normal text-gray-500">สาเหตุ: {BROKEN_CAUSE}</p>
                      <p className="mt-0.5 pl-[22px] text-xs font-normal text-gray-500">แนะนำให้ทำ: {BROKEN_FIX}</p>
                    </td>
                    {wide ? (
                      <>
                        <td className="num font-semibold text-brand-navy">{fmtNum(brokenCount("all"))}</td>
                        <td className="num text-gray-400">–</td>
                        <td className="num text-gray-400">–</td>
                        <NumCell n={broken.new.items.length} />
                        {broken.fixed.inRound ? <NumCell n={broken.fixed.items.length} /> : <td className="num text-gray-400">–</td>}
                        <td className="num text-gray-400">–</td>
                      </>
                    ) : (
                      <td className="num font-semibold text-brand-navy">{fmtNum(brokenCount(tab))}</td>
                    )}
                  </tr>
                  {brokenOpen ? (
                    <tr>
                      <td colSpan={cols} className="bg-brand-mist/30">
                        <BrokenLinksList
                          key={`${tab}:${scanId ?? ""}`}
                          siteName={siteName}
                          items={brokenList.items}
                          mode={tab === "fixed" ? "fixed" : "open"}
                          total={tab === "all" ? brokenCount("all") : undefined}
                          caption={brokenCaption}
                        />
                      </td>
                    </tr>
                  ) : null}
                </>
              ) : null}
              {rows.map((r) => {
                const open = openRule === r.rule;
                const def = AUDIT_RULE_BY_ID[r.rule];
                const cause = auditCauseOf(r.rule);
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
                        {cause ? <p className="mt-0.5 pl-[22px] text-xs font-normal text-gray-500">สาเหตุ: {cause}</p> : null}
                        {def ? <p className="mt-0.5 pl-[22px] text-xs font-normal text-gray-500">แนะนำให้ทำ: {def.fix}</p> : null}
                      </td>
                      {wide ? (
                        <>
                          <td className="num font-semibold text-brand-navy">{fmtNum(r.crawled)}</td>
                          <td className="num"><Delta value={r.change} invert /></td>
                          <NumCell n={r.added} />
                          <NumCell n={r.fresh} />
                          <NumCell n={r.removed} />
                          <NumCell n={r.missing} />
                        </>
                      ) : (
                        <td className="num font-semibold text-brand-navy">{fmtNum(tabCount(r, tab))}</td>
                      )}
                    </tr>
                    {open ? (
                      <tr>
                        <td colSpan={cols} className="bg-brand-mist/30">
                          <IssueDetail key={`${r.rule}:${scanId ?? ""}:${tab}`} monitorId={monitorId} rule={r.rule} scanId={scanId} view={tab} />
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
      {missing > 0 ? (
        <p className="mt-3 text-xs text-gray-500">อีก {fmtNum(missing)} รายการหายไปเพราะ URL ไม่ถูกสแกนในรอบนี้ (ไม่นับว่าแก้แล้ว)</p>
      ) : null}
    </Panel>
  );
}
