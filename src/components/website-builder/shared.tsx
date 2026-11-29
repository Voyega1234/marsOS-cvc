import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Chip, type ChipTone } from "@/components/ds";
import {
  CONNECTION_STATUS_LABEL, CUSTOMER_STATUS_LABEL, PROJECT_STATUS_LABEL,
  type ConnectionStatus, type CustomerStatus, type ProjectStatus,
} from "@/lib/website-builder/types";

/** Native <select> look used across the module (same as Backlink Management). */
export const selectCls =
  "h-10 w-full rounded-xl border border-input bg-white/90 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50";

/** Calls an API route and returns its JSON; throws an Error with the Thai message on failure. */
export async function api<T = unknown>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await fetch(url, {
    ...rest,
    headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    const err = new Error(data?.error ?? `เกิดข้อผิดพลาด (${res.status})`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export function errMsg(e: unknown, fallback = "เกิดข้อผิดพลาด"): string {
  return e instanceof Error ? e.message : fallback;
}

/** Same output on server and browser (fixed locale and zone), so no hydration mismatch. */
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "short", year: "numeric" }).format(d);
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(d);
}

const PROJECT_TONE: Record<ProjectStatus, ChipTone> = {
  DRAFT: "muted", DESIGNING: "info", IN_REVIEW: "warn", APPROVED: "ok", DEPLOYED: "ok", HANDED_OVER: "ok", ARCHIVED: "muted",
};
export function ProjectStatusChip({ status }: { status: ProjectStatus }) {
  return <Chip tone={PROJECT_TONE[status]} dot>{PROJECT_STATUS_LABEL[status]}</Chip>;
}

export function CustomerStatusChip({ status }: { status: CustomerStatus }) {
  return <Chip tone={status === "ACTIVE" ? "ok" : "muted"} dot>{CUSTOMER_STATUS_LABEL[status]}</Chip>;
}

const CONN_TONE: Record<ConnectionStatus, ChipTone> = { UNVERIFIED: "muted", CONNECTED: "ok", ERROR: "bad", REVOKED: "muted" };
export function ConnectionStatusChip({ status }: { status: ConnectionStatus }) {
  return <Chip tone={CONN_TONE[status]} dot>{CONNECTION_STATUS_LABEL[status]}</Chip>;
}

/** Label + control (+ hint) block used by every form. */
export function Field({ label, hint, htmlFor, className, children }: {
  label: ReactNode; hint?: ReactNode; htmlFor?: string; className?: string; children: ReactNode;
}) {
  return (
    <div className={`grid gap-1.5 ${className ?? ""}`}>
      <Label htmlFor={htmlFor} className="text-[13px] text-brand-navy">{label}</Label>
      {children}
      {hint ? <p className="text-xs text-gray-500">{hint}</p> : null}
    </div>
  );
}

/** Yes / no chip for a detected capability. */
export function YesNoChip({ label, yes }: { label: string; yes: boolean }) {
  return <Chip tone={yes ? "ok" : "muted"}>{label}: {yes ? "มี" : "ไม่มี"}</Chip>;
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
