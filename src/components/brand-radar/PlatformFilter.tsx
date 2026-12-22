"use client";

/**
 * Brand Radar — AI platform filter for the report: "ทุก AI" first, then one logo button per platform.
 * (PlatformPicker.tsx is a different thing: the Settings chooser of which platforms a brand scans.)
 * It only reports the choice; the caller owns the value (the report-wide platform filter).
 */
import { PROVIDER_KEYS, type ProviderKey } from "@/lib/brand-radar/types";
import { ProviderLogo } from "./ProviderLogo";
import { providerShort } from "./shared";

export type PlatformChoice = ProviderKey | "all";

const BTN = "inline-flex h-9 min-h-[36px] shrink-0 items-center justify-center rounded-xl border px-2 text-xs font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const ON = "border-brand-blue bg-brand-mist text-brand-blue";
const OFF = "border-input bg-white/90 text-gray-600 hover:bg-white";

/**
 * The platforms to offer: the ones this brand scans, in the fixed platform order. A brand with none set gets all of them,
 * and the platform already chosen is always offered so the choice can be seen and taken off.
 */
export function platformChoices(providers: readonly ProviderKey[] | null | undefined, value: PlatformChoice): ProviderKey[] {
  const wanted = new Set<ProviderKey>(providers ?? []);
  if (wanted.size === 0) return [...PROVIDER_KEYS];
  if (value !== "all") wanted.add(value);
  return PROVIDER_KEYS.filter((k) => wanted.has(k));
}

export function PlatformFilter({ value, onChange, providers, label = "เลือก AI platform", className }: {
  value: PlatformChoice;
  onChange: (next: PlatformChoice) => void;
  /** platforms the brand scans; empty or missing = every platform */
  providers?: readonly ProviderKey[] | null;
  /** read by screen readers */
  label?: string;
  className?: string;
}) {
  const list = platformChoices(providers, value);
  return (
    <div role="group" aria-label={label} className={`flex max-w-full items-center gap-1 overflow-x-auto ${className ?? ""}`}>
      <button type="button" aria-pressed={value === "all"} onClick={() => onChange("all")} className={`${BTN} px-3 ${value === "all" ? ON : OFF}`}>
        ทุก AI
      </button>
      {list.map((k) => {
        const on = value === k;
        const name = providerShort(k);
        return (
          <button
            key={k}
            type="button"
            aria-pressed={on}
            aria-label={name}
            title={on ? `${name} (กดอีกครั้งเพื่อดูทุก AI)` : name}
            // pressing the chosen platform again goes back to every platform
            onClick={() => onChange(on ? "all" : k)}
            className={`${BTN} ${on ? ON : OFF}`}
          >
            <ProviderLogo provider={k} size={18} title={name} />
          </button>
        );
      })}
    </div>
  );
}
