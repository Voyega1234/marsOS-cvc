"use client";

import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { CRAWLER_FILTER_GROUPS, type CrawlerFilterDef, type CrawlerTab } from "@/lib/website-monitor/links/crawler-types";
import { fmtN } from "./crawler-shared";

interface RailProps {
  tab: CrawlerTab;
  value: string;
  counts: Record<string, number>;
  hasNewFacts: boolean;
  onChange: (filter: string) => void;
}

/** A filter that reads facts only a new scan stores has no count until that scan ran. */
function countText(f: CrawlerFilterDef, counts: Record<string, number>, hasNewFacts: boolean): string {
  if (f.needsNewScan && !hasNewFacts) return "–";
  return fmtN(counts[f.id] ?? 0);
}

function needsNote(tab: CrawlerTab, hasNewFacts: boolean): boolean {
  return !hasNewFacts && CRAWLER_FILTER_GROUPS[tab].some((g) => g.filters.some((f) => f.needsNewScan));
}

const NOTE = "ตัวกรองที่มีขีด ต้องสแกนเว็บใหม่ 1 รอบก่อน";

/** Desktop: sticky list of filter groups, own scroll when taller than the screen. */
export function FilterRail({ tab, value, counts, hasNewFacts, onChange }: RailProps) {
  return (
    <nav aria-label="ตัวกรอง" className="max-h-[calc(100vh-2rem)] overflow-y-auto rounded-3xl border border-white/80 bg-white/70 p-3 shadow-sm backdrop-blur-xl">
      {CRAWLER_FILTER_GROUPS[tab].map((g) => (
        <div key={g.id} className="mb-3 last:mb-0">
          <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500">{g.label}</div>
          <ul className="space-y-0.5">
            {g.filters.map((f) => {
              const active = f.id === value;
              const text = countText(f, counts, hasNewFacts);
              const dim = text === "–" || text === "0";
              return (
                <li key={f.id}>
                  <button
                    type="button"
                    aria-current={active ? "true" : undefined}
                    onClick={() => onChange(f.id)}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-sm transition-colors",
                      active ? "bg-brand-blue/10 font-semibold text-brand-blue" : "text-gray-700 hover:bg-brand-mist/60",
                      dim && !active && "text-gray-400",
                    )}
                  >
                    <span className="min-w-0 flex-1">{f.label}</span>
                    <span className={cn("shrink-0 tabular-nums text-xs", active ? "text-brand-blue" : dim ? "text-gray-400" : "text-gray-600")}>{text}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {needsNote(tab, hasNewFacts) ? <p className="mt-2 border-t border-gray-200/70 px-2 pt-2 text-xs text-gray-500">{NOTE}</p> : null}
    </nav>
  );
}

/** Mobile: the same groups as a Select above the table. */
export function FilterSelect({ tab, value, counts, hasNewFacts, onChange }: RailProps) {
  return (
    <div className="space-y-1.5">
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label="ตัวกรอง"><SelectValue /></SelectTrigger>
        <SelectContent position="item-aligned" className="max-h-80">
          {CRAWLER_FILTER_GROUPS[tab].map((g) => (
            <SelectGroup key={g.id}>
              <SelectLabel>{g.label}</SelectLabel>
              {g.filters.map((f) => (
                <SelectItem key={f.id} value={f.id}>{f.label} ({countText(f, counts, hasNewFacts)})</SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
      {needsNote(tab, hasNewFacts) ? <p className="text-xs text-gray-500">{NOTE}</p> : null}
    </div>
  );
}
