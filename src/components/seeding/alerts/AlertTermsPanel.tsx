"use client";

import { useMemo, useState } from "react";
import { Loader2, Plus, RefreshCw, Rss, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Chip, EmptyState, Panel, Segmented } from "@/components/ds";
import {
  ALERT_FEED_PREFIX,
  ALERT_KINDS,
  ALERT_KIND_LABEL,
  MAX_ALERTS_PER_PROJECT,
  MAX_ALERT_TERM_LENGTH,
  alertCheckMaxUsd,
  type AlertAddResult,
  type AlertDTO,
  type AlertKind,
  type AlertsPage,
  type AlertSuggestion,
} from "@/lib/seeding/alerts/types";
import { SD_API, ConfirmDialog, Field, api, errMsg, fmtDateTime, thb } from "../shared";
import AlertFeedGuide from "./AlertFeedGuide";
import { ALERT_KIND_TONE, parseTermLines } from "./alertUi";

const KIND_HINT: Record<AlertKind, string> = {
  brand: "ค้นแบบตรงตัวทุกคำ",
  keyword: "ค้นตามคำที่พิมพ์",
  url: "หาเว็บอื่นที่เอ่ยถึงโดเมนนี้ ไม่รวมหน้าในเว็บตัวเอง",
};

const ALERTS_SITE = "https://www.google.com/alerts";

export default function AlertTermsPanel({ projectId, page, running, onScan, onReadFeed, onAdded, onChanged }: {
  projectId: string;
  page: AlertsPage;
  /** "*" = every term is being checked, otherwise the ids of the terms being checked. */
  running: ReadonlySet<string>;
  /** Paid: searches Google again for this term. */
  onScan: (alertId: string) => void;
  /** Free: reads the Google Alerts feed of this term now. */
  onReadFeed: (alertId: string) => void;
  /** Terms were added; the page starts their first scan. */
  onAdded: (alertIds: string[]) => void;
  onChanged: () => void;
}) {
  const { alerts, suggestions, canSearch } = page;
  const scanUsd = canSearch ? alertCheckMaxUsd(page.settings) : 0;
  const [kind, setKind] = useState<AlertKind>("keyword");
  const [text, setText] = useState("");
  const [feedUrl, setFeedUrl] = useState("");
  // The term whose RSS link is being edited, and the text in its box.
  const [feedEdit, setFeedEdit] = useState<{ id: string; value: string } | null>(null);
  const [feedSaving, setFeedSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [skipped, setSkipped] = useState<{ term: string; reason: string }[]>([]);
  // Suggestions the person un-ticked, as "kind|term". Every suggestion starts ticked.
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [deleting, setDeleting] = useState<AlertDTO | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const lines = useMemo(() => parseTermLines(text), [text]);
  const feed = feedUrl.trim();
  const room = MAX_ALERTS_PER_PROJECT - alerts.length;

  let blocked: string | null = null;
  if (lines.length === 0 && !feed) blocked = "พิมพ์คำที่ต้องการติดตามอย่างน้อย 1 คำ";
  else if (lines.length > room) blocked = `เพิ่มได้อีก ${Math.max(0, room)} คำ (สูงสุด ${MAX_ALERTS_PER_PROJECT} คำต่อโปรเจกต์)`;
  else if (lines.some((l) => l.length > MAX_ALERT_TERM_LENGTH)) blocked = `คำยาวเกิน ${MAX_ALERT_TERM_LENGTH} ตัวอักษร`;
  else if (feed && lines.length > 1) blocked = "ลิงก์ RSS ใช้ได้เมื่อพิมพ์ 1 คำ หรือไม่พิมพ์คำเลย";
  else if (feed && !feed.startsWith(ALERT_FEED_PREFIX)) blocked = `ลิงก์ RSS ต้องขึ้นต้นด้วย ${ALERT_FEED_PREFIX}`;
  else if (feed && lines.length === 0 && room <= 0) blocked = `ครบ ${MAX_ALERTS_PER_PROJECT} คำแล้ว`;

  async function post(terms: { term: string; kind: AlertKind; feedUrl?: string }[]): Promise<AlertAddResult | null> {
    try {
      const r = await api<AlertAddResult>(`${SD_API}/projects/${projectId}/alerts`, { method: "POST", json: { terms } });
      if (r.added > 0) toast.success(`เพิ่มแล้ว ${r.added} คำ กำลัง scan รอบแรก`);
      else toast.info("ไม่มีคำที่เพิ่มได้");
      return r;
    } catch (e) {
      toast.error(errMsg(e));
      return null;
    }
  }

  async function submit() {
    if (blocked || sending) return;
    setSending(true);
    setSkipped([]);
    const terms = lines.length === 0
      ? [{ term: "", kind, feedUrl: feed }]
      : lines.map((t) => (feed && lines.length === 1 ? { term: t, kind, feedUrl: feed } : { term: t, kind }));
    const r = await post(terms);
    if (r) {
      setSkipped(r.skipped);
      setText("");
      setFeedUrl("");
      onAdded(r.addedIds ?? []);
    }
    setSending(false);
  }

  const keyOf = (s: AlertSuggestion) => `${s.kind}|${s.term}`;
  const picked = suggestions.filter((s) => !unticked.has(keyOf(s)));

  async function addSuggestions() {
    if (picked.length === 0 || sending) return;
    setSending(true);
    setSkipped([]);
    const r = await post(picked.map((s) => ({ term: s.term, kind: s.kind })));
    if (r) {
      setSkipped(r.skipped);
      onAdded(r.addedIds ?? []);
    }
    setSending(false);
  }

  /** Saves the RSS link of a term (empty = remove it), then reads the feed once so its pages show at once. */
  async function saveFeed() {
    if (!feedEdit || feedSaving) return;
    const value = feedEdit.value.trim();
    if (value && !value.startsWith(ALERT_FEED_PREFIX)) {
      toast.error(`ลิงก์ RSS ต้องขึ้นต้นด้วย ${ALERT_FEED_PREFIX}`);
      return;
    }
    setFeedSaving(true);
    try {
      await api(`${SD_API}/alerts/${feedEdit.id}`, { method: "PATCH", json: { feedUrl: value || null } });
      toast.success(value ? "บันทึกลิงก์ RSS แล้ว" : "เอาลิงก์ RSS ออกแล้ว");
      const id = feedEdit.id;
      setFeedEdit(null);
      if (value) onReadFeed(id);
      else onChanged();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setFeedSaving(false);
    }
  }

  async function toggleActive(a: AlertDTO, active: boolean) {
    try {
      await api(`${SD_API}/alerts/${a.id}`, { method: "PATCH", json: { active } });
      onChanged();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    setDeleteBusy(true);
    try {
      await api(`${SD_API}/alerts/${deleting.id}`, { method: "DELETE" });
      toast.success("ลบแล้ว");
      setDeleting(null);
      onChanged();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setDeleteBusy(false);
    }
  }

  const runningAll = running.has("*");

  return (
    <Panel title={`คำที่ติดตาม (${alerts.length}/${MAX_ALERTS_PER_PROJECT})`}>
      <div className="grid grid-cols-1 gap-4">
        <AlertFeedGuide defaultOpen={!alerts.some((a) => a.feedUrl)} />
        <div className="grid grid-cols-1 gap-3">
          <Field label="ประเภทของคำ" hint={KIND_HINT[kind]}>
            <Segmented<AlertKind>
              ariaLabel="ประเภทของคำ"
              value={kind}
              onChange={setKind}
              options={ALERT_KINDS.map((k) => ({ value: k, label: ALERT_KIND_LABEL[k] }))}
            />
          </Field>
          <Field label="คำที่ต้องการติดตาม" htmlFor="sd-alert-terms" hint={`${lines.length} คำ`}>
            <Textarea id="sd-alert-terms" rows={3} value={text} placeholder={"พิมพ์ได้หลายคำ บรรทัดละคำ"} onChange={(e) => setText(e.target.value)} />
          </Field>
          <Field
            label="ลิงก์ RSS ของ Google Alerts"
            htmlFor="sd-alert-feed"
            hint={
              <>
                รอบวันทำงานอ่านจากลิงก์นี้ (ฟรี) คำที่ไม่มีลิงก์จะไม่ถูกเช็คอัตโนมัติ ดูวิธีสร้างลิงก์ทีละขั้นได้ที่กล่องด้านบน ลิงก์ต้องขึ้นต้นด้วย{" "}
                <code className="[overflow-wrap:anywhere]">{ALERT_FEED_PREFIX}</code> ใช้ได้เมื่อพิมพ์ 1 คำ หรือไม่พิมพ์คำเลย (จะใช้ชื่อจาก feed)
                ถ้าเพิ่มหลายคำ ใส่ลิงก์ทีหลังได้ที่แต่ละคำ
              </>
            }
          >
            <Input id="sd-alert-feed" value={feedUrl} placeholder={`${ALERT_FEED_PREFIX}...`} onChange={(e) => setFeedUrl(e.target.value)} />
          </Field>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" disabled={blocked !== null || sending} onClick={() => void submit()}>
              {sending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Plus className="mr-1.5 h-4 w-4" />}
              เพิ่ม
            </Button>
            {blocked && (lines.length > 0 || feed) ? <span className="text-xs text-red-600 dark:text-red-300 [overflow-wrap:anywhere]">{blocked}</span> : null}
            <span className="text-xs text-gray-500">
              {scanUsd > 0
                ? `เพิ่มแล้วระบบ scan รอบแรกให้ทันที สูงสุด ${thb(scanUsd)} ต่อคำ หลังจากนั้นไม่มีค่าใช้จ่ายจนกว่าจะกด Scan ใหม่`
                : "เพิ่มแล้วระบบอ่าน Google Alerts ของคำที่มีลิงก์ RSS ให้ทันที ไม่มีค่าใช้จ่าย"}
            </span>
          </div>
          {skipped.length > 0 ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              <p className="mb-1 font-medium">ข้าม {skipped.length} คำ</p>
              <ul className="grid grid-cols-1 gap-0.5">
                {skipped.map((s, i) => (
                  <li key={`${s.term}-${i}`} className="[overflow-wrap:anywhere]">
                    {s.term || "(ลิงก์ RSS)"}: {s.reason}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        {suggestions.length > 0 ? (
          <div className="grid grid-cols-1 gap-2 rounded-2xl border border-gray-100 p-3">
            <h3 className="text-sm font-semibold text-brand-navy">เพิ่มจากข้อมูลโปรเจกต์</h3>
            <ul className="grid grid-cols-1 gap-1.5">
              {suggestions.map((s) => (
                <li key={keyOf(s)}>
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 shrink-0"
                      checked={!unticked.has(keyOf(s))}
                      onChange={(e) =>
                        setUnticked((cur) => {
                          const next = new Set(cur);
                          if (e.target.checked) next.delete(keyOf(s));
                          else next.add(keyOf(s));
                          return next;
                        })
                      }
                    />
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {s.term}{" "}
                      <Chip tone={ALERT_KIND_TONE[s.kind]}>{ALERT_KIND_LABEL[s.kind]}</Chip>{" "}
                      <span className="text-xs text-gray-500">{s.from}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <div>
              <Button type="button" size="sm" disabled={picked.length === 0 || sending || picked.length > room} onClick={() => void addSuggestions()}>
                {sending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Plus className="mr-1.5 h-4 w-4" />}
                เพิ่มที่เลือก ({picked.length})
              </Button>
              {picked.length > room ? <span className="ml-2 text-xs text-red-600 dark:text-red-300">เพิ่มได้อีก {Math.max(0, room)} คำ</span> : null}
            </div>
          </div>
        ) : null}

        {alerts.length === 0 && suggestions.length === 0 ? (
          <EmptyState title="ยังไม่มีคำที่ติดตาม" description="พิมพ์คำด้านบนแล้วกดเพิ่ม เช่น ชื่อแบรนด์ keyword หรือโดเมนของเว็บ" />
        ) : null}

        {alerts.length > 0 ? (
          <ul className="grid grid-cols-1 gap-2">
            {alerts.map((a) => {
              const busy = a.checking || runningAll || running.has(a.id);
              return (
                <li key={a.id} className="grid grid-cols-1 gap-2 rounded-2xl border border-gray-100 bg-white/60 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="min-w-0 text-sm font-semibold text-brand-navy [overflow-wrap:anywhere]">{a.term}</span>
                        <Chip tone={ALERT_KIND_TONE[a.kind]}>{ALERT_KIND_LABEL[a.kind]}</Chip>
                        {busy ? (
                          <Chip tone="info">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            กำลังเช็ค
                          </Chip>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-xs text-gray-500 [overflow-wrap:anywhere]">
                        {a.feedUrl ? (
                          <>
                            <Rss className="mr-1 inline h-3 w-3" />
                            Google Alerts RSS · เช็คทุกวันทำงาน
                          </>
                        ) : (
                          <span className="text-amber-700 dark:text-amber-300">ยังไม่มีลิงก์ RSS · รอบวันทำงานไม่เช็คคำนี้</span>
                        )}{" "}
                        <button
                          type="button"
                          className="text-brand-blue hover:underline"
                          onClick={() => setFeedEdit(feedEdit?.id === a.id ? null : { id: a.id, value: a.feedUrl ?? "" })}
                        >
                          {a.feedUrl ? "แก้ลิงก์ RSS" : "ใส่ลิงก์ RSS"}
                        </button>
                      </p>
                      <p className="mt-0.5 text-xs text-gray-500 [overflow-wrap:anywhere]">
                        คำค้น <code className="rounded bg-gray-100 px-1 text-[11px]">{a.query}</code>
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Switch checked={a.active} aria-label={`เปิดเช็ค ${a.term}`} onCheckedChange={(v) => void toggleActive(a, v)} />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        title={scanUsd > 0 ? `ค้น Google ใหม่ให้คำนี้ สูงสุด ${thb(scanUsd)}` : "อ่าน Google Alerts ของคำนี้"}
                        onClick={() => onScan(a.id)}
                      >
                        <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                        Scan
                      </Button>
                      <Button type="button" size="sm" variant="outline" className="h-9 w-9 p-0" aria-label={`ลบ ${a.term}`} onClick={() => setDeleting(a)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
                    <span>{a.lastCheckedAt ? `เช็คล่าสุด ${fmtDateTime(a.lastCheckedAt)}` : "ยังไม่เคยเช็ค"}</span>
                    <span>ใหม่ {a.lastNewCount} / ทั้งหมด {a.itemCount} รายการ</span>
                    {a.costUsd > 0 ? (
                      <span title="ค่าค้น Google ผ่าน DataForSEO ตอนเพิ่มคำครั้งแรกและทุกครั้งที่กด Scan การอ่านลิงก์ RSS ทุกวันทำงานไม่มีค่าใช้จ่าย">
                        ค่า Scan รวม {thb(a.costUsd)} (เฉพาะตอนเพิ่มคำและกด Scan · อ่าน RSS รายวันฟรี)
                      </span>
                    ) : null}
                    {!a.active ? <span className="text-gray-500">ปิดอยู่</span> : null}
                  </div>
                  {feedEdit?.id === a.id ? (
                    <div className="grid grid-cols-1 gap-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          className="min-w-0 flex-1"
                          aria-label={`ลิงก์ RSS ของ ${a.term}`}
                          value={feedEdit.value}
                          placeholder={`${ALERT_FEED_PREFIX}...`}
                          onChange={(e) => setFeedEdit({ id: a.id, value: e.target.value })}
                        />
                        <Button type="button" size="sm" disabled={feedSaving} onClick={() => void saveFeed()}>
                          {feedSaving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                          บันทึก
                        </Button>
                        <Button type="button" size="sm" variant="outline" disabled={feedSaving} onClick={() => setFeedEdit(null)}>
                          ยกเลิก
                        </Button>
                      </div>
                      <p className="text-xs text-gray-500 [overflow-wrap:anywhere]">
                        สร้าง alert ที่{" "}
                        <a href={ALERTS_SITE} target="_blank" rel="noopener noreferrer" className="text-brand-blue hover:underline">google.com/alerts</a>{" "}
                        ด้วยคำค้นด้านบน เลือก Deliver to: RSS feed แล้ววางลิงก์ที่นี่ ลบข้อความให้ว่างแล้วบันทึก = เอาลิงก์ออก
                      </p>
                    </div>
                  ) : null}
                  {a.lastError ? <p className="text-xs text-red-600 dark:text-red-300 [overflow-wrap:anywhere]">{a.lastError}</p> : null}
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(v) => { if (!v) setDeleting(null); }}
        title="ลบคำนี้"
        description="ลบคำนี้และรายการที่เจอจากคำนี้"
        confirmLabel="ลบ"
        busy={deleteBusy}
        onConfirm={() => void confirmDelete()}
      />
    </Panel>
  );
}
