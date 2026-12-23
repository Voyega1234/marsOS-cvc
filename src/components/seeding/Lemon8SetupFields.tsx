"use client";

/**
 * Seeding: how many Lemon8 posts a keyword gets and whether they get pictures. Used next to "ดูกี่อันดับ" in the
 * keyword form and in the Lemon8 panel's "write posts" dialog. Only settings; nothing here sends a request.
 */
import { useEffect, useState } from "react";
import { Segmented } from "@/components/ds";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  DEFAULT_LEMON8_SETUP,
  IMAGE_EST_USD,
  LEMON8_MAX_PER_KEYWORD,
  LEMON8_MAX_PLANNED_IMAGES,
  LEMON8_POST_EST_USD,
  type Lemon8Mode,
  type Lemon8Setup,
} from "@/lib/seeding/types";
import { Field, selectCls, thb } from "./shared";

const KEY = (projectId: string) => `seeding:lemon8-setup:${projectId}`;

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(Math.max(Math.round(Number.isFinite(n) ? n : lo), lo), hi);
}

/** The setup kept in this browser for one project. */
export function useLemon8Setup(projectId: string): [Lemon8Setup, (s: Lemon8Setup) => void] {
  const [setup, setSetup] = useState<Lemon8Setup>(DEFAULT_LEMON8_SETUP);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(KEY(projectId));
      if (raw) setSetup({ ...DEFAULT_LEMON8_SETUP, ...(JSON.parse(raw) as Partial<Lemon8Setup>) });
    } catch {
      // A broken saved value falls back to the defaults.
    }
  }, [projectId]);
  const save = (s: Lemon8Setup) => {
    setSetup(s);
    try {
      window.localStorage.setItem(KEY(projectId), JSON.stringify(s));
    } catch {
      // Private mode: the setup still works for this visit.
    }
  };
  return [setup, save];
}

/** Most a keyword can cost with this setup: percent mode can reach the 10-post cap. */
export function lemon8MaxUsd(setup: Lemon8Setup, keywords: number): number {
  const posts = setup.mode === "count" ? clamp(setup.value, 1, LEMON8_MAX_PER_KEYWORD) : LEMON8_MAX_PER_KEYWORD;
  const perPost = LEMON8_POST_EST_USD + (setup.images ? setup.imageCount * IMAGE_EST_USD : 0);
  return keywords * posts * perPost;
}

export function lemon8SetupValid(setup: Lemon8Setup): boolean {
  const hi = setup.mode === "percent" ? 100 : LEMON8_MAX_PER_KEYWORD;
  return Number.isFinite(setup.value) && setup.value >= 1 && setup.value <= hi;
}

export default function Lemon8SetupFields({ setup, onChange, showToggle = true, idPrefix }: {
  setup: Lemon8Setup;
  onChange: (s: Lemon8Setup) => void;
  /** The keyword form shows an on/off box; the panel's dialog is always on. */
  showToggle?: boolean;
  idPrefix: string;
}) {
  const on = !showToggle || setup.enabled;
  const set = (p: Partial<Lemon8Setup>) => onChange({ ...setup, ...p });
  const hi = setup.mode === "percent" ? 100 : LEMON8_MAX_PER_KEYWORD;
  const [draftValue, setDraftValue] = useState(String(setup.value));
  useEffect(() => setDraftValue(String(setup.value)), [setup.value]);

  return (
    <div className="grid grid-cols-1 gap-3 rounded-xl border border-gray-200 p-3">
      {showToggle ? (
        <label className="flex items-center gap-2 text-sm font-medium text-brand-navy">
          <input type="checkbox" className="h-4 w-4" checked={setup.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
          สร้างโพสต์ใหม่ลง Lemon8 จาก keyword นี้ด้วย
        </label>
      ) : null}
      {on ? (
        <>
          <div className="flex flex-wrap items-end gap-4">
            <Field label="นับจาก">
              <Segmented<Lemon8Mode>
                ariaLabel="วิธีกำหนดจำนวนโพสต์ Lemon8"
                value={setup.mode}
                onChange={(mode) => set({ mode, value: mode === "percent" ? 10 : 3 })}
                options={[
                  { value: "count", label: "จำนวนโพสต์" },
                  { value: "percent", label: "% ของโพสต์ที่ดึงได้" },
                ]}
              />
            </Field>
            <Field
              label={setup.mode === "percent" ? "สัดส่วน (%)" : "จำนวนต่อ keyword"}
              htmlFor={`${idPrefix}-l8-value`}
              hint={setup.mode === "percent" ? `อย่างน้อย 1 สูงสุด ${LEMON8_MAX_PER_KEYWORD} โพสต์ต่อ keyword` : `1 ถึง ${LEMON8_MAX_PER_KEYWORD}`}
            >
              <Input
                id={`${idPrefix}-l8-value`}
                type="number"
                inputMode="numeric"
                min={1}
                max={hi}
                value={draftValue}
                onChange={(e) => {
                  setDraftValue(e.target.value);
                  const n = Number(e.target.value);
                  if (e.target.value !== "" && Number.isFinite(n)) set({ value: clamp(n, 1, hi) });
                }}
                onBlur={() => setDraftValue(String(setup.value))}
                className="w-24"
              />
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" className="h-4 w-4" checked={setup.images} onChange={(e) => set({ images: e.target.checked })} />
              สร้างรูปประกอบด้วย (GPT Image)
            </label>
            {setup.images ? (
              <>
                <label className="flex items-center gap-2">
                  จำนวนรูปต่อโพสต์
                  <select
                    aria-label="จำนวนรูปต่อโพสต์"
                    value={setup.imageCount}
                    onChange={(e) => set({ imageCount: clamp(Number(e.target.value), 1, LEMON8_MAX_PLANNED_IMAGES) })}
                    className={cn(selectCls, "h-9 w-auto")}
                  >
                    {Array.from({ length: LEMON8_MAX_PLANNED_IMAGES }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="h-4 w-4" checked={setup.imageText} onChange={(e) => set({ imageText: e.target.checked })} />
                  มีข้อความบนรูป
                </label>
              </>
            ) : null}
          </div>
          <p className="text-xs text-gray-500">
            ประมาณ {thb(LEMON8_POST_EST_USD)} ต่อโพสต์{setup.images ? ` และ ${thb(IMAGE_EST_USD)} ต่อรูป` : ""} ไม่ได้สร้างรูปตอนนี้ ก็กดสร้างหรืออัปโหลดทีหลังในโพสต์ได้
          </p>
        </>
      ) : null}
    </div>
  );
}
