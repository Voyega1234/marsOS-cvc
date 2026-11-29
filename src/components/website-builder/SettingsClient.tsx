"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader, Panel } from "@/components/ds";
import { LANGUAGE_LABEL, PROJECT_LANGUAGES, type WbSettings } from "@/lib/website-builder/types";
import { Field, api, errMsg, selectCls } from "./shared";

export default function SettingsClient({ initial, canEdit }: { initial: WbSettings; canEdit: boolean }) {
  const [language, setLanguage] = useState<string>(initial.defaultLanguage);
  const [linkDays, setLinkDays] = useState(String(initial.previewLinkDays));
  const [variants, setVariants] = useState(String(initial.maxHomepageVariants));
  const [autosave, setAutosave] = useState(String(initial.autosaveSeconds));
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      await api("/api/website-builder/settings", {
        method: "PUT",
        json: {
          defaultLanguage: language,
          previewLinkDays: Number(linkDays),
          maxHomepageVariants: Number(variants),
          autosaveSeconds: Number(autosave),
        },
      });
      toast.success("บันทึกการตั้งค่าแล้ว");
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader eyebrow="Website Builder" title="Settings" subtitle="ค่าเริ่มต้นของโมดูลสำหรับทั้งองค์กร" />
      <Panel>
        <div className="grid max-w-xl gap-4">
          {!canEdit ? <p className="text-xs text-gray-500">ดูได้อย่างเดียว เฉพาะผู้ดูแลระบบที่แก้ตั้งค่าได้</p> : null}
          <Field label="ภาษาเริ่มต้นของเว็บ" htmlFor="wb-s-lang">
            <select id="wb-s-lang" className={selectCls} value={language} disabled={!canEdit} onChange={(e) => setLanguage(e.target.value)}>
              {PROJECT_LANGUAGES.map((l) => <option key={l} value={l}>{LANGUAGE_LABEL[l]}</option>)}
            </select>
          </Field>
          <Field label="ลิงก์พรีวิวหมดอายุใน (วัน)" htmlFor="wb-s-days">
            <Input id="wb-s-days" type="number" min={1} max={90} value={linkDays} disabled={!canEdit} onChange={(e) => setLinkDays(e.target.value)} />
          </Field>
          <Field label="จำนวนแบบหน้าแรกสูงสุด" htmlFor="wb-s-var">
            <Input id="wb-s-var" type="number" min={1} max={3} value={variants} disabled={!canEdit} onChange={(e) => setVariants(e.target.value)} />
          </Field>
          <Field label="บันทึกอัตโนมัติทุก (วินาที)" htmlFor="wb-s-auto">
            <Input id="wb-s-auto" type="number" min={5} max={120} value={autosave} disabled={!canEdit} onChange={(e) => setAutosave(e.target.value)} />
          </Field>
          {canEdit ? (
            <div className="flex justify-end">
              <Button disabled={busy} onClick={save}>{busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}บันทึก</Button>
            </div>
          ) : null}
        </div>
      </Panel>
    </div>
  );
}
