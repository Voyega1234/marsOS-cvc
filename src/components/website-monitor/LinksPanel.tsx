"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, ClipboardCopy, Loader2, ScanSearch } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Chip, EmptyState, Panel, UnderlineTabs } from "@/components/ds";
import { WEEKDAY_TH, areaLabel, brokenAdvice, brokenStatusText, hourLabel, scheduleLabel } from "@/lib/website-monitor/links/labels";
import { LINKS_SQL_FILE } from "@/lib/website-monitor/links/store";
import {
  DEFAULT_LIMITED_PAGES, MAX_MAX_PAGES, MAX_SCAN_URLS, MIN_MAX_PAGES, NO_PAGE_LIMIT,
  type BrokenTargetDto, type LinkConfigDto, type LinksMonitorResponse, type LinkScanDto,
} from "@/lib/website-monitor/links/types";
import { API, LoadError, LoadingBlock, api, errMsg, fmtDateTime, selectCls, useApiData } from "./shared";
import { WM_HELP } from "./column-help";
import { HeadHelp } from "./HeadHelp";
import ScanProgress from "./ScanProgress";
import RoundPicker from "./audit/RoundPicker";

const H = WM_HELP.broken;

type Tab = "open" | "fixed";

/** The cost note the owner asked for: this layer uses no AI and no paid API. */
export const LINKS_COST_NOTE = "ไม่ใช้ AI ไม่มีค่า API มีเฉพาะค่าเวลาทำงานของเซิร์ฟเวอร์ (ดูได้ที่ Settings และหน้า AI Cost)";

/** Plain-text copy of a list, ready to paste into a chat or a ticket. */
export function issuesAsText(siteName: string, issues: BrokenTargetDto[]): string {
  const lines = [`Broken Links ของ ${siteName} (${issues.length} ลิงก์)`];
  issues.forEach((t, i) => {
    lines.push("", `${i + 1}. [${brokenStatusText(t.httpStatus, t.error)}] ${t.targetUrl}  (${t.inlinkCount} หน้าลิงก์ไป)`);
    if (!t.sources.length) lines.push("   ไม่มีหน้าไหนลิงก์มา");
    for (const s of t.sources) lines.push(`   - ${s.url}${s.anchor ? ` "${s.anchor}"` : ""} (${areaLabel(s.area)})`);
  });
  return lines.join("\n");
}

function StatusLine({ scan, config, earlier = false }: { scan: LinkScanDto | null; config: LinkConfigDto; earlier?: boolean }) {
  if (!scan) {
    return <p className="text-sm text-gray-500">ยังไม่เคยสแกนเว็บนี้{config.enabled && config.nextRunAt ? ` · รอบถัดไป ${fmtDateTime(config.nextRunAt)}` : ""}</p>;
  }
  if (scan.status === "RUNNING") {
    return <ScanProgress scan={scan} variant="full" />;
  }
  if (scan.status === "FAILED") {
    return (
      <p className="text-sm text-gray-600">
        <Chip tone="bad">สแกนไม่สำเร็จ</Chip> <span className="ml-1">{scan.error ?? "ไม่ทราบสาเหตุ"}</span>
        <span className="ml-1 text-gray-500">({fmtDateTime(scan.finishedAt)})</span>
      </p>
    );
  }
  return (
    <div className="grid gap-1 text-sm text-gray-600">
      <p>
        {earlier ? "สแกนรอบ" : "สแกนล่าสุด"} {fmtDateTime(scan.finishedAt)} · ตรวจ {scan.pagesCrawled} หน้า, {scan.urlsChecked} URL · พบ Broken Links {scan.brokenTargets} ลิงก์
        {scan.newBroken > 0 ? ` (ใหม่ ${scan.newBroken})` : ""}
        {scan.fixedCount > 0 ? ` · แก้แล้ว ${scan.fixedCount}` : ""}
      </p>
      {scan.truncated ? (
        <p className="text-amber-700">
          {scan.maxPages > NO_PAGE_LIMIT
            ? `เว็บมีหน้ามากกว่าที่ตั้งไว้ (${scan.maxPages.toLocaleString()} หน้า) จึงตรวจไม่ครบทุกหน้า`
            : `เว็บมี URL มากกว่าเพดานของระบบ (${MAX_SCAN_URLS.toLocaleString()} URL ต่อการสแกน 1 รอบ) จึงตรวจไม่ครบทุกหน้า`}
        </p>
      ) : null}
      {!earlier && config.enabled && config.nextRunAt ? <p className="text-gray-500">รอบถัดไป {fmtDateTime(config.nextRunAt)}</p> : null}
    </div>
  );
}

/**
 * Two cards that share one load of the site's scan state: "Broken Links" (status and lists) and "Set up" (schedule,
 * number of pages, scan now). The owner's order on 2026-12-14: two separate cards, Set up placed last.
 * Optional `scanId` / `onScanChange`: when `scanId` is passed (even as null) the parent chooses the round and the panel
 * shows no picker; when it is not passed the panel keeps its own round and shows a picker.
 * `part`: "all" (default, the Broken Links sub-page) draws both cards, Broken Links first; "setup" (the Site Audit
 * report, where the broken links are listed inside the Issues card) draws the Set up card only, with the scan status.
 */
export default function LinksPanel({ monitorId, scanId: scanIdProp, onScanChange, part = "all" }: {
  monitorId: string;
  scanId?: string | null;
  onScanChange?: (scanId: string | null) => void;
  part?: "all" | "setup";
}) {
  const [tab, setTab] = useState<Tab>("open");
  const [polling, setPolling] = useState(false);
  const controlled = scanIdProp !== undefined;
  const [ownScanId, setOwnScanId] = useState<string | null>(null);
  const scanId = controlled ? scanIdProp : ownScanId;
  const links = useApiData<LinksMonitorResponse>(
    `${API}/links/${monitorId}?state=${tab}${scanId ? `&scanId=${encodeURIComponent(scanId)}` : ""}`,
    polling ? 5000 : undefined,
  );
  const data = links.data;
  const earlier = !!data && !data.isLatest;

  function changeScan(id: string | null) {
    if (!controlled) setOwnScanId(id);
    onScanChange?.(id);
  }
  // The answer is the live state although a round was asked (the newest round, or one that is gone): back to the latest.
  // Stale live data of the moment before a new round arrives still lists the chosen round, so it does not trigger this.
  const isEarlierRound = !!data && !!scanId && data.scans.some((sc) => sc.id === scanId) && data.scans[0]?.id !== scanId;
  const resetToLatest = !!data && !!scanId && data.isLatest && !isEarlierRound;
  useEffect(() => {
    if (resetToLatest) changeScan(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetToLatest]);

  const [draft, setDraft] = useState<LinkConfigDto | null>(null);
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());

  const serverConfig = data?.config ?? null;
  const serverConfigKey = serverConfig ? JSON.stringify(serverConfig) : "";
  // A fresh copy of the saved settings whenever the server's version changes (not on every poll).
  useEffect(() => {
    if (serverConfig) setDraft(serverConfig);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverConfigKey]);

  const running = data?.running ?? null;
  useEffect(() => {
    setPolling(!!running);
  }, [running]);

  const dirty = useMemo(() => {
    if (!draft || !serverConfig) return false;
    return (
      draft.enabled !== serverConfig.enabled || draft.frequency !== serverConfig.frequency || draft.weekday !== serverConfig.weekday ||
      draft.hour !== serverConfig.hour || draft.maxPages !== serverConfig.maxPages || draft.checkExternal !== serverConfig.checkExternal
    );
  }, [draft, serverConfig]);

  async function save() {
    if (!draft) return;
    setSaving(true);
    try {
      await api(`${API}/links/${monitorId}`, {
        method: "PUT",
        json: {
          enabled: draft.enabled, frequency: draft.frequency, weekday: draft.weekday, hour: draft.hour,
          maxPages: draft.maxPages, checkExternal: draft.checkExternal,
        },
      });
      toast.success("บันทึกการตั้งค่าแล้ว");
      await links.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setSaving(false);
    }
  }

  async function scanNow() {
    setScanning(true);
    try {
      await api(`${API}/links/${monitorId}/scan`, { method: "POST" });
      toast.success("เริ่มสแกนแล้ว");
      await links.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setScanning(false);
    }
  }

  async function copyText() {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(issuesAsText(data.monitor.name, data.issues));
      toast.success("คัดลอกรายการแล้ว");
    } catch {
      toast.error("คัดลอกไม่สำเร็จ");
    }
  }

  function toggle(url: string) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(url)) next.delete(url);
      else next.add(url);
      return next;
    });
  }

  const setupOnly = part === "setup";
  const title = setupOnly ? "Set up" : "Broken Links";
  const firstCardCls = setupOnly ? undefined : "mt-4";

  if (links.storageMissing) {
    return (
      <Panel title={title} className={firstCardCls}>
        <EmptyState title="ยังไม่ได้สร้างตารางของ Broken Links" description={`เจ้าของระบบต้องรันไฟล์ ${LINKS_SQL_FILE} ใน Supabase SQL editor ก่อน แล้วโหลดหน้านี้ใหม่`} />
      </Panel>
    );
  }
  if (links.loading && !data) return <Panel title={title} className={firstCardCls}><LoadingBlock /></Panel>;
  if (!data || !draft) {
    return links.notFound ? null : <LoadError message={links.error ?? "โหลดข้อมูลไม่สำเร็จ"} onRetry={() => void links.reload()} />;
  }

  const isRunning = !!data.running;

  const scanButton = (
    <Button type="button" size="sm" onClick={() => void scanNow()} disabled={scanning || isRunning}>
      {scanning || isRunning ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <ScanSearch className="mr-1.5 h-4 w-4" />}
      สแกนตอนนี้
    </Button>
  );

  const setupCard = (
    <Panel
      className={setupOnly ? undefined : "mt-4"}
      title="Set up"
      subtitle="ตั้งเวลาสแกนอัตโนมัติและจำนวนหน้า การสแกน 1 รอบได้ทั้งรายงาน Site Audit, Broken Links และ Crawler"
      actions={scanButton}
    >
      <div className="grid gap-4">
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          <label className="flex items-center gap-2 text-sm text-brand-navy">
            <Switch checked={draft.enabled} onCheckedChange={(v) => setDraft({ ...draft, enabled: v })} aria-label="เปิดสแกนอัตโนมัติ" />
            สแกนอัตโนมัติ
          </label>
          <label className="grid gap-1 text-xs text-gray-500">
            ความถี่
            <select className={`${selectCls} !h-9 !w-32`} value={draft.frequency} onChange={(e) => setDraft({ ...draft, frequency: e.target.value === "daily" ? "daily" : "weekly" })}>
              <option value="weekly">ทุกสัปดาห์</option>
              <option value="daily">ทุกวัน</option>
            </select>
          </label>
          {draft.frequency === "weekly" ? (
            <label className="grid gap-1 text-xs text-gray-500">
              วัน
              <select className={`${selectCls} !h-9 !w-32`} value={draft.weekday} onChange={(e) => setDraft({ ...draft, weekday: Number(e.target.value) })}>
                {WEEKDAY_TH.map((d, i) => <option key={d} value={i}>{d}</option>)}
              </select>
            </label>
          ) : null}
          <label className="grid gap-1 text-xs text-gray-500">
            เวลา (กรุงเทพฯ)
            <select className={`${selectCls} !h-9 !w-28`} value={draft.hour} onChange={(e) => setDraft({ ...draft, hour: Number(e.target.value) })}>
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-xs text-gray-500">
            จำนวนหน้า
            <select
              className={`${selectCls} !h-9 !w-44`}
              value={draft.maxPages > NO_PAGE_LIMIT ? "limit" : "all"}
              onChange={(e) => setDraft({ ...draft, maxPages: e.target.value === "limit" ? DEFAULT_LIMITED_PAGES : NO_PAGE_LIMIT })}
            >
              <option value="all">ทุกหน้า (ไม่จำกัด)</option>
              <option value="limit">จำกัดจำนวนหน้า</option>
            </select>
          </label>
          {draft.maxPages > NO_PAGE_LIMIT ? (
            <label className="grid gap-1 text-xs text-gray-500">
              จำนวนหน้าสูงสุด
              <Input
                type="number" min={MIN_MAX_PAGES} max={MAX_MAX_PAGES} step={50} className="h-9 w-28"
                value={draft.maxPages}
                onChange={(e) => setDraft({ ...draft, maxPages: Number(e.target.value) || MIN_MAX_PAGES })}
              />
            </label>
          ) : null}
          <label className="flex items-center gap-2 pb-2 text-sm text-brand-navy">
            <input type="checkbox" className="h-4 w-4" checked={draft.checkExternal} onChange={(e) => setDraft({ ...draft, checkExternal: e.target.checked })} />
            ตรวจลิงก์ไปเว็บอื่นด้วย
          </label>
          <Button type="button" size="sm" variant="outline" disabled={!dirty || saving} onClick={() => void save()}>
            {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
            บันทึก
          </Button>
          <p className="basis-full text-xs text-gray-500">
            {draft.enabled ? `สแกน${scheduleLabel(draft)}` : "ปิดอยู่ ไม่สแกนอัตโนมัติ"} · {LINKS_COST_NOTE}
          </p>
        </div>
        {/* On the report page this is the only card of the panel, so the scan status shows here: progress while a scan runs, else the last scan and the next run. */}
        {setupOnly ? <StatusLine scan={data.running ?? data.latestScan} config={data.config} /> : null}
      </div>
    </Panel>
  );

  const linksCard = (
    <Panel
      className="mt-4"
      title={title}
      subtitle="ไล่ตรวจทั้งเว็บหาลิงก์ที่เปิดไม่ได้ (404/410 หรือเชื่อมต่อไม่ได้) แล้วบอกว่าหน้าไหนลิงก์ไป"
      actions={
        <>
          {controlled ? null : (
            <RoundPicker rounds={data.scans.map((sc) => ({ id: sc.id, at: sc.finishedAt }))} value={scanId} onChange={changeScan} />
          )}
          {scanButton}
        </>
      }
    >
      <div className="grid gap-4">
        {earlier ? (
          <>
            {data.viewScan ? (
              <StatusLine scan={data.viewScan} config={data.config} earlier />
            ) : (
              <p className="text-sm text-gray-600">รอบสแกน {fmtDateTime(data.viewAt)}</p>
            )}
            {data.running ? <StatusLine scan={data.running} config={data.config} /> : null}
          </>
        ) : (
          <StatusLine scan={data.running ?? data.latestScan} config={data.config} />
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <UnderlineTabs<Tab>
            value={tab}
            onChange={setTab}
            tabs={[
              { id: "open", label: earlier ? "Broken Links ณ รอบนี้" : "Broken Links ที่เปิดอยู่", count: data.openCount },
              { id: "fixed", label: earlier ? "แก้แล้ว (30 วันก่อนรอบนี้)" : "แก้แล้ว (30 วัน)", count: data.fixedCount },
            ]}
          />
          <Button type="button" size="sm" variant="outline" disabled={!data.issues.length} onClick={() => void copyText()}>
            <ClipboardCopy className="mr-1.5 h-4 w-4" />
            คัดลอกเป็นข้อความ
          </Button>
        </div>

        {data.issues.length === 0 ? (
          <EmptyState
            title={
              earlier
                ? (tab === "open" ? "ไม่พบ Broken Links ในรอบนี้" : "ไม่มีลิงก์ที่แก้แล้วใน 30 วันก่อนรอบนี้")
                : tab === "open" ? (data.latestScan?.status === "DONE" ? "ไม่พบ Broken Links" : "ยังไม่มีผลสแกน") : "ยังไม่มีลิงก์ที่แก้แล้วใน 30 วันที่ผ่านมา"
            }
            description={tab === "open" && !data.latestScan ? "กด สแกนตอนนี้ หรือเปิดสแกนอัตโนมัติที่การ์ด Set up ด้านล่าง" : undefined}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="text-xs text-gray-500">
                <tr>
                  <th className="w-8 py-2" aria-label="ขยาย" />
                  <th className="py-2 pr-3 font-medium"><HeadHelp help={H.link} align="start">Broken Link</HeadHelp></th>
                  <th className="py-2 pr-3 font-medium"><HeadHelp help={H.status} align="start">สถานะ</HeadHelp></th>
                  <th className="py-2 pr-3 text-right font-medium"><HeadHelp help={H.inlinks} align="end">หน้าที่ลิงก์มา</HeadHelp></th>
                  <th className="py-2 pr-3 font-medium"><HeadHelp help={tab === "open" ? H.firstSeen : H.resolved} align="start">{tab === "open" ? "พบครั้งแรก" : "แก้เมื่อ"}</HeadHelp></th>
                  <th className="py-2 font-medium"><HeadHelp help={H.lastOk} align="end">เคยใช้ได้ล่าสุด</HeadHelp></th>
                </tr>
              </thead>
              <tbody>
                {data.issues.map((t) => {
                  const isOpen = open.has(t.targetUrl);
                  return (
                    <Fragment key={t.targetUrl}>
                      <tr className="cursor-pointer border-t border-white/80 align-top hover:bg-white/60" onClick={() => toggle(t.targetUrl)}>
                        <td className="py-2 text-gray-400">{isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</td>
                        <td className="max-w-[360px] break-all py-2 pr-3 text-brand-navy">
                          {t.targetUrl} {t.isNew ? <Chip tone="info" className="ml-1">ใหม่</Chip> : null}
                          <span className="mt-0.5 block text-xs text-gray-500">แนะนำให้ทำ: {brokenAdvice(t.httpStatus, t.error)}</span>
                        </td>
                        <td className="py-2 pr-3"><Chip tone="bad">{brokenStatusText(t.httpStatus, t.error)}</Chip></td>
                        <td className="py-2 pr-3 text-right tabular-nums">{t.inlinkCount}</td>
                        <td className="whitespace-nowrap py-2 pr-3 text-gray-600">{fmtDateTime(tab === "open" ? t.firstSeenAt : t.resolvedAt)}</td>
                        <td className="whitespace-nowrap py-2 text-gray-600">{t.lastOkAt ? fmtDateTime(t.lastOkAt) : "ไม่เคยพบว่าใช้ได้"}</td>
                      </tr>
                      {isOpen ? (
                        <tr className="bg-white/50">
                          <td />
                          <td colSpan={5} className="pb-3 pr-3">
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
                                {t.inlinkCount > t.sources.length ? <li className="text-gray-500">และอีก {t.inlinkCount - t.sources.length} หน้า</li> : null}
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
          </div>
        )}
      </div>
    </Panel>
  );

  if (setupOnly) return setupCard;
  return (
    <>
      {linksCard}
      {setupCard}
    </>
  );
}
