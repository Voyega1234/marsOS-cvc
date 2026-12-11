"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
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
  type BulkActionBody, type CreateMonitorsBody, type CreateMonitorsResponse, type MonitorDto, type PersonDto, type SlackChannelDto,
  type UpdateMonitorBody,
} from "@/lib/website-monitor/types";
import { ChannelPicker } from "./ChannelPicker";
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

/** The people list for the owner picker; loaded each time the dialog opens. A failure just shows an empty list. */
function usePeople(open: boolean): PersonDto[] | null {
  const [people, setPeople] = useState<PersonDto[] | null>(null);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    api<{ people: PersonDto[] }>(`${API}/people`)
      .then((r) => { if (alive) setPeople(r.people); })
      .catch(() => { if (alive) setPeople([]); });
    return () => { alive = false; };
  }, [open]);
  return people;
}

function OwnerPicker({ idp, people, value, onChange }: { idp: string; people: PersonDto[] | null; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <Field label="ผู้ดูแล (แท็กใน Slack)" htmlFor={`${idp}-owners`}>
      {people === null ? (
        <p className="text-xs text-gray-500">กำลังโหลด…</p>
      ) : people.length === 0 ? (
        <p className="text-xs text-gray-500">
          ยังไม่มีผู้ดูแล เพิ่มได้ที่หน้า{" "}
          <Link href="/website-monitor/settings" className="font-medium text-brand-navy underline">Settings</Link>
        </p>
      ) : (
        <div id={`${idp}-owners`} className="flex flex-wrap gap-2" role="group" aria-label="ผู้ดูแล (แท็กใน Slack)">
          {people.map((p) => {
            const on = value.includes(p.id);
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={on}
                onClick={() => onChange(on ? value.filter((x) => x !== p.id) : [...value, p.id])}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition ${on ? "border-brand-navy bg-brand-navy text-white" : "border-gray-200 bg-brand-mist/60 text-brand-navy hover:bg-brand-mist"}`}
              >
                {p.name}
              </button>
            );
          })}
        </div>
      )}
    </Field>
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
  const [ownerIds, setOwnerIds] = useState<string[]>([]);
  const [channel, setChannel] = useState<SlackChannelDto | null>(null);
  const people = usePeople(open);

  useEffect(() => {
    if (!open) return;
    setResult(null);
    setOwnerIds([]);
    setChannel(null);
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
      if (ownerIds.length) body.ownerIds = ownerIds;
      if (channel) body.slackChannel = channel;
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
          <OwnerPicker idp="wm-add" people={people} value={ownerIds} onChange={setOwnerIds} />
          <Field label="Slack channel" htmlFor="wm-add-channel" hint="channel ที่รับแจ้งเตือนของเว็บเหล่านี้ ถ้าไม่เลือกจะใช้ channel เริ่มต้น">
            <ChannelPicker id="wm-add-channel" value={channel} onChange={setChannel} allowDefault disabled={busy} />
          </Field>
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
  const [ownerIds, setOwnerIds] = useState<string[]>([]);
  const [channel, setChannel] = useState<SlackChannelDto | null>(null);
  const [busy, setBusy] = useState(false);
  const people = usePeople(monitor !== null);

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
    setOwnerIds(monitor.owners.map((o) => o.id));
    setChannel(monitor.slackChannel);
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
        ownerIds,
      };
      // Only sent when changed, so saving a monitor never touches the channel table by accident.
      if ((channel?.id ?? null) !== (monitor.slackChannel?.id ?? null)) body.slackChannel = channel;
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
          <OwnerPicker idp="wm-ed" people={people} value={ownerIds} onChange={setOwnerIds} />
          <Field label="Slack channel" htmlFor="wm-ed-channel" hint="channel ที่รับแจ้งเตือนของเว็บนี้ ถ้าไม่เลือกจะใช้ channel เริ่มต้น">
            <ChannelPicker id="wm-ed-channel" value={channel} onChange={setChannel} allowDefault disabled={busy} />
          </Field>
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

/* ───────── set the Slack channel of several monitors ───────── */

export function BulkChannelDialog({ ids, onOpenChange, onDone }: {
  ids: string[] | null;
  onOpenChange: (v: boolean) => void;
  onDone: () => void;
}) {
  const [channel, setChannel] = useState<SlackChannelDto | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (ids) setChannel(null);
  }, [ids]);

  async function submit() {
    if (!ids) return;
    setBusy(true);
    try {
      const body: BulkActionBody = { ids, action: "channel", slackChannel: channel };
      const r = await api<{ ok: true; affected: number }>(`${API}/monitors/bulk`, { method: "POST", json: body });
      toast.success(channel ? `ตั้ง #${channel.name} ให้ ${r.affected} รายการแล้ว` : `ใช้ channel เริ่มต้นกับ ${r.affected} รายการแล้ว`);
      onOpenChange(false);
      onDone();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={ids !== null} onOpenChange={(v) => { if (!busy) onOpenChange(v); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>ตั้ง Slack channel</DialogTitle>
          <DialogDescription>
            ข้อความแจ้งเตือนของเว็บที่เลือก {ids?.length ?? 0} รายการจะส่งเข้า channel นี้ เลือก &quot;ใช้ channel เริ่มต้น&quot; เพื่อล้างค่าที่เคยตั้งไว้
          </DialogDescription>
        </DialogHeader>
        {ids ? <ChannelPicker id="wm-bulk-channel" value={channel} onChange={setChannel} allowDefault disabled={busy} /> : null}
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>ยกเลิก</Button>
          <Button type="button" disabled={busy} onClick={submit}>
            {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
            ตั้งค่า
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
