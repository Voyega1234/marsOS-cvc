"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { isModelIdSyntax } from "@/lib/ce-ai-models";
import { providerName, providerOf } from "@/lib/mars-report/models";
import { DEFAULT_REPORT_MODEL, type ReportModel, type ReportProvider } from "@/lib/mars-report/types";
import { cn } from "@/lib/utils";

const price = (m: ReportModel) => (m.inPerM === null || m.outPerM === null ? "ไม่ระบุราคา" : `$${m.inPerM} / $${m.outPerM}`);

/** Provider first, then a model of that provider. Without the live list a "vendor/model" id can be typed. */
export function ModelPicker({ providers, loading, value, onChange, disabled }: {
  providers: ReportProvider[] | null;
  loading: boolean;
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState(providerOf(value));
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const current = useMemo(() => providers?.flatMap((p) => p.models).find((m) => m.id === value), [providers, value]);
  const models = useMemo(() => {
    const q = query.trim().toLowerCase();
    const group = providers?.find((p) => p.id === provider);
    if (!q) return group?.models ?? [];
    return (group?.models ?? []).filter((m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q));
  }, [providers, provider, query]);

  useEffect(() => { listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [active]);

  function toggle(next: boolean) {
    setOpen(next);
    if (!next) return;
    setProvider(providerOf(value));
    setQuery("");
    setActive(Math.max(0, providers?.find((p) => p.id === providerOf(value))?.models.findIndex((m) => m.id === value) ?? 0));
  }
  function pick(id: string) {
    onChange(id);
    setOpen(false);
  }
  const typed = query.trim();

  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={`Provider และโมเดล AI: ${providerName(providerOf(value))} ${current?.name ?? value}`}
          className="flex h-9 min-w-0 items-center gap-1.5 rounded-full px-3 text-xs text-gray-600 transition-colors hover:bg-accent hover:text-accent-foreground disabled:opacity-50"
        >
          <span className="hidden text-gray-500 sm:inline">{providerName(providerOf(value))}</span>
          <span className="truncate font-medium text-brand-navy">{current?.name ?? value.split("/")[1] ?? value}</span>
          <ChevronDown aria-hidden className="size-3.5 shrink-0" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(34rem,calc(100vw-1.5rem))] rounded-2xl p-0">
        {providers ? (
          <div className="flex h-80">
            <div role="listbox" aria-label="Provider" className="w-32 shrink-0 overflow-y-auto border-r p-1 sm:w-40">
              <p className="px-2 pb-1 pt-2 text-[11px] font-medium text-gray-500">Provider</p>
              {providers.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="option"
                  aria-selected={p.id === provider}
                  onClick={() => { setProvider(p.id); setQuery(""); setActive(0); }}
                  className={cn("flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-sm", p.id === provider ? "bg-accent font-medium text-accent-foreground" : "hover:bg-accent/60")}
                >
                  <span className="truncate">{p.name}</span>
                  <span className="text-[11px] tabular-nums text-gray-500">{p.models.length}</span>
                </button>
              ))}
            </div>
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex items-center gap-2 border-b px-3">
                <Search aria-hidden className="size-4 shrink-0 text-gray-500" />
                <input
                  autoFocus
                  value={query}
                  onChange={(e) => { setQuery(e.target.value); setActive(0); }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(i + 1, models.length - 1)); }
                    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
                    else if (e.key === "Enter" && models[active]) { e.preventDefault(); pick(models[active].id); }
                  }}
                  placeholder={`ค้นหาโมเดลของ ${providerName(provider)}`}
                  aria-label="ค้นหาโมเดล"
                  className="h-10 w-full bg-transparent text-sm outline-none focus:shadow-none placeholder:text-gray-500"
                />
              </div>
              <div ref={listRef} role="listbox" aria-label="โมเดล" className="flex-1 overflow-y-auto p-1">
                {models.length === 0 && <p className="px-3 py-6 text-center text-sm text-gray-500">ไม่พบโมเดล</p>}
                {models.map((m, i) => (
                  <button
                    key={m.id}
                    type="button"
                    role="option"
                    data-index={i}
                    aria-selected={m.id === value}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => pick(m.id)}
                    className={cn("flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left", i === active && "bg-accent text-accent-foreground")}
                  >
                    <Check aria-hidden className={cn("size-4 shrink-0", m.id === value ? "opacity-100" : "opacity-0")} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{m.name}{m.id === DEFAULT_REPORT_MODEL && <span className="ml-1.5 text-[11px] text-brand-blue">ค่าเริ่มต้น</span>}</span>
                    </span>
                    <span className="shrink-0 text-[11px] tabular-nums text-gray-500">{price(m)}</span>
                  </button>
                ))}
              </div>
              <p className="border-t px-3 py-2 text-[11px] text-gray-500">ราคาต่อ 1 ล้าน token ขาเข้า / ขาออก</p>
            </div>
          </div>
        ) : (
          <form
            className="space-y-2 p-3"
            onSubmit={(e) => { e.preventDefault(); if (isModelIdSyntax(typed)) pick(typed); }}
          >
            <p className="text-sm text-gray-600">{loading ? "กำลังโหลดรายการโมเดล" : "โหลดรายการโมเดลไม่ได้ พิมพ์รหัสโมเดลเองได้ รูปแบบ provider/model"}</p>
            {!loading && (
              <div className="flex gap-2">
                <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={DEFAULT_REPORT_MODEL} aria-label="รหัสโมเดล" className="h-9 min-w-0 flex-1 rounded-lg border bg-transparent px-3 text-sm outline-none focus:border-brand-blue" />
                <button type="submit" disabled={!isModelIdSyntax(typed)} className="btn-primary disabled:opacity-50">ใช้โมเดลนี้</button>
              </div>
            )}
          </form>
        )}
      </PopoverContent>
    </Popover>
  );
}
