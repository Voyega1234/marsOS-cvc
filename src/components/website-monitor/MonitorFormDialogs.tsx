"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { intervalLabel } from "@/lib/website-monitor/format";
import {
  INTERVAL_OPTIONS, TIMEOUT_OPTIONS,
  type CreateMonitorsBody, type CreateMonitorsResponse, type MonitorDto, type UpdateMonitorBody,
} from "@/lib/website-monitor/types";
import { API, Field, api, errMsg, selectCls } from "./shared";

type Mode = "present" | "absent";

export function IntervalSelect({ id, value, onChange, disabled }: { id: string; value: number; onChange: (v: number) => void; disabled?: boolean }) {
  return (
    <select id={id} className={selectCls} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))}>
      {INTERVAL_OPTIONS.map((s) => <option key={s} value={s}>{intervalLabel(s)}</option>)}
    </select>
  );
}

export function TimeoutSelect({ id, value, onChange, disabled }: { id: string; value: number; onChange: (v: number) => void; disabled?: boolean }) {
  return (
    <select id={id} className={selectCls} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))}>
      {TIMEOUT_OPTIONS.map((ms) => <option key={ms} value={ms}>{ms / 1000} s</option>)}
    </select>
  );
}

function KeywordFields({ idp, keyword, mode, slow, onKeyword, onMode, onSlow }: {
  idp: string; keyword: string; mode: Mode; slow: string;
  onKeyword: (v: string) => void; onMode: (v: Mode) => void; onSlow: (v: string) => void;
}) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
        <Field label="Keyword (ไม่บังคับ)" htmlFor={`${idp}-kw`} hint="ตรวจว่าหน้าเว็บมี หรือไม่มี ข้อความนี้">
          <Input id={`${idp}-kw`} value={keyword} maxLength={200} onChange={(e) => onKeyword(e.target.value)} />
        </Field>
        <Field label="เงื่อนไข" htmlFor={`${idp}-mode`}>
          <select id={`${idp}-mode`} className={selectCls} value={mode} onChange={(e) => onMode(e.target.value as Mode)}>
            <option value="present">ต้องมีข้อความนี้</option>
            <option value="absent">ต้องไม่มีข้อความนี้</option>
          </select>
        </Field>
      </div>
      <Field label="เตือนเมื่อตอบช้ากว่า (ms, ไม่บังคับ)" htmlFor={`${idp}-slow`}>
        <Input id={`${idp}-slow`} type="number" min={100} step={100} value={slow} onChange={(e) => onSlow(e.target.value)} placeholder="เช่น 3000" />
      </Field>
    </>
  );
}

function parseSlow(v: string): number | null {
  const n = Number(v);
  return v.trim() && Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/* ───────── add monitors (bulk) ───────── */

export function AddMonitorsDialog({ open, onOpenChange, defaults, onDone }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  defaults?: { intervalSec: number; timeoutMs: number };
  onDone: () => void;
}) {
  const [urls, setUrls] = useState("");
  const [intervalSec, setIntervalSec] = useState<number>(defaults?.intervalSec ?? 300);
  const [timeoutMs, setTimeoutMs] = useState<number>(defaults?.timeoutMs ?? 15000);
  const [keyword, setKeyword] = useState("");
  const [mode, setMode] = useState<Mode>("present");
  const [slow, setSlow] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CreateMonitorsResponse | null>(null);

  useEffect(() => {
    if (!open) return;
    setResult(null);
    if (defaults) { setIntervalSec(defaults.intervalSec); setTimeoutMs(defaults.timeoutMs); }
  }, [open, defaults]);

  async function submit() {
    if (!urls.trim()) { toast.error("กรุณาใส่ URL อย่างน้อย 1 บรรทัด"); return; }
    setBusy(true);
    try {
      const body: CreateMonitorsBody = { urls, intervalSec, timeoutMs };
      if (keyword.trim()) { body.keyword = keyword.trim(); body.keywordMode = mode; }
      const sl = parseSlow(slow);
      if (sl !== null) body.slowThresholdMs = sl;
      const r = await api<CreateMonitorsResponse>(`${API}/monitors`, { method: "POST", json: body });
      toast.success(`เพิ่มแล้ว ${r.created} รายการ`);
      onDone();
      if (r.skipped.length === 0) {
        setUrls("");
        onOpenChange(false);
      } else {
        setResult(r);
        setUrls(r.skipped.map((s) => s.url).join("\n"));
      }
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!busy) onOpenChange(v); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add monitors</DialogTitle>
          <DialogDescription>ใส่ URL บรรทัดละ 1 เว็บไซต์ ถ้าไม่ใส่ http หรือ https ระบบจะใช้ https</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Field label="URL (หนึ่งบรรทัดต่อหนึ่งเว็บ)" htmlFor="wm-add-urls">
            <Textarea id="wm-add-urls" rows={5} value={urls} onChange={(e) => setUrls(e.target.value)} placeholder={"example.com\nhttps://client-site.co.th"} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="ตรวจทุก" htmlFor="wm-add-int"><IntervalSelect id="wm-add-int" value={intervalSec} onChange={setIntervalSec} /></Field>
            <Field label="Timeout" htmlFor="wm-add-to"><TimeoutSelect id="wm-add-to" value={timeoutMs} onChange={setTimeoutMs} /></Field>
          </div>
          <KeywordFields idp="wm-add" keyword={keyword} mode={mode} slow={slow} onKeyword={setKeyword} onMode={setMode} onSlow={setSlow} />
          {result ? (
            <div className="rounded-2xl bg-brand-mist/60 p-3 text-sm">
              <p className="font-medium text-brand-navy">เพิ่มแล้ว {result.created} รายการ ข้าม {result.skipped.length} รายการ</p>
              <ul className="mt-2 grid gap-1 text-xs text-gray-600">
                {result.skipped.map((s) => (
                  <li key={s.url} className="break-all"><span className="font-medium">{s.url}</span> · {s.reason}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>{result ? "ปิด" : "ยกเลิก"}</Button>
          <Button type="button" disabled={busy} onClick={submit}>
            {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
            เพิ่ม
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ───────── edit one monitor ───────── */

export function EditMonitorDialog({ monitor, onOpenChange, onSaved }: {
  monitor: MonitorDto | null;
  onOpenChange: (v: boolean) => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [intervalSec, setIntervalSec] = useState<number>(300);
  const [timeoutMs, setTimeoutMs] = useState<number>(15000);
  const [keyword, setKeyword] = useState("");
  const [mode, setMode] = useState<Mode>("present");
  const [slow, setSlow] = useState("");
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!monitor) return;
    setName(monitor.name);
    setUrl(monitor.url);
    setIntervalSec(monitor.intervalSec);
    setTimeoutMs(monitor.timeoutMs);
    setKeyword(monitor.keyword ?? "");
    setMode(monitor.keywordMode);
    setSlow(monitor.slowThresholdMs ? String(monitor.slowThresholdMs) : "");
    setNotify(monitor.notify);
  }, [monitor]);

  async function submit() {
    if (!monitor) return;
    if (!name.trim() || !url.trim()) { toast.error("กรุณาระบุชื่อและ URL"); return; }
    setBusy(true);
    try {
      const body: UpdateMonitorBody = {
        name: name.trim(),
        url: url.trim(),
        intervalSec,
        timeoutMs,
        keyword: keyword.trim() ? keyword.trim() : null,
        keywordMode: mode,
        slowThresholdMs: parseSlow(slow),
        notify,
      };
      await api(`${API}/monitors/${monitor.id}`, { method: "PATCH", json: body });
      toast.success("บันทึกแล้ว");
      onOpenChange(false);
      onSaved();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={monitor !== null} onOpenChange={(v) => { if (!busy) onOpenChange(v); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit monitor</DialogTitle>
          <DialogDescription>แก้ไขการตั้งค่าการตรวจเว็บไซต์นี้</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Field label="ชื่อ" htmlFor="wm-ed-name"><Input id="wm-ed-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="URL" htmlFor="wm-ed-url"><Input id="wm-ed-url" value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="ตรวจทุก" htmlFor="wm-ed-int"><IntervalSelect id="wm-ed-int" value={intervalSec} onChange={setIntervalSec} /></Field>
            <Field label="Timeout" htmlFor="wm-ed-to"><TimeoutSelect id="wm-ed-to" value={timeoutMs} onChange={setTimeoutMs} /></Field>
          </div>
          <KeywordFields idp="wm-ed" keyword={keyword} mode={mode} slow={slow} onKeyword={setKeyword} onMode={setMode} onSlow={setSlow} />
          <label className="flex items-center justify-between gap-3 rounded-2xl bg-brand-mist/60 px-3 py-2.5 text-sm text-brand-navy">
            แจ้งเตือนเมื่อเว็บนี้มีปัญหา
            <Switch checked={notify} onCheckedChange={setNotify} />
          </label>
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>ยกเลิก</Button>
          <Button type="button" disabled={busy} onClick={submit}>
            {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
            บันทึก
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
