"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Chip, EmptyState, PageHeader, Panel } from "@/components/ds";
import { WM_SAMPLES } from "@/lib/website-monitor/samples";
import type { MaintenanceDto, MonitorsResponse, PersonDto, SettingsDto, SlackChannelDto, SlackStatusDto } from "@/lib/website-monitor/types";
import { ChannelPicker, SLACK_INVITE_COMMAND } from "./ChannelPicker";
import AuditNotifyButton from "./AuditNotifyButton";
import CostSection from "./CostSection";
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

/** A run of test messages waiting for the user's yes: one request body per message. */
interface TestRun {
  title: string;
  description: string;
  bodies: Record<string, unknown>[];
}

/** Slack accepts about one message a second on one webhook, so a run leaves a little more than that between sends. */
const TEST_GAP_MS = 1100;
const TEST_RETRY_MS = 3000;
/** A run stops after this many messages in a row could not be sent: something is wrong with the webhook. */
const TEST_MAX_FAILS_IN_ROW = 3;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Where a test message went, in words: "#name" for a channel, "webhook" otherwise. */
function whereText(r: { via?: string; channelName?: string | null }): string {
  return r.channelName ? `#${r.channelName}` : "webhook";
}

/** error = null when sent, otherwise the reason it was not; where = where it went when it was sent. */
async function sendTest(body: Record<string, unknown>): Promise<{ error: string | null; where: string | null }> {
  try {
    const r = await api<{ ok: boolean; error?: string; via?: string; channelName?: string | null }>(`${API}/settings/test`, { method: "POST", json: body });
    return r.ok ? { error: null, where: whereText(r) } : { error: r.error ?? "ส่งไม่สำเร็จ", where: null };
  } catch (e) {
    return { error: errMsg(e), where: null };
  }
}

export default function SettingsClient({ isAdmin = false }: { isAdmin?: boolean }) {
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
  const [pendingRun, setPendingRun] = useState<TestRun | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; failed: number } | null>(null);
  const [runNote, setRunNote] = useState<string | null>(null);
  const stopRun = useRef(false);
  useEffect(() => {
    stopRun.current = false;
    return () => {
      stopRun.current = true;
    };
  }, []);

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
      const r = await api<{ ok: boolean; error?: string; via?: string; channelName?: string | null }>(`${API}/settings/test`, { method: "POST", json: {} });
      if (r.ok) toast.success(r.channelName ? `ส่งข้อความทดสอบเข้า #${r.channelName} แล้ว` : "ส่งข้อความทดสอบไป Slack แล้ว");
      else toast.error(r.error ?? "ส่งข้อความทดสอบไม่สำเร็จ");
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  function askSamples() {
    setPendingRun({
      title: "ส่งตัวอย่างข้อความทุกรูปแบบ",
      description: `จะส่ง ${WM_SAMPLES.length} ข้อความเข้า Slack (DOWN, WARNING, UP, SLOW, SSL, DOMAIN) เป็นเว็บสมมติ ไม่ tag ใคร ใช้เวลาประมาณ ${Math.ceil((WM_SAMPLES.length * 1.5) / 60)} นาที`,
      bodies: WM_SAMPLES.map((x) => ({ sample: x.key })),
    });
  }

  async function askProjects() {
    setBusy(true);
    try {
      const r = await api<MonitorsResponse>(`${API}/monitors`);
      const total = r.monitors.length;
      if (!total) {
        toast.error("ยังไม่มีเว็บไซต์ในระบบ");
        return;
      }
      setPendingRun({
        title: "ส่งข้อความทดสอบรายโปรเจกต์",
        description: `จะส่ง ${total} ข้อความเข้า Slack ข้อความละ 1 เว็บไซต์ และ tag ผู้ดูแลตัวจริงของแต่ละเว็บ (คนที่ดูแลหลายเว็บจะโดน tag หลายครั้ง) เว็บที่ยังไม่ได้เลือกผู้ดูแลจะขึ้นว่า "ผู้ดูแล: ยังไม่ได้เลือก" ใช้เวลาประมาณ ${Math.ceil((total * 1.5) / 60)} นาที`,
        bodies: r.monitors.map((m, i) => ({ monitorId: m.id, index: i + 1, total })),
      });
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  /** Sends the messages one at a time; the page must stay open until it ends. */
  async function runTests(bodies: Record<string, unknown>[]) {
    setPendingRun(null);
    setRunNote(null);
    stopRun.current = false;
    setBusy(true);
    const total = bodies.length;
    let sent = 0;
    let failed = 0;
    let failsInRow = 0;
    let lastError = "";
    const places = new Set<string>();
    setProgress({ done: 0, total, failed });
    for (let i = 0; i < total && !stopRun.current; i++) {
      let res = await sendTest(bodies[i]);
      if (res.error && !stopRun.current) {
        await pause(TEST_RETRY_MS);
        res = await sendTest(bodies[i]);
      }
      if (res.error) {
        failed++;
        failsInRow++;
        lastError = res.error;
      } else {
        sent++;
        failsInRow = 0;
        if (res.where) places.add(res.where);
      }
      setProgress({ done: i + 1, total, failed });
      if (failsInRow >= TEST_MAX_FAILS_IN_ROW) break;
      if (i < total - 1) await pause(TEST_GAP_MS);
    }
    const placeList = places.size > 0 && places.size <= 6 ? ` (ส่งเข้า ${Array.from(places).join(", ")})` : "";
    const note =
      sent === total
        ? `ส่งครบ ${total} ข้อความแล้ว${placeList}`
        : failsInRow >= TEST_MAX_FAILS_IN_ROW
          ? `ส่งได้ ${sent} จาก ${total} ข้อความ หยุดเพราะส่งไม่สำเร็จ ${TEST_MAX_FAILS_IN_ROW} ครั้งติดกัน (${lastError})`
          : failed
            ? `ส่งได้ ${sent} จาก ${total} ข้อความ ไม่สำเร็จ ${failed} (${lastError})`
            : `ส่งได้ ${sent} จาก ${total} ข้อความ (กดหยุด)`;
    if (sent === total) toast.success(note);
    else toast.error(note);
    setRunNote(note);
    setProgress(null);
    setBusy(false);
  }

  return (
    <div>
      {header}

      <p className="text-sm text-gray-600">
        หน้านี้แบ่งเป็น 2 ส่วน คือ Website Monitor (แจ้งเตือนเว็บล่ม / SSL / โดเมน) และ Site Audit (รายงานหลังสแกน) แต่ละส่วนมีการตั้งค่า Slack ของตัวเอง
        {" "}ไปที่{" "}
        <a href="#wm-part-monitor" className="font-medium text-brand-navy underline">Website Monitor</a>
        {" "}หรือ{" "}
        <a href="#wm-part-audit" className="font-medium text-brand-navy underline">Site Audit</a>
      </p>

      <div className="mt-4">
        <SlackBotSection onChanged={settings.reload} />
      </div>

      <section id="wm-part-monitor" className="mt-8 grid scroll-mt-24 gap-4">
        <div className="border-b border-brand-mist pb-2">
          <h2 className="text-lg font-semibold text-brand-navy">Website Monitor</h2>
          <p className="text-sm text-gray-500">แจ้งเตือนเมื่อเว็บล่ม กลับมาปกติ SSL หรือโดเมนใกล้หมดอายุ</p>
        </div>

        <div className="rounded-2xl bg-brand-mist/60 px-3 py-2.5 text-xs text-gray-600">
          ข้อความของ Website Monitor ส่งเข้า channel ของ Website Monitor ที่เลือกไว้ในแต่ละเว็บ (เลือกได้มากกว่า 1 channel) ถ้าเว็บนั้นยังไม่ได้เลือกจะส่งเข้า channel เริ่มต้น และถ้าไม่มีอีกจะส่งผ่าน webhook
          ข้อความกลุ่มนี้เป็นกลุ่มเดียวที่ tag ผู้ดูแลของเว็บ
        </div>

        <div className="grid gap-4 xl:grid-cols-2">
          <div className="grid min-w-0 content-start gap-4">
            <Panel title="Webhook และการทดลองส่งแจ้งเตือน Website Monitor" subtitle="Webhook ใช้เป็นทางสำรองของแจ้งเตือน Website Monitor เมื่อเว็บยังไม่มี channel ของตัวเอง (รายงาน Site Audit ไม่ส่งผ่าน webhook) ปุ่มทดลองส่งด้านล่างส่งเฉพาะข้อความตัวอย่างของ Website Monitor">
              <div className="mt-3 grid gap-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Chip tone={s.slackWebhookConfigured ? "ok" : "muted"} dot>{s.slackWebhookConfigured ? "Webhook saved" : "No webhook saved"}</Chip>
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
                  <Button variant="outline" disabled={busy || !s.slackWebhookConfigured} onClick={() => setConfirmRemove(true)}>Remove</Button>
                  <Button variant="outline" disabled={busy} onClick={testSlack}>ทดลองส่งแจ้งเตือน Website Monitor</Button>
                </div>
                <p className="text-xs text-gray-500">ปุ่ม Save บันทึกการตั้งค่า Website Monitor ในหน้านี้ทั้งหมด (webhook ประเภทการแจ้งเตือน และค่าเริ่มต้นของ monitor ใหม่)</p>
                <div className="grid gap-2 rounded-2xl bg-brand-mist/60 px-3 py-2.5">
                  <div className="text-sm text-brand-navy">ทดสอบการแจ้งเตือน Website Monitor ทั้งชุด</div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" disabled={busy || !s.slackConfigured} onClick={askSamples}>ส่งตัวอย่าง Website Monitor ทุกรูปแบบ ({WM_SAMPLES.length})</Button>
                    <Button variant="outline" disabled={busy || !s.slackConfigured} onClick={askProjects}>ส่งทดสอบ Website Monitor รายโปรเจกต์ + tag ผู้ดูแล</Button>
                  </div>
                  {progress ? (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>
                        กำลังส่ง {progress.done}/{progress.total}
                        {progress.failed ? ` (ไม่สำเร็จ ${progress.failed})` : ""} อย่าปิดหน้านี้จนกว่าจะส่งครบ
                      </span>
                      <Button variant="outline" size="sm" onClick={() => { stopRun.current = true; }}>หยุด</Button>
                    </div>
                  ) : runNote ? (
                    <div className="text-xs text-gray-500">{runNote}</div>
                  ) : (
                    <div className="text-xs text-gray-500">ตัวอย่างทุกรูปแบบใช้เว็บสมมติและไม่ tag ใคร ส่วนรายโปรเจกต์จะส่งเข้า channel ที่เชื่อมไว้ของแต่ละโปรเจกต์และ tag ผู้ดูแลตัวจริงของแต่ละเว็บ</div>
                  )}
                  <div className="text-xs text-gray-500">ปุ่มทดลองส่งทั้งหมดนี้ส่งเฉพาะข้อความของ Website Monitor ไม่ส่งรายงาน Site Audit</div>
                </div>
              </div>
            </Panel>
          </div>

          <div className="grid min-w-0 content-start gap-4">
            <Panel title="ประเภทการแจ้งเตือน" subtitle="เลือกว่าจะให้ Website Monitor แจ้งเรื่องไหนบ้าง กด Save ที่ส่วน Webhook หรือค่าเริ่มต้นเพื่อบันทึก">
              <div className="mt-3 grid gap-2">
                <Toggle label="แจ้งเมื่อเว็บล่ม" checked={notifyDown} onChange={setNotifyDown} />
                <Toggle label="แจ้งเมื่อเว็บกลับมาปกติ" checked={notifyUp} onChange={setNotifyUp} />
                <Toggle label="แจ้งเมื่อ SSL หรือโดเมนใกล้หมดอายุ" checked={notifySsl} onChange={setNotifySsl} />
              </div>
            </Panel>

            <Panel title="ค่าเริ่มต้นของ monitor ใหม่" subtitle="ใช้เป็นค่าเริ่มต้นตอนเพิ่ม monitor ใหม่ของ Website Monitor">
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
        </div>

        <PeopleSection />

        <MaintenanceSection />
      </section>

      <section id="wm-part-audit" className="mt-8 grid scroll-mt-24 gap-4">
        <div className="border-b border-brand-mist pb-2">
          <h2 className="text-lg font-semibold text-brand-navy">Site Audit</h2>
          <p className="text-sm text-gray-500">รายงานลิงก์เสียและปัญหา SEO ที่ส่งเข้า Slack หลังสแกนแต่ละรอบ</p>
        </div>

        <Panel title="การส่งรายงาน Site Audit" subtitle="รายงาน Site Audit ไม่ tag ผู้ดูแลหรือใครทั้งสิ้น">
          <div className="mt-3 grid gap-3">
            <p className="text-sm text-gray-600">
              รายงานหลังสแกนส่งเข้า channel ของ Site Audit ที่เลือกไว้ในแต่ละเว็บเท่านั้น แยกจาก channel ของ Website Monitor
              เว็บที่ยังไม่ได้เลือก channel ของ Site Audit จะยังไม่ส่งรายงานเข้า Slack (ไม่ส่งเข้า channel ของ Website Monitor channel เริ่มต้น หรือ webhook) รายงานยังดูได้ในหน้า Site Audit ตามปกติ
              เลือก channel ของแต่ละเว็บได้ที่ปุ่มแก้ไข (Edit) ของเว็บนั้นในหัวข้อ &quot;Slack channel ของ Site Audit&quot; หรือเลือกหลายเว็บพร้อมกันในหน้า Monitor
            </p>
            <div className="grid gap-2 rounded-2xl bg-brand-mist/60 px-3 py-2.5">
              <div className="text-sm text-brand-navy">ส่งรายงานเอง</div>
              <div className="text-xs text-gray-500">ส่งรายงาน Site Audit รอบล่าสุดของเว็บที่เลือกเข้า channel ที่เชื่อมไว้ทันที ส่งเฉพาะรายงาน Site Audit ไม่ส่งแจ้งเตือนของ Website Monitor</div>
              <div>
                <AuditNotifyButton />
              </div>
            </div>
          </div>
        </Panel>
      </section>

      {isAdmin ? <div className="mt-8"><CostSection /></div> : null}

      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title="ลบ Slack webhook"
        description="จะไม่มีการแจ้งเตือนไป Slack จนกว่าจะตั้งค่า webhook ใหม่"
        confirmLabel="ลบ"
        busy={busy}
        onConfirm={() => save({ slackWebhookUrl: null }, "ลบ webhook แล้ว")}
      />

      <ConfirmDialog
        open={pendingRun !== null}
        onOpenChange={(open) => { if (!open) setPendingRun(null); }}
        title={pendingRun?.title ?? ""}
        description={pendingRun?.description ?? ""}
        confirmLabel="ส่งเลย"
        busy={busy}
        onConfirm={() => { if (pendingRun) void runTests(pendingRun.bodies); }}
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

/* ───────── Slack bot: channels per website ───────── */

function SlackBotSection({ onChanged }: { onChanged: () => Promise<void> }) {
  const status = useApiData<SlackStatusDto>(`${API}/slack`);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const st = status.data;

  async function put(body: Record<string, unknown>, okText: string): Promise<boolean> {
    setBusy(true);
    try {
      await api(`${API}/slack`, { method: "PUT", json: body });
      toast.success(okText);
      await status.reload();
      await onChanged();
      return true;
    } catch (e) {
      toast.error(errMsg(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function saveToken() {
    const t = token.trim();
    if (!t) { toast.error("กรุณาวาง Bot User OAuth Token"); return; }
    if (await put({ botToken: t }, "เชื่อม Slack แล้ว")) setToken("");
  }

  async function removeToken() {
    if (await put({ botToken: null }, "ลบ Bot token แล้ว")) setConfirmRemove(false);
  }

  function chooseDefault(ch: SlackChannelDto | null) {
    void put({ defaultChannel: ch }, ch ? `ตั้ง #${ch.name} เป็น channel เริ่มต้นแล้ว` : "ล้าง channel เริ่มต้นแล้ว");
  }

  return (
    <Panel title="การเชื่อมต่อ Slack (ใช้ร่วมกัน)" subtitle="ทั้ง Website Monitor และ Site Audit ใช้การเชื่อมต่อนี้ ส่วน channel ของแต่ละเว็บเลือกได้ในหน้าต่าง Add / Edit ของเว็บนั้น (แยกเป็น channel ของ Website Monitor และ channel ของ Site Audit) เลือกจากรายชื่อ channel จริงใน Slack ได้เลย">
      <div className="mt-3 grid gap-3">
        {status.loading && !st ? (
          <LoadingBlock />
        ) : !st ? (
          <p className="text-sm text-gray-500">{status.error ?? "โหลดข้อมูลไม่สำเร็จ"}</p>
        ) : (
          <>
            {!st.storageReady ? (
              <div className="rounded-2xl bg-brand-mist/60 px-3 py-2.5 text-xs text-gray-600">
                ยังไม่ได้สร้างตารางของ Slack channel ในฐานข้อมูลนี้ เจ้าของระบบต้องรันไฟล์ scripts/sql/add-website-monitor-links-channels-tables.sql ก่อน
                ระหว่างนี้แจ้งเตือนของ Website Monitor ยังส่งเข้า webhook ตัวเดียวตามเดิม ส่วนรายงาน Site Audit จะยังไม่ส่งเข้า Slack
              </div>
            ) : null}

            <ol className="grid list-decimal gap-1 pl-5 text-xs text-gray-600">
              <li>เปิด api.slack.com/apps แล้วเลือกแอปที่ใช้อยู่</li>
              <li>ไปที่ OAuth &amp; Permissions แล้วเลื่อนลงไปที่ Bot Token Scopes</li>
              <li>เพิ่ม scope 4 ตัวนี้: chat:write, chat:write.public, channels:read, groups:read</li>
              <li>กด Reinstall to Workspace แล้วอนุญาต</li>
              <li>คัดลอก Bot User OAuth Token (ขึ้นต้นด้วย xoxb-) มาวางในช่องด้านล่างแล้วกด Save</li>
            </ol>

            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Chip tone={st.configured ? "ok" : "muted"} dot>{st.configured ? "เชื่อม Slack แล้ว" : "ยังไม่ได้เชื่อม"}</Chip>
              {st.configured && st.teamName ? <span className="text-xs text-gray-500">เชื่อมกับ workspace: {st.teamName}</span> : null}
              {st.tokenHint ? <span className="text-xs text-gray-500">{st.tokenHint}</span> : null}
            </div>

            <Field label="Bot User OAuth Token" htmlFor="wm-set-bot" hint="วาง token ใหม่เพื่อแทนที่ของเดิม ระบบจะเช็คกับ Slack ก่อนบันทึก และไม่แสดง token กลับมาอีก">
              <Input
                id="wm-set-bot"
                type="password"
                autoComplete="off"
                value={token}
                disabled={busy || !st.storageReady}
                onChange={(e) => setToken(e.target.value)}
                placeholder="xoxb-…"
              />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy || !st.storageReady} onClick={saveToken}>
                {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}Save
              </Button>
              <Button variant="outline" disabled={busy || !st.configured} onClick={() => setConfirmRemove(true)}>Remove</Button>
            </div>

            {st.configured ? (
              <Field label="Channel เริ่มต้น" hint="สำหรับเว็บที่ยังไม่ได้เลือก channel ของ Website Monitor ใช้กับแจ้งเตือนของ Website Monitor เท่านั้น รายงาน Site Audit ไม่ส่งเข้า channel นี้ ต้องเลือก channel ของ Site Audit แยกในแต่ละเว็บ">
                <ChannelPicker
                  key={`${st.teamName ?? ""}${st.tokenHint ?? ""}`}
                  id="wm-set-default-channel"
                  value={st.defaultChannel ? [st.defaultChannel] : []}
                  onChange={(list) => chooseDefault(list[0] ?? null)}
                  single
                  allowDefault
                  defaultLabel="ไม่ตั้ง (ส่งเข้า webhook)"
                  disabled={busy}
                />
              </Field>
            ) : null}

            <p className="text-xs text-gray-500">
              ถ้าเป็น private channel ต้องพิมพ์ {SLACK_INVITE_COMMAND} ใน channel นั้นก่อน บอทจึงจะมองเห็นและส่งข้อความได้ ส่วน public channel ส่งได้เลย
              ถ้ายังไม่ได้ใส่ token แจ้งเตือนของ Website Monitor จะส่งเข้า webhook ตัวเดียวตามเดิม และถ้าส่งเข้า channel ไม่สำเร็จ ระบบจะส่งผ่าน webhook แทน (ถ้ามี) พร้อมบอกสาเหตุ ส่วนรายงาน Site Audit ไม่ส่งผ่าน webhook
            </p>
          </>
        )}
      </div>
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title="ลบ Slack Bot token"
        description="จะลบ Bot token และ channel เริ่มต้น แล้วแจ้งเตือนของ Website Monitor ของทุกเว็บจะกลับไปส่งเข้า webhook ตัวเดียว และรายงาน Site Audit จะหยุดส่งเข้า Slack จนกว่าจะเชื่อมใหม่ ส่วน channel ที่ตั้งไว้ให้แต่ละเว็บจะยังถูกเก็บไว้ ถ้าเชื่อม Slack ใหม่จะกลับมาใช้ได้"
        confirmLabel="ลบ"
        busy={busy}
        onConfirm={() => void removeToken()}
      />
    </Panel>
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
      title="ผู้ดูแล และการแท็กใน Slack"
      subtitle="แท็กเฉพาะในข้อความของ Website Monitor ส่วนรายงาน Site Audit ไม่แท็กใคร เพิ่มคนที่ดูแลเว็บ แล้วเลือกให้แต่ละ monitor ระบบจะแท็กคนนั้นในข้อความแจ้งเตือน หา Member ID ได้ที่ Slack: เปิดโปรไฟล์ของคนนั้น กดปุ่มสามจุด แล้วเลือก Copy member ID (ขึ้นต้นด้วย U) คนที่ถูกแท็กต้องอยู่ใน channel ที่รับแจ้งเตือน"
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
    <Panel title="Maintenance windows" subtitle="ระหว่างช่วงนี้ระบบจะไม่ตรวจและไม่ส่งแจ้งเตือน">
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
