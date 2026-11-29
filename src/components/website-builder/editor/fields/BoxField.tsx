"use client";

import { useEffect, useState } from "react";
import { Link2, Unlink2 } from "lucide-react";
import type { FieldKind } from "@/lib/website-builder/tree/catalogue";
import { cn } from "@/lib/utils";
import { NumInput, compactSelect, isRecord, type FieldProps } from "./common";

const SIDES = [
  ["top", "บน"],
  ["right", "ขวา"],
  ["bottom", "ล่าง"],
  ["left", "ซ้าย"],
] as const;

type Side = (typeof SIDES)[number][0];

/** Four sides + unit. With "link all sides" one number sets every side. */
export default function BoxField({ spec, value, disabled, onChange }: FieldProps) {
  const kind = spec.kind as Extract<FieldKind, { k: "box" }>;
  const cur = isRecord(value) ? value : undefined;
  const side = (s: Side): number | undefined => (cur && typeof cur[s] === "number" ? (cur[s] as number) : undefined);
  const curUnit = cur && typeof cur.unit === "string" ? cur.unit : kind.units[0] ?? "px";
  const allSame = SIDES.every(([s]) => side(s) === side("top"));
  const [linked, setLinked] = useState(allSame);
  const [unit, setUnit] = useState(curUnit);
  useEffect(() => setUnit(curUnit), [curUnit]);
  const min = kind.allowNegative ? -10000 : 0;

  const write = (patch: Partial<Record<Side, number>>, nextUnit: string) => {
    const base: Record<Side, number> = { top: side("top") ?? 0, right: side("right") ?? 0, bottom: side("bottom") ?? 0, left: side("left") ?? 0 };
    onChange({ ...base, ...patch, unit: nextUnit });
  };

  return (
    <div className="grid gap-1.5">
      <div className="flex items-end gap-1.5">
        <div className="grid flex-1 grid-cols-4 gap-1.5">
          {SIDES.map(([s, label]) => (
            <div key={s} className="grid gap-0.5">
              <span className="text-center text-[10px] text-gray-500">{label}</span>
              <NumInput
                value={side(s)}
                min={min}
                max={10000}
                disabled={disabled}
                label={label}
                className="px-1.5 text-center"
                onCommit={(n) => {
                  if (n === undefined) {
                    if (cur) onChange(undefined);
                    return;
                  }
                  write(linked ? { top: n, right: n, bottom: n, left: n } : { [s]: n }, unit);
                }}
              />
            </div>
          ))}
        </div>
        <button
          type="button"
          aria-pressed={linked}
          aria-label="ผูกทุกด้านให้เท่ากัน"
          title="ผูกทุกด้านให้เท่ากัน"
          disabled={disabled}
          onClick={() => setLinked(!linked)}
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-input disabled:opacity-50",
            linked ? "bg-brand-navy text-white" : "bg-white/90 text-gray-600",
          )}
        >
          {linked ? <Link2 className="h-4 w-4" /> : <Unlink2 className="h-4 w-4" />}
        </button>
      </div>
      <select
        aria-label="หน่วย"
        className={compactSelect}
        value={unit}
        disabled={disabled}
        onChange={(e) => {
          setUnit(e.target.value);
          if (cur) write({}, e.target.value);
        }}
      >
        {kind.units.map((u) => (
          <option key={u} value={u}>{u}</option>
        ))}
      </select>
    </div>
  );
}
