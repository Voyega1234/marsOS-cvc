"use client";

import { useMemo, useState } from "react";
import { Check, Search } from "lucide-react";
import { SOURCES } from "@/lib/mars-report/sources";
import type { SourceId, SourceTarget } from "@/lib/mars-report/types";
import { cn } from "@/lib/utils";
import { SourceIcon } from "./SourceIcon";

const MAX_ROWS = 60;

function TargetList({ options, value, onPick, noun }: { options: SourceTarget[]; value?: string; onPick: (t: SourceTarget) => void; noun: string }) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const found = useMemo(() => (q ? options.filter((o) => [o.name, o.sub, o.domain].some((x) => x?.toLowerCase().includes(q))) : options), [options, q]);
  return (
    <div className="overflow-hidden rounded-2xl border border-border">
      {options.length > 6 && (
        <div className="flex items-center gap-2 border-b px-3">
          <Search aria-hidden className="size-4 shrink-0 text-gray-500" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`ค้นหา${noun}`} aria-label={`ค้นหา${noun}`} className="h-10 w-full bg-transparent text-sm outline-none focus:shadow-none placeholder:text-gray-500" />
        </div>
      )}
      <div role="listbox" aria-label={noun} className="max-h-60 overflow-y-auto p-1">
        {found.length === 0 && <p className="px-3 py-5 text-center text-sm text-gray-500">ไม่พบ{noun}ที่ค้นหา</p>}
        {found.slice(0, MAX_ROWS).map((o) => (
          <button key={o.id} type="button" role="option" aria-selected={o.id === value} onClick={() => onPick(o)} className={cn("flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-accent", o.id === value && "bg-accent")}>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-brand-navy">{o.name}</span>
              {o.sub && o.sub !== o.name && <span className="block truncate text-xs text-gray-500">{o.sub}</span>}
            </span>
            <Check aria-hidden className={cn("size-4 shrink-0 text-brand-blue", o.id === value ? "opacity-100" : "opacity-0")} />
          </button>
        ))}
        {found.length > MAX_ROWS && <p className="px-3 py-2 text-xs text-gray-500">แสดง {MAX_ROWS} จาก {found.length} รายการ พิมพ์ค้นหาเพื่อให้แคบลง</p>}
      </div>
    </div>
  );
}

export function ProjectChooser({ options, onPick }: { options: SourceTarget[]; onPick: (t: SourceTarget) => void }) {
  return (
    <div className="max-w-xl space-y-3">
      <p className="text-[15px] text-brand-navy">ทำรายงานของโปรเจกต์ไหน</p>
      <TargetList options={options} onPick={onPick} noun="โปรเจกต์" />
    </div>
  );
}

export function SourceChooser({ open, onDone }: {
  open: { source: SourceId; options: SourceTarget[] }[];
  onDone: (choice: Partial<Record<SourceId, SourceTarget | null>>) => void;
}) {
  const [choice, setChoice] = useState<Partial<Record<SourceId, SourceTarget | null>>>({});
  const ready = open.every((o) => choice[o.source] !== undefined);
  function set(source: SourceId, t: SourceTarget | null) {
    const next = { ...choice, [source]: t };
    // One question only: choosing is the answer, no extra button
    if (open.length === 1) onDone(next);
    else setChoice(next);
  }
  return (
    <div className="max-w-xl space-y-5">
      <p className="text-[15px] text-brand-navy">เลือกให้ตรงกับรายงานนี้</p>
      {open.map((o) => (
        <div key={o.source} className="space-y-2">
          <div className="flex items-center gap-2 text-sm font-medium text-brand-navy">
            <SourceIcon source={o.source} className="text-brand-blue" />
            {SOURCES[o.source].label}
            <button type="button" aria-pressed={choice[o.source] === null} onClick={() => set(o.source, null)} className={cn("ml-auto rounded-full px-2.5 py-1 text-xs font-normal", choice[o.source] === null ? "bg-accent text-accent-foreground" : "text-gray-600 hover:bg-accent")}>ข้ามแหล่งนี้</button>
          </div>
          {choice[o.source] !== null && <TargetList options={o.options} value={choice[o.source]?.id} onPick={(t) => set(o.source, t)} noun={SOURCES[o.source].targetNoun} />}
        </div>
      ))}
      {open.length > 1 && <button type="button" disabled={!ready} onClick={() => onDone(choice)} className="btn-primary disabled:opacity-50">ทำรายงาน</button>}
    </div>
  );
}
