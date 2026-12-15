"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Loader2, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { MAX_CHANNELS_PER_KIND, type SlackChannelDto, type SlackChannelOption } from "@/lib/website-monitor/types";
import { API, ApiError, api, errMsg } from "./shared";

/** What a team member types in a private channel so the bot can see it. The name is the Slack app's bot name. */
export const SLACK_INVITE_COMMAND = "/invite @Mars Website Monitor";

/**
 * A searchable list of the channels of the Slack workspace (the bot token saved in Settings).
 * value = the chosen channels (empty = "use the default"); clicking a channel toggles it, up to max (default MAX_CHANNELS_PER_KIND).
 * single = at most one channel: clicking a channel replaces the choice.
 * allowDefault adds the "use the default" option at the top of the list; it clears the choice.
 * hideHelp leaves out the "no bot" notice and the invite steps, for a dialog that shows several pickers and one copy of the steps
 * (put the picker that keeps them last, because the texts point "below").
 * The list is loaded when the picker appears, so mount it only while its dialog or panel is open.
 */
export function ChannelPicker({ id, value, onChange, allowDefault = false, defaultLabel = "ใช้ channel เริ่มต้น", disabled, max = MAX_CHANNELS_PER_KIND, single = false, hideHelp = false }: {
  id?: string;
  value: SlackChannelDto[];
  onChange: (next: SlackChannelDto[]) => void;
  allowDefault?: boolean;
  defaultLabel?: string;
  disabled?: boolean;
  max?: number;
  single?: boolean;
  hideHelp?: boolean;
}) {
  const [channels, setChannels] = useState<SlackChannelOption[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; noToken: boolean } | null>(null);
  const [filter, setFilter] = useState("");
  const seq = useRef(0);

  const load = useCallback(async (refresh: boolean) => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const r = await api<{ channels: SlackChannelOption[]; truncated?: boolean }>(`${API}/slack/channels${refresh ? "?refresh=1" : ""}`);
      if (mine !== seq.current) return;
      setChannels(r.channels);
      setTruncated(r.truncated === true);
      setError(null);
    } catch (e) {
      if (mine !== seq.current) return;
      setError({ message: errMsg(e), noToken: e instanceof ApiError && e.status === 400 });
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
    return () => { seq.current++; };
  }, [load]);

  const shown = useMemo(() => {
    const needle = filter.trim().replace(/^#/, "").toLowerCase();
    const list = channels ?? [];
    return needle ? list.filter((c) => c.name.toLowerCase().includes(needle)) : list;
  }, [channels, filter]);

  if (error?.noToken) {
    if (hideHelp) return null;
    return (
      <p className="rounded-2xl bg-brand-mist/60 px-3 py-2.5 text-xs text-gray-600">
        ยังไม่ได้เชื่อม Slack bot จึงยังเลือก channel ไม่ได้ แจ้งเตือนของ Website Monitor จะส่งเข้า webhook ตัวเดียว ส่วนรายงาน Site Audit จะยังไม่ส่งเข้า Slack ตั้งค่าได้ที่หน้า{" "}
        <Link href="/website-monitor/settings" className="font-medium text-brand-navy underline">Settings</Link>
      </p>
    );
  }

  const limit = single ? 1 : max;
  const atLimit = !single && value.length >= limit;

  function toggle(c: { id: string; name: string }) {
    if (single) {
      onChange([{ id: c.id, name: c.name }]);
      return;
    }
    if (value.some((v) => v.id === c.id)) onChange(value.filter((v) => v.id !== c.id));
    else if (value.length < limit) onChange([...value, { id: c.id, name: c.name }]);
  }

  const rowCls = (on: boolean) =>
    cn(
      "flex w-full items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-left text-sm transition disabled:opacity-50",
      on ? "bg-brand-navy text-white" : "text-brand-navy hover:bg-brand-mist",
    );

  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-2">
        <Input
          id={id}
          value={filter}
          disabled={disabled}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="ค้นหา channel"
          autoComplete="off"
          aria-label="ค้นหา Slack channel"
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-10 w-10 shrink-0"
          disabled={disabled || loading}
          title="โหลดรายชื่อใหม่"
          aria-label="โหลดรายชื่อใหม่"
          onClick={() => void load(true)}
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
        <span>ที่เลือกอยู่:</span>
        {value.length === 0 ? (
          <span className="font-medium text-brand-navy">{allowDefault ? defaultLabel : "ยังไม่ได้เลือก"}</span>
        ) : (
          value.map((c) => (
            <span key={c.id} className="inline-flex items-center gap-1 rounded-full bg-brand-mist px-2 py-0.5 font-medium text-brand-navy">
              #{c.name}
              <button
                type="button"
                disabled={disabled}
                className="rounded-full p-0.5 text-gray-500 hover:text-brand-navy disabled:opacity-50"
                aria-label={`เอา #${c.name} ออก`}
                title={`เอา #${c.name} ออก`}
                onClick={() => onChange(value.filter((v) => v.id !== c.id))}
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))
        )}
        {atLimit ? <span>(เลือกครบ {limit} channel แล้ว)</span> : null}
      </div>

      {error ? (
        <p role="alert" className="rounded-2xl bg-brand-mist/60 px-3 py-2.5 text-xs text-red-600">
          {error.message}{" "}
          <button type="button" className="font-medium underline" onClick={() => void load(true)}>ลองอีกครั้ง</button>
        </p>
      ) : null}

      <div role="listbox" aria-label="Slack channel" aria-multiselectable={!single} className="max-h-52 overflow-y-auto rounded-2xl border border-gray-200 bg-white/70 p-1">
        {allowDefault ? (
          <button type="button" role="option" aria-selected={value.length === 0} disabled={disabled} className={rowCls(value.length === 0)} onClick={() => onChange([])}>
            <span>{defaultLabel}</span>
          </button>
        ) : null}
        {loading && channels === null ? (
          <p className="flex items-center gap-2 px-3 py-2 text-xs text-gray-500"><Loader2 className="h-3.5 w-3.5 animate-spin" />กำลังโหลดรายชื่อ channel…</p>
        ) : null}
        {shown.map((c) => {
          const on = value.some((v) => v.id === c.id);
          return (
            <button
              key={c.id}
              type="button"
              role="option"
              aria-selected={on}
              disabled={disabled || (!on && atLimit)}
              className={rowCls(on)}
              onClick={() => toggle(c)}
            >
              <span className="min-w-0 truncate">#{c.name}</span>
              {c.isPrivate ? <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-[10px]", on ? "border-white/60" : "border-gray-300 text-gray-500")}>private</span> : null}
            </button>
          );
        })}
        {channels !== null && shown.length === 0 ? (
          <p className="px-3 py-2 text-xs text-gray-500">
            {channels.length === 0
              ? "ไม่พบ channel ที่บอทมองเห็น ถ้าเป็น private channel ให้ทำตามขั้นตอนด้านล่างก่อน"
              : "ไม่พบ channel ที่ตรงกับคำค้น ถ้าเพิ่งเชิญบอทเข้า channel ให้กดปุ่มโหลดรายชื่อใหม่ข้างช่องค้นหา"}
          </p>
        ) : null}
      </div>

      {truncated ? (
        <p className="rounded-2xl bg-brand-mist/60 px-3 py-2.5 text-xs text-gray-600">
          Workspace นี้มี channel มากเกินกว่าที่ Slack ส่งรายชื่อมาได้ครบในครั้งเดียว รายชื่อด้านบนจึงอาจไม่ครบ
          channel ที่เชิญบอทเข้าไปแล้วจะขึ้นครบเสมอ ถ้าหาไม่เจอให้ทำตามขั้นตอนด้านล่าง
        </p>
      ) : null}

      {hideHelp ? null : (
      <div className="rounded-2xl bg-brand-mist/60 px-3 py-2.5 text-xs text-gray-600">
        <p className="font-medium text-brand-navy">ไม่เห็น channel ที่ต้องการ?</p>
        <p className="mt-1">Public channel ส่วนใหญ่ขึ้นให้เลือกได้เลย ถ้าหาไม่เจอ หรือเป็น private channel ให้เชิญบอทเข้าไปก่อน:</p>
        <ol className="mt-1 list-decimal space-y-0.5 pl-4">
          <li>เปิด channel นั้นใน Slack</li>
          <li>
            พิมพ์ <code className="select-all break-all rounded bg-white/70 px-1 py-0.5 font-mono text-[11px] text-brand-navy">{SLACK_INVITE_COMMAND}</code> แล้วกดส่ง
          </li>
          <li>กลับมาหน้านี้ กดปุ่มโหลดรายชื่อใหม่ (ลูกศรวนข้างช่องค้นหา) แล้วเลือก channel</li>
        </ol>
      </div>
      )}
    </div>
  );
}
