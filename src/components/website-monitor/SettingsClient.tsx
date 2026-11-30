"use client";

import { useEffect, useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Chip, EmptyState, PageHeader, Panel } from "@/components/ds";
import type { MaintenanceDto, MonitorsResponse, PersonDto, SettingsDto } from "@/lib/website-monitor/types";
import { IntervalSelect, TimeoutSelect } from "./MonitorFormDialogs";
import {
  API, ConfirmDialog, Field, LoadError, LoadingBlock, StorageMissingNotice,
  api, errMsg, fmtDateTime, selectCls, useApiData,
} from "./shared";

interface SettingsPut {
  slackWebhookUrl?: string | null;
  defaultIntervalSec: number;
  defaultTimeoutMs: number;
  confirmFailures: number;
  notifyDown: boolean;
  notifyUp: boolean;
  notifySsl: boolean;
}

export default function SettingsClient() {
  const settings = useApiData<{ settings: SettingsDto }>(`${API}/settings`);

  const [webhook, setWebhook] = useState("");
  const [intervalSec, setIntervalSec] = useState<number>(300);
  const [timeoutMs, setTimeoutMs] = useState<number>(15000);
  const [confirmFailures, setConfirmFailures] = useState(2);
  const [notifyDown, setNotifyDown] = useState(true);
  const [notifyUp, setNotifyUp] = useState(true);
  const [notifySsl, setNotifySsl] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const s = settings.data?.settings ?? null;
  useEffect(() => {
    if (!s) return;
    setIntervalSec(s.defaultIntervalSec);
    setTimeoutMs(s.defaultTimeoutMs);
    setConfirmFailures(s.confirmFailures);
    setNotifyDown(s.notifyDown);
    setNotifyUp(s.notifyUp);
    setNotifySsl(s.notifySsl);
  }, [s]);

  if (settings.storageMissing) return <StorageMissingNotice title="Settings" />;

  const header = <PageHeader eyebrow="Website Monitor" title="Settings" subtitle="ตั้งค่าการแจ้งเตือน Slack ค่าเริ่มต้น และช่วงปิดปรับปรุง" />;
  if (settings.loading && !s) return <div>{header}<LoadingBlock /></div>;
  if (!s) return <div>{header}<LoadError message={settings.error ?? "ไม่พบข้อมูล"} onRetry={settings.reload} /></div>;


  async function save(extra?: { slackWebhookUrl: string | null }, okText = "บันทึกแล้ว") {
    setBusy(true);
    try {
      const body: SettingsPut = { defaultIntervalSec: intervalSec, defaultTimeoutMs: timeoutMs, confirmFailures, notifyDown, notifyUp, notifySsl, ...extra };
      await api(`${API}/settings`, { method: "PUT", json: body });
      toast.success(okText);
      setWebhook("");
      setConfirmRemove(false);
      await settings.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  function saveAll() {
    const url = webhook.trim();
    return save(url ? { slackWebhookUrl: url } : undefined);
  }

  async function testSlack() {
    setBusy(true);
    try {
      const r = await api<{ ok: boolean; error?: string }>(`${API}/settings/test`, { method: "POST", json: {} });
      if (r.ok) toast.success("ส่งข้อความทดสอบไป Slack แล้ว");
      else toast.error(r.error ?? "ส่งข้อความทดสอบไม่สำเร็จ");
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      {header}

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Slack" subtitle="แจ้งเตือนเมื่อเว็บล่ม กลับมาปกติ หรือ SSL / โดเมนใกล้หมดอายุ">
          <div className="mt-3 grid gap-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Chip tone={s.slackConfigured ? "ok" : "muted"} dot>{s.slackConfigured ? "Webhook saved" : "No webhook saved"}</Chip>
              {s.slackWebhookHint ? <span className="text-xs text-gray-500">{s.slackWebhookHint}</span> : null}
            </div>
            <Field label="Slack webhook URL" htmlFor="wm-set-hook" hint="วาง URL ใหม่เพื่อแทนที่ของเดิม เว้นว่างไว้ถ้าจะใช้ของเดิม">
              <Input
                id="wm-set-hook"
                type="password"
                autoComplete="off"
                value={webhook}
                onChange={(e) => setWebhook(e.target.value)}
                placeholder="https://hooks.slack.com/services/…"
              />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} onClick={saveAll}>
                {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}Save
              </Button>
              <Button variant="outline" disabled={busy || !s.slackConfigured} onClick={() => setConfirmRemove(true)}>Remove</Button>
              <Button variant="outline" disabled={busy} onClick={testSlack}>Test notification</Button>
            </div>
            <div className="grid gap-2">
              <Toggle label="แจ้งเมื่อเว็บล่ม" checked={notifyDown} onChange={setNotifyDown} />
              <Toggle label="แจ้งเมื่อเว็บกลับมาปกติ" checked={notifyUp} onChange={setNotifyUp} />
              <Toggle label="แจ้งเมื่อ SSL หรือโดเมนใกล้หมดอายุ" checked={notifySsl} onChange={setNotifySsl} />
            </div>
          </div>
        </Panel>

        <Panel title="Defaults for new monitors" subtitle="ใช้เป็นค่าเริ่มต้นตอนเพิ่ม monitor ใหม่">
          <div className="mt-3 grid gap-3">
            <Field label="ตรวจทุก" htmlFor="wm-set-int"><IntervalSelect id="wm-set-int" value={intervalSec} onChange={setIntervalSec} /></Field>
            <Field label="Timeout" htmlFor="wm-set-to"><TimeoutSelect id="wm-set-to" value={timeoutMs} onChange={setTimeoutMs} /></Field>
            <Field label="Failed checks before alerting" htmlFor="wm-set-cf" hint="ต้องตรวจพลาดติดกันกี่ครั้งจึงนับว่าเว็บล่มและแจ้งเตือน">
              <select id="wm-set-cf" className={selectCls} value={confirmFailures} onChange={(e) => setConfirmFailures(Number(e.target.value))}>
                {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </Field>
            <div>
              <Button disabled={busy} onClick={saveAll}>
                {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}Save
              </Button>
            </div>
          </div>
        </Panel>
      </div>

      <PeopleSection />

      <MaintenanceSection />

      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title="ลบ Slack webhook"
        description="จะไม่มีการแจ้งเตือนไป Slack จนกว่าจะตั้งค่า webhook ใหม่"
        confirmLabel="ลบ"
        busy={busy}
        onConfirm={() => save({ slackWebhookUrl: null }, "ลบ webhook แล้ว")}
      />
    </div>
  );
}

function Toggle({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="flex items-center justify-between gap-3 rounded-2xl bg-brand-mist/60 px-3 py-2.5 text-sm text-brand-navy">
      {label}
      <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </label>
  );
}

/* ───────── people tagged in Slack ───────── */

function PeopleSection() {
  const list = useApiData<{ people: PersonDto[] }>(`${API}/people`);
  const [name, setName] = useState("");
  const [memberId, setMemberId] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  async function add() {
    if (!name.trim() || !memberId.trim()) { toast.error("กรุณากรอกชื่อและ Slack Member ID"); return; }
    setBusy(true);
    try {
      await api(`${API}/people`, { method: "POST", json: { name: name.trim(), slackMemberId: memberId.trim() } });
      toast.success("เพิ่มผู้ดูแลแล้ว");
      setName(""); setMemberId("");
      await list.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    try {
      await api(`${API}/people/${id}`, { method: "DELETE" });
      toast.success("ลบแล้ว");
      setDeleteId(null);
      await list.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const people = list.data?.people ?? [];

  return (
    <Panel
      title="ผู้ดูแล (แท็กใน Slack)"
      subtitle="เพิ่มคนที่ดูแลเว็บ แล้วเลือกให้แต่ละ monitor ระบบจะแท็กคนนั้นในข้อความแจ้งเตือน หา Member ID ได้ที่ Slack: เปิดโปรไฟล์ของคนนั้น กดปุ่มสามจุด แล้วเลือก Copy member ID (ขึ้นต้นด้วย U) คนที่ถูกแท็กต้องอยู่ใน channel ที่รับแจ้งเตือน"
      className="mt-4"
    >
      <div className="mt-3 grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div>
          {list.loading && !list.data ? (
            <LoadingBlock />
          ) : list.error && !list.data ? (
            <p className="text-sm text-gray-500">{list.error}</p>
          ) : people.length === 0 ? (
            <EmptyState title="ยังไม่มีผู้ดูแล" className="py-6" />
          ) : (
            <ul className="grid gap-2">
              {people.map((p) => (
                <li key={p.id} className="flex items-start justify-between gap-3 rounded-2xl bg-brand-mist/60 px-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium text-brand-navy">{p.name}</div>
                    <div className="break-all text-xs text-gray-500">{p.slackMemberId}</div>
                    <div className="text-xs text-gray-500">ดูแล {p.monitorCount} monitor</div>
                  </div>
                  <Button variant="outline" size="sm" className="shrink-0" disabled={busy} onClick={() => setDeleteId(p.id)}>ลบ</Button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="grid content-start gap-3">
          <Field label="ชื่อ" htmlFor="wm-pp-name"><Input id="wm-pp-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Slack Member ID" htmlFor="wm-pp-id">
            <Input id="wm-pp-id" value={memberId} maxLength={40} autoComplete="off" onChange={(e) => setMemberId(e.target.value)} placeholder="U012ABCDEF" />
          </Field>
          <div>
            <Button disabled={busy} onClick={add}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}เพิ่ม
            </Button>
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={deleteId !== null}
        onOpenChange={(v) => { if (!v) setDeleteId(null); }}
        title="ลบผู้ดูแล"
        description="จะเอาคนนี้ออกจากทุก monitor และไม่ถูกแท็กในข้อความแจ้งเตือนอีก"
        confirmLabel="ลบ"
        busy={busy}
        onConfirm={() => deleteId && remove(deleteId)}
      />
    </Panel>
  );
}

/* ───────── maintenance windows ───────── */

function windowState(w: MaintenanceDto): { label: string; tone: "ok" | "warn" | "muted" } {
  const now = Date.now();
  if (new Date(w.endsAt).getTime() < now) return { label: "Ended", tone: "muted" };
  if (new Date(w.startsAt).getTime() > now) return { label: "Upcoming", tone: "warn" };
  return { label: "Active", tone: "ok" };
}

function MaintenanceSection() {
  const list = useApiData<{ windows: MaintenanceDto[] }>(`${API}/maintenance`);
  const monitors = useApiData<MonitorsResponse>(`${API}/monitors`);
  const [title, setTitle] = useState("");
  const [monitorId, setMonitorId] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  async function add() {
    if (!title.trim() || !startsAt || !endsAt) { toast.error("กรุณากรอกหัวข้อ เวลาเริ่ม และเวลาสิ้นสุด"); return; }
    const start = new Date(startsAt);
    const end = new Date(endsAt);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) { toast.error("เวลาสิ้นสุดต้องหลังเวลาเริ่ม"); return; }
    setBusy(true);
    try {
      await api(`${API}/maintenance`, {
        method: "POST",
        json: { title: title.trim(), monitorId: monitorId || null, startsAt: start.toISOString(), endsAt: end.toISOString() },
      });
      toast.success("เพิ่มช่วงปิดปรับปรุงแล้ว");
      setTitle(""); setStartsAt(""); setEndsAt(""); setMonitorId("");
      await list.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    try {
      await api(`${API}/maintenance/${id}`, { method: "DELETE" });
      toast.success("ลบแล้ว");
      setDeleteId(null);
      await list.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const windows = list.data?.windows ?? [];

  return (
    <Panel title="Maintenance windows" subtitle="ระหว่างช่วงนี้ระบบจะไม่ตรวจและไม่ส่งแจ้งเตือน" className="mt-4">
      <div className="mt-3 grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div>
          {list.loading && !list.data ? (
            <LoadingBlock />
          ) : list.error && !list.data ? (
            <p className="text-sm text-gray-500">{list.error}</p>
          ) : windows.length === 0 ? (
            <EmptyState title="ยังไม่มีช่วงปิดปรับปรุง" className="py-6" />
          ) : (
            <ul className="grid gap-2">
              {windows.map((w) => {
                const st = windowState(w);
                return (
                  <li key={w.id} className="flex items-start justify-between gap-3 rounded-2xl bg-brand-mist/60 px-3 py-2.5 text-sm">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-brand-navy">{w.title}</span>
                        <Chip tone={st.tone}>{st.label}</Chip>
                      </div>
                      <div className="text-xs text-gray-500">{w.monitorName ?? "All monitors"}</div>
                      <div className="text-xs text-gray-500">{fmtDateTime(w.startsAt)} – {fmtDateTime(w.endsAt)}</div>
                    </div>
                    <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" aria-label="Delete" disabled={busy} onClick={() => setDeleteId(w.id)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="grid content-start gap-3">
          <Field label="หัวข้อ" htmlFor="wm-mw-title"><Input id="wm-mw-title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="Monitor" htmlFor="wm-mw-mon">
            <select id="wm-mw-mon" className={selectCls} value={monitorId} onChange={(e) => setMonitorId(e.target.value)}>
              <option value="">All monitors</option>
              {(monitors.data?.monitors ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="เริ่ม" htmlFor="wm-mw-start"><Input id="wm-mw-start" type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} /></Field>
            <Field label="สิ้นสุด" htmlFor="wm-mw-end"><Input id="wm-mw-end" type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} /></Field>
          </div>
          <div>
            <Button disabled={busy} onClick={add}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}เพิ่มช่วงปิดปรับปรุง
            </Button>
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={deleteId !== null}
        onOpenChange={(v) => { if (!v) setDeleteId(null); }}
        title="ลบช่วงปิดปรับปรุง"
        description="ระบบจะกลับมาตรวจและแจ้งเตือนตามปกติ"
        confirmLabel="ลบ"
        busy={busy}
        onConfirm={() => deleteId && remove(deleteId)}
      />
    </Panel>
  );
}
