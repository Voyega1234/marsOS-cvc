"use client";

import { Check, FileCode2, FileImage, FileSpreadsheet, FileText, Images, Presentation, WandSparkles, type LucideIcon } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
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

/** What the report becomes. Picked here before asking, or later on the plan. */
export function SkillPicker({ value, onChange }: { value: OutputId[]; onChange: (ids: OutputId[]) => void }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-border px-3 text-xs font-medium text-brand-navy transition-colors hover:bg-accent">
          <WandSparkles aria-hidden className="size-3.5" />
          {value.length === 0 ? "Skill" : value.length === 1 ? outputById(value[0]).label : `${value.length} Skill`}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(26rem,calc(100vw-1.5rem))] rounded-2xl p-1.5">
        <div className="flex items-center justify-between px-2.5 pb-1 pt-1.5">
          <p className="text-xs text-gray-500">ไม่เลือก = AI แนะนำให้หลังวางแผนรายงาน</p>
          {value.length > 0 && <button type="button" onClick={() => onChange([])} className="text-xs text-brand-blue hover:underline">ล้าง</button>}
        </div>
        <div role="listbox" aria-label="Skill สร้างไฟล์" aria-multiselectable className="max-h-[24rem] overflow-y-auto">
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
      </PopoverContent>
    </Popover>
  );
}
