"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Loader2, RefreshCw, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Panel } from "@/components/ds";
import {
  ALERT_SEND_HOURS,
  type AlertSendResult,
  type AlertSettingsDTO,
  type AlertsPage,
  type SlackChannelOption,
} from "@/lib/seeding/alerts/types";
import { SD_API, Field, api, errMsg, fmtDateTime, selectCls, thb } from "../shared";

const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;

export default function AlertSettingsPanel({ projectId, page, onSaved }: {
  projectId: string;
  page: AlertsPage;
  onSaved: () => void;
}) {
  const { canSearch, slackReady, scanMaxUsd } = page;
  // Active terms the working-day round cannot read: they have no Google Alerts feed.
  const noFeed = page.alerts.filter((a) => a.active && !a.feedUrl).length;
  // The settings shown. A change shows at once, then is saved; a failed save puts the old value back.
  const [s, setS] = useState<AlertSettingsDTO>(page.settings);
  const pending = useRef(0);
  useEffect(() => {
    if (pending.current === 0) setS(page.settings);
  }, [page.settings]);

  const [channels, setChannels] = useState<SlackChannelOption[]>([]);
  const [channelsNote, setChannelsNote] = useState<string | null>(null);
  const [loadingChannels, setLoadingChannels] = useState(false);
  const [sending, setSending] = useState(false);

  const loadChannels = useCallback(async (refresh: boolean) => {
    setLoadingChannels(true);
    try {
      const r = await api<{ channels: SlackChannelOption[]; truncated?: boolean }>(`${SD_API}/slack/channels${refresh ? "?refresh=1" : ""}`);
      setChannels(r.channels);
      setChannelsNote(r.truncated ? "แสดงเฉพาะส่วนแรกของรายการ channel" : null);
    } catch (e) {
      setChannelsNote(errMsg(e));
    } finally {
      setLoadingChannels(false);
    }
  }, []);

  useEffect(() => {
    if (slackReady) void loadChannels(false);
  }, [slackReady, loadChannels]);

  async function save(patch: Partial<Pick<AlertSettingsDTO, "dailyEnabled" | "sendHour" | "useNews" | "useWeb" | "slackChannelId" | "slackChannelName">>) {
    const before = s;
    setS({ ...s, ...patch });
    pending.current++;
    try {
      const saved = await api<AlertSettingsDTO>(`${SD_API}/projects/${projectId}/alerts/settings`, { method: "PUT", json: patch });
      if (pending.current === 1) setS(saved);
    } catch (e) {
      setS(before);
      toast.error(`บันทึกไม่สำเร็จ ${errMsg(e)}`);
    } finally {
      pending.current--;
      onSaved();
    }
  }

  async function sendNow() {
    setSending(true);
    try {
      const r = await api<AlertSendResult>(`${SD_API}/projects/${projectId}/alerts/send`, { method: "POST" });
      if (r.sent) toast.success(`ส่งแล้ว ${r.items} รายการ`);
      else toast.info(r.reason ?? "ไม่มีรายการที่ต้องส่ง");
      onSaved();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setSending(false);
    }
  }

  const chosen = channels.find((c) => c.id === s.slackChannelId) ?? null;
  const savedMissing = s.slackChannelId !== null && !chosen;

  return (
    <Panel title="รอบวันทำงาน">
      <div className="grid grid-cols-1 gap-4">
        <div className="flex items-start gap-3">
          <Switch id="sd-alert-daily" className="mt-0.5" checked={s.dailyEnabled} onCheckedChange={(v) => void save({ dailyEnabled: v })} />
          <label htmlFor="sd-alert-daily" className="min-w-0 cursor-pointer">
            <span className="block text-sm font-medium text-brand-navy">อ่าน Google Alerts และส่งสรุปทุกวันทำงาน (จันทร์–ศุกร์)</span>
            <span className="block text-xs text-gray-500">รอบนี้อ่านจากลิงก์ RSS ของ Google Alerts เท่านั้น ไม่มีค่าใช้จ่าย ไม่ค้นผ่าน DataForSEO</span>
          </label>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="เวลาเริ่มรอบ (เวลาไทย)" htmlFor="sd-alert-hour">
            <select id="sd-alert-hour" className={selectCls} value={s.sendHour} onChange={(e) => void save({ sendHour: Number(e.target.value) })}>
              {ALERT_SEND_HOURS.map((h) => (
                <option key={h} value={h}>{hourLabel(h)}</option>
              ))}
              {(ALERT_SEND_HOURS as readonly number[]).includes(s.sendHour) ? null : <option value={s.sendHour}>{hourLabel(s.sendHour)}</option>}
            </select>
          </Field>
          <Field label="Scan จาก" hint="ใช้ตอนเพิ่มคำครั้งแรก และตอนกด Scan ใหม่">
            <div className="grid grid-cols-1 gap-1.5 pt-1.5">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4" checked={s.useNews} disabled={s.useNews && !s.useWeb} onChange={(e) => void save({ useNews: e.target.checked })} />
                Google News
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4" checked={s.useWeb} disabled={s.useWeb && !s.useNews} onChange={(e) => void save({ useWeb: e.target.checked })} />
                Google Search (หน้าเว็บในรอบ 7 วัน)
              </label>
            </div>
          </Field>
        </div>

        <div className="grid grid-cols-1 gap-1 text-xs text-gray-600">
          <p>
            รอบวันทำงานไม่มีค่าใช้จ่าย · Scan ใหม่ทุกคำที่เปิดอยู่ 1 ครั้ง สูงสุดประมาณ {thb(scanMaxUsd)}
          </p>
          {noFeed > 0 ? (
            <p className="rounded-xl border border-amber-200 bg-amber-50 p-2 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              มี {noFeed} คำที่ยังไม่มีลิงก์ RSS ของ Google Alerts รอบวันทำงานจะไม่เช็คคำเหล่านี้ ใส่ลิงก์ได้ที่แต่ละคำด้านล่าง
            </p>
          ) : null}
          {!canSearch ? (
            <p className="rounded-xl border border-amber-200 bg-amber-50 p-2 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              เซิร์ฟเวอร์นี้ยังไม่ได้ตั้งค่า DataForSEO จึง Scan ไม่ได้ อ่านได้เฉพาะคำที่มีลิงก์ RSS
            </p>
          ) : null}
        </div>

        {slackReady ? (
          <div className="grid grid-cols-1 gap-1.5">
            <Field label="ส่งสรุปเข้า Slack channel" htmlFor="sd-alert-slack">
              <div className="flex items-center gap-2">
                <select
                  id="sd-alert-slack"
                  className={selectCls}
                  value={s.slackChannelId ?? ""}
                  onChange={(e) => {
                    const c = channels.find((x) => x.id === e.target.value);
                    void save(c ? { slackChannelId: c.id, slackChannelName: c.name } : { slackChannelId: null, slackChannelName: null });
                  }}
                >
                  <option value="">ไม่ส่ง Slack (ดูในหน้านี้อย่างเดียว)</option>
                  {savedMissing ? <option value={s.slackChannelId ?? ""}>#{s.slackChannelName ?? s.slackChannelId}</option> : null}
                  {channels.map((c) => (
                    <option key={c.id} value={c.id}>
                      #{c.name}{c.isPrivate ? " (private)" : ""}
                    </option>
                  ))}
                </select>
                <Button type="button" size="sm" variant="outline" className="h-10 w-10 shrink-0 p-0" aria-label="โหลดรายการ channel ใหม่" disabled={loadingChannels} onClick={() => void loadChannels(true)}>
                  {loadingChannels ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                </Button>
              </div>
            </Field>
            {chosen && !chosen.isMember ? (
              <p className="text-xs text-amber-700 dark:text-amber-300">bot ยังไม่อยู่ใน channel นี้ ให้พิมพ์ /invite ชื่อ bot ใน channel ก่อน</p>
            ) : null}
            {channelsNote ? <p className="text-xs text-gray-500 [overflow-wrap:anywhere]">{channelsNote}</p> : null}
          </div>
        ) : (
          <p className="text-xs text-gray-600">
            ยังไม่ได้เชื่อม Slack bot ผลจะแสดงในหน้านี้อย่างเดียว เชื่อมได้ที่{" "}
            <Link href="/website-monitor/settings" className="text-brand-blue hover:underline">Website Monitor &gt; Settings</Link>
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" size="sm" variant="outline" disabled={!s.slackChannelId || sending} onClick={() => void sendNow()}>
            {sending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Send className="mr-1.5 h-4 w-4" />}
            ส่งสรุปเข้า Slack ตอนนี้
          </Button>
          <div className="min-w-0 text-xs">
            {s.lastDigestAt ? <p className="text-gray-600">ส่งสรุปล่าสุด {fmtDateTime(s.lastDigestAt)}</p> : null}
            {s.lastDigestError ? <p className="text-red-600 dark:text-red-300 [overflow-wrap:anywhere]">{s.lastDigestError}</p> : null}
          </div>
        </div>
      </div>
    </Panel>
  );
}
