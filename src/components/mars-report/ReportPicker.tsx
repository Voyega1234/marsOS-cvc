"use client";

import { useState } from "react";
import { Check, ChevronDown, FileCode2, FileImage, FileSpreadsheet, FileText, Images, Presentation, type LucideIcon } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DEFAULT_LANGUAGE, LANGUAGES, languageById, type LanguageId } from "@/lib/mars-report/language";
import { OUTPUTS, outputById, type OutputId } from "@/lib/mars-report/skills";
import { cn } from "@/lib/utils";

const ICONS: Record<OutputId, LucideIcon> = {
  slides: Presentation, pdf: FileText, doc: FileText, sheet: FileSpreadsheet, images: Images, poster: FileImage, html: FileCode2,
};

export function OutputIcon({ id, className }: { id: OutputId; className?: string }) {
  const Icon = ICONS[id];
  return <Icon aria-hidden className={cn("size-5 shrink-0", className)} />;
}

export const toggle = <T,>(list: T[], x: T): T[] => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);

export function LanguageChoice({ value, onChange }: { value: LanguageId; onChange: (id: LanguageId) => void }) {
  return (
    <div role="radiogroup" aria-label="ภาษาของรายงาน" className="flex flex-wrap gap-1.5">
      {LANGUAGES.map((l) => (
        <button
          key={l.id} type="button" role="radio" aria-checked={value === l.id} lang={l.id} onClick={() => onChange(l.id)}
          className={cn("h-8 rounded-full border px-3 text-xs font-medium transition-colors", value === l.id ? "border-brand-blue bg-accent text-brand-navy" : "border-border text-gray-600 hover:bg-accent/60")}
        >
          {l.label}
        </button>
      ))}
    </div>
  );
}

interface Props {
  value: OutputId[];
  onChange: (ids: OutputId[]) => void;
  /** null = not picked: follows the text, then the report above */
  language: LanguageId | null;
  onLanguage: (id: LanguageId | null) => void;
  /** language of the report or the plan above; missing = there is none yet */
  current?: LanguageId;
  /** makes the files at once, from the report or the plan above. null = nothing to make them from yet */
  onMake: (() => void) | null;
}

/** What the report becomes, and in which language. */
export function ReportPicker({ value, onChange, language, onLanguage, current, onMake }: Props) {
  const [open, setOpen] = useState(false);
  const shown = language ?? current ?? DEFAULT_LANGUAGE;
  const changed = value.length > 0 || (language !== null && language !== (current ?? DEFAULT_LANGUAGE));
  const picked = [
    value.length === 1 ? outputById(value[0]).label : value.length ? `${value.length} แบบ` : "",
    language ? languageById(language).label : "",
  ].filter(Boolean).join(" ");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={cn("flex h-9 min-w-0 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium text-brand-navy transition-colors hover:bg-accent", picked ? "border-brand-blue bg-accent" : "border-border")}>
          <FileText aria-hidden className="size-3.5 shrink-0" />
          <span className="max-w-[7rem] truncate sm:max-w-[12rem]">{picked ? <><span className="hidden sm:inline">Report: </span>{picked}</> : "Report"}</span>
          <ChevronDown aria-hidden className="size-3.5 shrink-0 text-gray-500" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={12} className="flex max-h-[min(34rem,calc(100dvh-8rem))] w-[min(26rem,calc(100vw-1.5rem))] flex-col rounded-2xl p-1.5">
        <div className="flex items-center justify-between px-2.5 pb-1 pt-1.5">
          <p className="text-sm font-semibold text-brand-navy">สร้างเป็นอะไร <span className="font-normal text-gray-500">เลือกได้หลายแบบ</span></p>
          {picked && <button type="button" onClick={() => { onChange([]); onLanguage(null); }} className="text-xs text-brand-blue hover:underline">ล้าง</button>}
        </div>
        <div role="listbox" aria-label="สร้างรายงานเป็น" aria-multiselectable className="min-h-0 flex-1 overflow-y-auto">
          {OUTPUTS.map((o) => (
            <button key={o.id} type="button" role="option" aria-selected={value.includes(o.id)} onClick={() => onChange(toggle(value, o.id))} className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-accent/60">
              <OutputIcon id={o.id} className="text-brand-blue" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{o.label}</span>
                <span className="block text-xs text-gray-500">{o.hint}</span>
              </span>
              <Check aria-hidden className={cn("size-4 shrink-0 text-brand-blue", value.includes(o.id) ? "opacity-100" : "opacity-0")} />
            </button>
          ))}
        </div>
        <div className="space-y-2 border-t border-border px-2.5 pb-2 pt-2.5">
          <p className="text-xs text-gray-600">ภาษาของรายงาน</p>
          <LanguageChoice value={shown} onChange={onLanguage} />
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-border px-2.5 pb-1 pt-2.5">
          <p className="min-w-0 text-xs text-gray-500">{onMake ? "ทำจากรายงานที่เปิดอยู่" : "พิมพ์ว่าต้องการรายงานอะไร แล้วกดส่ง"}</p>
          {onMake && <button type="button" className="btn-primary shrink-0 disabled:opacity-50" disabled={!changed} onClick={() => { setOpen(false); onMake(); }}>สร้างเลย</button>}
        </div>
      </PopoverContent>
    </Popover>
  );
}
