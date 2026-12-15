"use client";

import { useMemo, useState } from "react";
import { Bell, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { LinksOverviewResponse } from "@/lib/website-monitor/links/types";
import { API, Field, api, errMsg, fmtDateTime, selectCls, useApiData } from "./shared";

interface Preview {
  via: "channel" | "default" | "webhook" | "none";
  channelNames: string[];
  /** Why nothing would be sent (via "none"). */
  reason?: string | null;
}

interface SendResult {
  ok: boolean;
  error: string | null;
  via: "channel" | "default" | "webhook" | "none";
  channelName: string | null;
}

function whereText(p: Preview): string {
  if (p.via === "webhook") return "ส่งเข้า: webhook";
  return `ส่งเข้า: ${p.channelNames.map((n) => `#${n}`).join(", ")}`;
}

/**
 * Sends the latest Site Audit report of one site to Slack by hand (Site Audit channels only, nobody is tagged).
 * Without monitorId the dialog asks which site; with monitorId it is the test button of that one site.
 */
export default function AuditNotifyButton({
  label = "ทดลองส่งรายงาน Site Audit",
  variant = "outline",
  size,
  monitorId,
  monitorName,
}: {
  label?: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  monitorId?: string;
  monitorName?: string;
}) {
  const fixed = !!monitorId;
  const [open, setOpen] = useState(false);
  const [siteId, setSiteId] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ tone: "ok" | "warn" | "bad"; text: string } | null>(null);

  const { data, error, loading } = useApiData<LinksOverviewResponse>(open && !fixed ? `${API}/links` : null);
  const sites = useMemo(
    () =>
      ((data?.monitors ?? []) as (LinksOverviewResponse["monitors"][number] & { auditFinishedAt?: string | null })[])
        .filter((m) => !!m.auditFinishedAt)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [data],
  );
  const picked = sites.find((s) => s.id === siteId) ?? null;

  function onOpenChange(v: boolean) {
    if (busy) return;
    setOpen(v);
    if (!v) {
      setSiteId("");
      setPreview(null);
      setPreviewError(null);
      setResult(null);
    }
  }

  async function pick(id: string) {
    setSiteId(id);
    setPreview(null);
    setPreviewError(null);
    setResult(null);
    if (!id) return;
    setPreviewLoading(true);
    try {
      const p = await api<Preview>(`${API}/links/${encodeURIComponent(id)}/notify`);
      setPreview(p);
    } catch (e) {
      setPreviewError(errMsg(e));
    } finally {
      setPreviewLoading(false);
    }
  }

  async function send() {
    if (!siteId || busy) return;
    setBusy(true);
    setResult(null);
    try {
      const r = await api<SendResult>(`${API}/links/${encodeURIComponent(siteId)}/notify`, { method: "POST" });
      const where = r.via === "webhook" ? "webhook" : r.channelName ? `#${r.channelName}` : "Slack";
      if (r.ok && !r.error) {
        const text = `ส่งรายงานเข้า ${where} แล้ว`;
        setResult({ tone: "ok", text });
        toast.success(text);
      } else if (r.ok) {
        const text = `ส่งรายงานเข้า ${where} แล้ว แต่มีข้อสังเกต: ${r.error}`;
        setResult({ tone: "warn", text });
        toast.success(`ส่งรายงานเข้า ${where} แล้ว`, { description: r.error ?? undefined });
      } else {
        const text = r.error || "ส่งไม่สำเร็จ";
        setResult({ tone: "bad", text });
        toast.error(text);
      }
    } catch (e) {
      const text = errMsg(e);
      setResult({ tone: "bad", text });
      toast.error(text);
    } finally {
      setBusy(false);
    }
  }

  function openDialog() {
    setOpen(true);
    if (monitorId) void pick(monitorId);
  }

  const notConnected = preview !== null && preview.via === "none";
  const canSend = !!siteId && !!preview && !notConnected && !previewLoading && !busy;
  const toneCls = result?.tone === "ok" ? "text-emerald-700" : result?.tone === "warn" ? "text-amber-700" : "text-red-700";
  const status = (
    <>
      {previewLoading ? <p className="text-sm text-gray-500">กำลังตรวจปลายทาง...</p> : null}
      {previewError ? <p className="text-sm text-red-700">{previewError}</p> : null}
      {preview && !notConnected ? <p className="text-sm text-brand-navy">{whereText(preview)}</p> : null}
      {notConnected ? (
        <p className="text-sm text-amber-700">
          {preview?.reason || "เว็บนี้ยังไม่ได้เลือก Slack channel ของ Site Audit จึงยังส่งรายงานเข้า Slack ไม่ได้ เลือก channel ได้ที่ปุ่ม Edit ของเว็บ"}
        </p>
      ) : null}
      {result ? <p className={`text-sm ${toneCls}`}>{result.text}</p> : null}
    </>
  );

  return (
    <>
      <Button type="button" variant={variant} size={size} onClick={openDialog}>
        <Bell className="mr-1.5 h-4 w-4" />
        {label}
      </Button>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>ทดลองส่งรายงาน Site Audit เข้า Slack</DialogTitle>
            <DialogDescription>
              ส่งรายงาน Site Audit รอบล่าสุดของเว็บที่เลือกเข้า Slack channel ของ Site Audit ของเว็บนั้นทันที ส่งเฉพาะรายงาน Site Audit เท่านั้น ไม่ส่งเข้า channel ของ Website Monitor และไม่ tag ผู้ดูแล
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            {fixed ? (
              <>
                {monitorName ? <p className="text-sm text-gray-600">เว็บไซต์: {monitorName}</p> : null}
                {status}
              </>
            ) : loading && !data ? (
              <p className="text-sm text-gray-500">กำลังโหลด...</p>
            ) : error && !data ? (
              <p className="text-sm text-red-700">{error}</p>
            ) : sites.length === 0 ? (
              <p className="text-sm text-gray-600">ยังไม่มีเว็บที่มีรายงาน Site Audit ให้สแกนให้เสร็จ 1 รอบก่อน</p>
            ) : (
              <>
                <Field label="เว็บไซต์" htmlFor="audit-notify-site">
                  <select id="audit-notify-site" className={selectCls} value={siteId} disabled={busy} onChange={(e) => void pick(e.target.value)}>
                    <option value="">เลือกเว็บ</option>
                    {sites.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </Field>
                {picked ? <p className="text-xs text-gray-500">รายงานล่าสุด: {fmtDateTime(picked.auditFinishedAt)}</p> : null}
                {status}
              </>
            )}
          </div>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>ปิด</Button>
            {fixed || sites.length > 0 ? (
              <Button type="button" disabled={!canSend} onClick={send}>
                {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
                ส่งเข้า Slack
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
