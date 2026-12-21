"use client";

import { AtSign, Check } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SOURCES, SOURCE_LIST, type SourceMeta } from "@/lib/mars-report/sources";
import type { SourceId, SourceTargets } from "@/lib/mars-report/types";
import { cn } from "@/lib/utils";
import { SourceIcon } from "./SourceIcon";

/** Second line of a source: how much there is to choose from, or why there is nothing */
export function sourceState(id: SourceId, lists: SourceTargets[] | null): { text: string; usable: boolean } {
  const l = lists?.find((x) => x.source === id);
  if (!l) return { text: SOURCES[id].description, usable: true };
  if (l.error) return { text: l.error, usable: false };
  if (!l.targets.length) return { text: `ยังไม่มี${SOURCES[id].targetNoun}ในระบบ`, usable: false };
  return { text: SOURCES[id].description, usable: true };
}

export function SourceRow({ meta, lists, selected, active, onClick, onHover, id }: {
  meta: SourceMeta;
  lists: SourceTargets[] | null;
  selected: boolean;
  active?: boolean;
  onClick: () => void;
  onHover?: () => void;
  id?: string;
}) {
  const state = sourceState(meta.id, lists);
  const count = lists?.find((x) => x.source === meta.id)?.targets.length;
  return (
    <button
      id={id}
      type="button"
      role="option"
      aria-selected={selected}
      disabled={!state.usable}
      // Keeps the caret in the text box while choosing with the mouse
      onMouseDown={(e) => e.preventDefault()}
      onMouseEnter={onHover}
      onClick={onClick}
      className={cn("flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors disabled:opacity-50", active ? "bg-accent text-accent-foreground" : "hover:bg-accent/60")}
    >
      <SourceIcon source={meta.id} className="text-brand-blue" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{meta.label}</span>
        <span className="block truncate text-xs text-gray-500">{state.text}</span>
      </span>
      {state.usable && count !== undefined && <span className="text-[11px] tabular-nums text-gray-500">{count} {meta.targetNoun}</span>}
      <Check aria-hidden className={cn("size-4 shrink-0 text-brand-blue", selected ? "opacity-100" : "opacity-0")} />
    </button>
  );
}

export function SourcePicker({ lists, value, onChange, disabled }: {
  lists: SourceTargets[] | null;
  value: SourceId[];
  onChange: (ids: SourceId[]) => void;
  disabled?: boolean;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" disabled={disabled} className="flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-border px-3 text-xs font-medium text-brand-navy transition-colors hover:bg-accent disabled:opacity-50">
          <AtSign aria-hidden className="size-3.5" />
          {value.length ? `${value.length} แหล่งข้อมูล` : "เลือกข้อมูล"}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(26rem,calc(100vw-1.5rem))] rounded-2xl p-1.5">
        <div className="flex items-center justify-between px-2.5 pb-1 pt-1.5">
          <p className="text-xs text-gray-500">ไม่เลือก = ใช้ทุกแหล่งที่มีโปรเจกต์นี้</p>
          {value.length > 0 && <button type="button" onClick={() => onChange([])} className="text-xs text-brand-blue hover:underline">ล้าง</button>}
        </div>
        <div role="listbox" aria-label="แหล่งข้อมูล" aria-multiselectable className="max-h-[22rem] overflow-y-auto">
          {SOURCE_LIST.map((s) => (
            <SourceRow key={s.id} meta={s} lists={lists} selected={value.includes(s.id)} onClick={() => onChange(value.includes(s.id) ? value.filter((x) => x !== s.id) : [...value, s.id])} />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
