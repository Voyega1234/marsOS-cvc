"use client";

import { useEffect, useState } from "react";
import { Loader2, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { CHANNEL_LIMITS, type ChannelLinks } from "@/lib/website-builder/sources/types";
import { Field, api, errMsg } from "../shared";
import { channelsEqual, cleanChannels } from "./build-logic";

type ListKey = "youtube" | "phones" | "emails";
type TextKey = "youtubeChannel" | "facebook" | "instagram" | "tiktok" | "line" | "mapUrl";

const TEXT_FIELDS: Array<{ key: TextKey; label: string; placeholder: string }> = [
  { key: "youtubeChannel", label: "ช่อง YouTube", placeholder: "https://www.youtube.com/@ชื่อช่อง" },
  { key: "facebook", label: "Facebook", placeholder: "https://www.facebook.com/ชื่อเพจ" },
  { key: "instagram", label: "Instagram", placeholder: "https://www.instagram.com/ชื่อบัญชี" },
  { key: "tiktok", label: "TikTok", placeholder: "https://www.tiktok.com/@ชื่อบัญชี" },
  { key: "line", label: "LINE", placeholder: "https://line.me/R/ti/p/@ชื่อบัญชี" },
  { key: "mapUrl", label: "ลิงก์ Google Maps", placeholder: "https://maps.app.goo.gl/..." },
];

const LIST_FIELDS: Array<{ key: ListKey; label: string; max: number; placeholder: string; addLabel: string }> = [
  { key: "youtube", label: "ลิงก์วิดีโอ YouTube", max: CHANNEL_LIMITS.youtube, placeholder: "https://www.youtube.com/watch?v=...", addLabel: "เพิ่มวิดีโอ" },
  { key: "phones", label: "เบอร์โทร", max: CHANNEL_LIMITS.phones, placeholder: "081-234-5678", addLabel: "เพิ่มเบอร์" },
  { key: "emails", label: "อีเมล", max: CHANNEL_LIMITS.emails, placeholder: "name@example.com", addLabel: "เพิ่มอีเมล" },
];

export default function ChannelsForm({ projectId, saved, disabled, onSaved, onDirty }: {
  projectId: string;
  saved: ChannelLinks;
  disabled?: boolean;
  onSaved: (c: ChannelLinks) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const [form, setForm] = useState<ChannelLinks>(saved);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const dirty = !channelsEqual(form, saved);

  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);

  const setText = (key: TextKey | "address", value: string) => setForm((p) => ({ ...p, [key]: value }));
  const setItem = (key: ListKey, i: number, value: string) =>
    setForm((p) => ({ ...p, [key]: p[key].map((v, idx) => (idx === i ? value : v)) }));
  const addItem = (key: ListKey) => setForm((p) => ({ ...p, [key]: [...p[key], ""] }));
  const removeItem = (key: ListKey, i: number) => setForm((p) => ({ ...p, [key]: p[key].filter((_, idx) => idx !== i) }));

  async function save() {
    setBusy(true);
    try {
      const d = await api<{ channels: ChannelLinks; problems: string[] }>(`/api/website-builder/projects/${projectId}/sources/channels`, {
        method: "PUT",
        json: cleanChannels(form),
      });
      setForm(d.channels);
      setProblems(d.problems ?? []);
      onSaved(d.channels);
      toast.success("บันทึกช่องทางแล้ว");
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4">
      {LIST_FIELDS.map((lf) => (
        <div key={lf.key} className="grid gap-1.5">
          <span className="text-[13px] font-medium text-brand-navy">{lf.label}</span>
          {form[lf.key].map((v, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input
                id={`wb-ch-${lf.key}-${i}`}
                aria-label={`${lf.label} ลำดับที่ ${i + 1}`}
                value={v}
                disabled={disabled || busy}
                placeholder={lf.placeholder}
                onChange={(e) => setItem(lf.key, i, e.target.value)}
              />
              <Button type="button" variant="ghost" size="icon" disabled={disabled || busy} aria-label={`ลบ${lf.label}ลำดับที่ ${i + 1}`} onClick={() => removeItem(lf.key, i)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
          ))}
          {form[lf.key].length < lf.max ? (
            <div>
              <Button type="button" variant="outline" size="sm" disabled={disabled || busy} onClick={() => addItem(lf.key)}>
                <Plus className="mr-1 h-3.5 w-3.5" />
                {lf.addLabel}
              </Button>
            </div>
          ) : null}
        </div>
      ))}

      <div className="grid gap-3 sm:grid-cols-2">
        {TEXT_FIELDS.map((tf) => (
          <Field key={tf.key} label={tf.label} htmlFor={`wb-ch-${tf.key}`}>
            <Input
              id={`wb-ch-${tf.key}`}
              value={form[tf.key]}
              disabled={disabled || busy}
              maxLength={CHANNEL_LIMITS.urlChars}
              placeholder={tf.placeholder}
              onChange={(e) => setText(tf.key, e.target.value)}
            />
          </Field>
        ))}
      </div>

      <Field label="ที่อยู่" htmlFor="wb-ch-address" hint={`${form.address.length}/${CHANNEL_LIMITS.addressChars}`}>
        <Textarea
          id="wb-ch-address"
          rows={3}
          value={form.address}
          disabled={disabled || busy}
          maxLength={CHANNEL_LIMITS.addressChars}
          onChange={(e) => setText("address", e.target.value)}
        />
      </Field>

      {problems.length > 0 ? (
        <div className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">
          <ul className="grid gap-0.5">
            {problems.map((p, i) => <li key={i}>{p}</li>)}
          </ul>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" disabled={disabled || busy || !dirty} onClick={save}>
          {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
          บันทึกช่องทาง
        </Button>
        {dirty ? <span className="text-xs text-amber-700">ยังไม่ได้บันทึก</span> : null}
      </div>
    </div>
  );
}
