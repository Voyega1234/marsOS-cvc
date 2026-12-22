"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Database, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Chip, EmptyState, PageHeader, Panel, type ChipTone } from "@/components/ds";
import { cn } from "@/lib/utils";
import { formatDuration } from "@/lib/website-monitor/format";
import type { HourBar, MonitorStatus } from "@/lib/website-monitor/types";

export const API = "/api/website-monitor";

/** Native <select> look used across the app (same as Website Builder). */
export const selectCls =
  "h-10 w-full rounded-xl border border-input bg-white/90 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50";

export class ApiError extends Error {
  status: number;
  storageMissing: boolean;
  constructor(message: string, status: number, storageMissing: boolean) {
    super(message);
    this.status = status;
    this.storageMissing = storageMissing;
  }
}

/** Calls an API route and returns its JSON; throws ApiError with the server's message on failure. */
export async function api<T = unknown>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await fetch(url, {
    ...rest,
    headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string; storageMissing?: boolean };
  if (!res.ok) {
    throw new ApiError(data?.error ?? `เกิดข้อผิดพลาด (${res.status})`, res.status, data?.storageMissing === true);
  }
  return data as T;
}

export function errMsg(e: unknown, fallback = "เกิดข้อผิดพลาด"): string {
  return e instanceof Error ? e.message : fallback;
}

/** Date and time in the browser's locale. Only call from client-rendered (post-fetch) output. */
export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "–";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "–";
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" });
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "–";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "–";
  return d.toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "Asia/Bangkok" });
}

/** Seconds since an ISO date, never negative. */
export function secondsSince(iso: string): number {
  return Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
}

export interface FetchState<T> {
  data: T | null;
  error: string | null;
  storageMissing: boolean;
  notFound: boolean;
  loading: boolean;
  reload: () => Promise<void>;
}

/** GET requests on their way, by url. Only requests still running are kept: an answer is never reused once it has arrived. */
const inFlight = new Map<string, Promise<unknown>>();

function trackedGet<T>(url: string): Promise<T> {
  const p = api<T>(url);
  inFlight.set(url, p);
  const done = () => { if (inFlight.get(url) === p) inFlight.delete(url); };
  p.then(done, done);
  return p;
}

function sharedGet<T>(url: string): Promise<T> {
  const running = inFlight.get(url) as Promise<T> | undefined;
  return running ?? trackedGet<T>(url);
}

/**
 * Fetches a JSON url. Reloads when the url changes, and every refreshMs while the tab is visible.
 * Pass null to skip fetching.
 */
export function useApiData<T>(url: string | null, refreshMs?: number): FetchState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [storageMissing, setStorageMissing] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [loading, setLoading] = useState(url !== null);
  const seq = useRef(0);

  const load = useCallback(async (shareInFlight: boolean) => {
    if (url === null) return;
    const mine = ++seq.current;
    try {
      const d = await (shareInFlight ? sharedGet<T>(url) : trackedGet<T>(url));
      if (mine !== seq.current) return;
      setData(d);
      setError(null);
      setStorageMissing(false);
      setNotFound(false);
    } catch (e) {
      if (mine !== seq.current) return;
      const ae = e instanceof ApiError ? e : null;
      setStorageMissing(ae?.storageMissing === true);
      setNotFound(ae?.status === 404);
      setError(errMsg(e));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [url]);

  const reload = useCallback(() => load(false), [load]);

  useEffect(() => {
    if (url === null) { setLoading(false); return; }
    setLoading(true);
    // A first load joins a request for the same url that is already on its way (two cards of one page asking at once).
    void load(true);
  }, [url, load]);

  useEffect(() => {
    if (!refreshMs || url === null) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void reload();
    }, refreshMs);
    return () => clearInterval(t);
  }, [refreshMs, url, reload]);

  return { data, error, storageMissing, notFound, loading, reload };
}

/** Label + control (+ hint) block used by every form. */
export function Field({ label, hint, htmlFor, className, children }: {
  label: ReactNode; hint?: ReactNode; htmlFor?: string; className?: string; children: ReactNode;
}) {
  return (
    <div className={cn("grid gap-1.5", className)}>
      <Label htmlFor={htmlFor} className="text-[13px] text-brand-navy">{label}</Label>
      {children}
      {hint ? <p className="text-xs text-gray-500">{hint}</p> : null}
    </div>
  );
}

/** Shown instead of a page when the website-monitor tables are not in the database yet. */
export function StorageMissingNotice({ title }: { title: string }) {
  return (
    <div>
      <PageHeader eyebrow="Website Monitor" title={title} />
      <Panel>
        <EmptyState
          icon={<Database className="h-6 w-6" />}
          title="ยังไม่ได้สร้างตารางของ Website Monitor"
          description="เจ้าของระบบต้องรันไฟล์ scripts/sql/add-website-monitor-tables.sql ใน Supabase SQL editor ก่อน แล้วโหลดหน้านี้ใหม่"
        />
      </Panel>
    </div>
  );
}

export function LoadError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Panel>
      <EmptyState
        title="โหลดข้อมูลไม่สำเร็จ"
        description={message}
        action={onRetry ? <Button variant="outline" onClick={onRetry}>ลองอีกครั้ง</Button> : undefined}
      />
    </Panel>
  );
}

export function LoadingBlock() {
  return (
    <div className="flex items-center justify-center py-16 text-gray-500">
      <Loader2 className="mr-2 h-5 w-5 animate-spin" />
      <span className="text-sm">กำลังโหลด…</span>
    </div>
  );
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className="mb-2 inline-block text-sm text-brand-blue hover:underline">{children}</Link>;
}

export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel, busy, onConfirm }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!busy) onOpenChange(v); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>ยกเลิก</Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={onConfirm}>
            {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ───────── status helpers ───────── */

const DOT_CLASS: Record<MonitorStatus, string> = {
  UP: "bg-emerald-500",
  DOWN: "bg-red-500",
  PAUSED: "bg-gray-400",
  PENDING: "bg-amber-500",
};

export function StatusDot({ status, className }: { status: MonitorStatus; className?: string }) {
  return <span aria-hidden className={cn("inline-block h-2.5 w-2.5 shrink-0 rounded-full", DOT_CLASS[status], className)} />;
}

export const STATUS_TONE: Record<MonitorStatus, ChipTone> = { UP: "ok", DOWN: "bad", PAUSED: "muted", PENDING: "warn" };

/** Explains the "Blocked" chip: the monitor is Up, but its last check was refused by the site (see blockedNote in check.ts). */
export const BLOCKED_HINT = "เว็บตอบกลับ แต่บล็อกตัวตรวจของ Mars จึงยืนยันได้แค่ว่าเว็บยังตอบ ไม่ได้ยืนยันว่าหน้าเว็บใช้งานได้";

/** "Up 25d", "Down 3m", "Paused", "Pending first check". */
export function statusText(status: MonitorStatus, statusSince: string, verbs = { up: "Up", down: "Down" }): string {
  if (status === "PAUSED") return "Paused";
  if (status === "PENDING") return "Pending first check";
  const d = formatDuration(secondsSince(statusSince));
  return status === "UP" ? `${verbs.up} ${d}` : `${verbs.down} ${d}`;
}

export function StatusChip({ status, children }: { status: MonitorStatus; children?: ReactNode }) {
  const label = status === "UP" ? "Up" : status === "DOWN" ? "Down" : status === "PAUSED" ? "Paused" : "Pending";
  return <Chip tone={STATUS_TONE[status]} dot>{children ?? label}</Chip>;
}

const BAR_CLASS: Record<HourBar["state"], string> = {
  up: "bg-emerald-500",
  partial: "bg-amber-500",
  down: "bg-red-500",
  nodata: "bg-muted",
};

/** The 24-hour strip: one small rounded bar per hour, oldest first. */
export function HourStrip({ bars, className }: { bars: HourBar[]; className?: string }) {
  return (
    <div className={cn("flex h-6 items-end gap-[2px]", className)} role="img" aria-label="Last 24 hours">
      {bars.map((b) => (
        <span
          key={b.start}
          title={`${fmtDateTime(b.start)} · ${b.state === "nodata" ? "no data" : b.downSec > 0 ? `down ${formatDuration(b.downSec)}` : "no downtime"}`}
          className={cn("h-full min-w-[3px] flex-1 rounded-[3px]", BAR_CLASS[b.state])}
        />
      ))}
    </div>
  );
}
