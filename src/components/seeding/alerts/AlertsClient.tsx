"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Database, Loader2, RefreshCw, Rss } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ds";
import type { AlertRunResult, AlertsPage } from "@/lib/seeding/alerts/types";
import AlertItemsPanel from "./AlertItemsPanel";
import AlertSettingsPanel from "./AlertSettingsPanel";
import AlertTermsPanel from "./AlertTermsPanel";
import { SD_API, BackLink, ConfirmDialog, LoadError, LoadingBlock, api, errMsg, thb, useApiData } from "../shared";
import { usePaidJobs } from "../usePaidJobs";

const POLL_MS = 4000;
/** Key in the running set for "check every term". */
const ALL = "*";

/** What one press checks. No ids = every active term. feeds = read the Google Alerts feeds only (free, no search). */
interface RunPick {
  alertId?: string;
  alertIds?: string[];
  feeds?: boolean;
}

export default function AlertsClient({ id }: { id: string }) {
  const [pollMs, setPollMs] = useState<number | undefined>(undefined);
  const { data, error, storageMissing, notFound, loading, reload } = useApiData<AlertsPage>(`${SD_API}/projects/${id}/alerts`, pollMs);

  // Reading comments and writing replies for the pages that were sent to Seeding: the same paid jobs as the Seeding page.
  const jobs = usePaidJobs({ projectId: id, onSettled: () => void reload() });

  // Reload every 4 s only while the server says some term is being checked, or a job of a Seeding post is running.
  const anyChecking = data?.alerts.some((a) => a.checking) ?? false;
  const anyJob = data?.posts.some((p) => p.commentStatus === "running" || p.replyStatus === "running" || p.imageStatus === "running") ?? false;
  const polling = anyChecking || anyJob;
  useEffect(() => setPollMs(polling ? POLL_MS : undefined), [polling]);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // Checks this page has sent: ALL, or the id of one term.
  const [running, setRunning] = useState<ReadonlySet<string>>(new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);

  const run = useCallback(async (pick: RunPick = {}) => {
    const keys = pick.alertId ? [pick.alertId] : pick.alertIds?.length ? pick.alertIds : [ALL];
    setRunning((cur) => {
      const next = new Set(cur);
      for (const k of keys) next.add(k);
      return next;
    });
    try {
      const json: Record<string, unknown> = {};
      if (pick.alertId) json.alertId = pick.alertId;
      else if (pick.alertIds?.length) json.alertIds = pick.alertIds;
      if (pick.feeds) json.mode = "feeds";
      const r = await api<AlertRunResult>(`${SD_API}/projects/${id}/alerts/run`, { method: "POST", json });
      let msg = `${pick.feeds ? "อ่าน Google Alerts แล้ว" : "Scan แล้ว"} ${r.checked} คำ เจอใหม่ ${r.newItems} รายการ`;
      if (r.failed > 0) msg += ` ไม่สำเร็จ ${r.failed} คำ`;
      if (r.busy > 0) msg += ` ข้าม ${r.busy} คำที่กำลังเช็คอยู่`;
      if (r.skipped > 0) msg += ` อีก ${r.skipped} คำยังไม่ได้เช็คเพราะหมดเวลา กดอีกครั้งได้`;
      if (r.costUsd > 0) msg += ` ค่าใช้จ่าย ${thb(r.costUsd)}`;
      if (mounted.current) toast.success(msg);
    } catch (e) {
      if (mounted.current) toast.error(errMsg(e));
    } finally {
      if (mounted.current) {
        setRunning((cur) => {
          const next = new Set(cur);
          for (const k of keys) next.delete(k);
          return next;
        });
        void reload();
      }
    }
  }, [id, reload]);

  if (storageMissing) {
    return (
      <div>
        <BackLink href={`/seeding/${id}`}>กลับไปหน้าโปรเจกต์</BackLink>
        <PageHeader eyebrow="Seeding" title="Google Alerts" />
        <Panel>
          <EmptyState
            icon={<Database className="h-6 w-6" />}
            title="ยังไม่ได้สร้างตารางของ Google Alerts"
            description={
              <>
                {error ? <span className="block [overflow-wrap:anywhere]">{error}</span> : null}
                <span className="block">เจ้าของระบบต้องรันไฟล์ scripts/sql/add-seeding-alerts-tables.sql ใน Supabase SQL editor หนึ่งครั้ง แล้วโหลดหน้านี้ใหม่</span>
              </>
            }
          />
        </Panel>
      </div>
    );
  }
  if (notFound && !data) {
    return (
      <Panel>
        <EmptyState title="ไม่พบโปรเจกต์นี้" description="โปรเจกต์อาจถูกเก็บไปแล้ว หรือคุณไม่มีสิทธิ์เข้าถึง" />
      </Panel>
    );
  }

  const activeCount = data?.alerts.filter((a) => a.active).length ?? 0;
  const feedCount = data?.alerts.filter((a) => a.active && a.feedUrl).length ?? 0;
  const runningAll = running.has(ALL);

  return (
    <div>
      {loading && !data ? <LoadingBlock /> : null}
      {error && !data ? <LoadError message={error} onRetry={() => void reload()} /> : null}
      {data ? (
        <div>
          <BackLink href={`/seeding/${id}`}>กลับไปหน้าโปรเจกต์</BackLink>
          <PageHeader
            eyebrow="Seeding"
            title="Google Alerts"
            subtitle={<span className="[overflow-wrap:anywhere]">{data.project.name} · content ใหม่ที่เกี่ยวกับ keyword แบรนด์ และเว็บไซต์ของโปรเจกต์ อ่านจาก Google Alerts ทุกวันทำงาน (จันทร์–ศุกร์)</span>}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" disabled={runningAll || feedCount === 0} onClick={() => void run({ feeds: true })}>
                  {runningAll ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Rss className="mr-1.5 h-4 w-4" />}
                  อ่าน Google Alerts ตอนนี้
                </Button>
                <Button type="button" disabled={runningAll || activeCount === 0} onClick={() => setConfirmOpen(true)}>
                  {runningAll ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1.5 h-4 w-4" />}
                  Scan ใหม่
                </Button>
              </div>
            }
          />
          <div className="grid grid-cols-1 gap-4">
            <AlertSettingsPanel projectId={id} page={data} onSaved={() => void reload()} />
            <AlertTermsPanel
              projectId={id}
              page={data}
              running={running}
              onScan={(alertId) => void run({ alertId })}
              onReadFeed={(alertId) => void run({ alertId, feeds: true })}
              onAdded={(alertIds) => {
                void reload();
                // The first scan of a new term: the only paid search besides "Scan ใหม่".
                if (alertIds.length) void run({ alertIds });
              }}
              onChanged={() => void reload()}
            />
            <AlertItemsPanel
              projectId={id}
              items={data.items}
              itemTotal={data.itemTotal}
              posts={data.posts}
              project={data.seeding}
              archived={data.project.archived}
              apifyReady={data.apifyReady}
              aiReady={data.aiReady}
              jobs={jobs}
              onChanged={() => void reload()}
            />
          </div>
          <ConfirmDialog
            open={confirmOpen}
            onOpenChange={setConfirmOpen}
            title="Scan ใหม่"
            description={
              data.canSearch
                ? `จะค้น Google ใหม่ให้ ${activeCount} คำที่เปิดอยู่ (ผ่าน DataForSEO) ค่าใช้จ่ายสูงสุด ${thb(data.scanMaxUsd)} ใช้เวลาได้ถึงไม่กี่นาที รอบวันทำงานที่อ่านจาก Google Alerts ไม่มีค่าใช้จ่าย`
                : `เซิร์ฟเวอร์นี้ยังไม่ได้ตั้งค่า DataForSEO จะอ่านได้เฉพาะ ${feedCount} คำที่มีลิงก์ RSS ของ Google Alerts ไม่มีค่าใช้จ่าย`
            }
            confirmLabel="Scan ใหม่"
            onConfirm={() => {
              setConfirmOpen(false);
              void run();
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
