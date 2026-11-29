"use client";

import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { selectCls } from "../../shared";
import type { FieldSpec } from "@/lib/website-builder/tree/catalogue";
import type { EditorRenderContext } from "../editor-types";

/** Props of every field editor. `onChange(undefined)` clears the value. */
export interface FieldProps {
  spec: FieldSpec;
  value: unknown;
  disabled: boolean;
  onChange: (value: unknown | undefined) => void;
  /** Only the link field (pages) and the repeater need it. */
  ctx?: EditorRenderContext;
}

export const compactInput = "h-9 rounded-lg px-2.5 text-[13px]";
export const compactSelect = cn(selectCls, "h-9 rounded-lg px-2 text-[13px]");

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Number input that commits on blur or Enter, never on every keystroke. Empty = undefined. */
export function NumInput({ value, onCommit, disabled, min, max, integer, placeholder, label, className }: {
  value: number | undefined;
  onCommit: (v: number | undefined) => void;
  disabled?: boolean;
  min?: number;
  max?: number;
  integer?: boolean;
  placeholder?: string;
  label?: string;
  className?: string;
}) {
  const shown = value === undefined ? "" : String(value);
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);

  const commit = () => {
    const t = draft.trim();
    if (t === "") {
      if (value !== undefined) onCommit(undefined);
      return;
    }
    let n = Number(t);
    if (!Number.isFinite(n)) {
      setDraft(shown);
      return;
    }
    if (integer) n = Math.round(n);
    n = Math.round(n * 10000) / 10000;
    if (min !== undefined && n < min) n = min;
    if (max !== undefined && n > max) n = max;
    setDraft(String(n));
    if (n !== value) onCommit(n);
  };

  return (
    <Input
      type="number"
      inputMode="decimal"
      aria-label={label}
      title={label}
      className={cn(compactInput, className)}
      value={draft}
      disabled={disabled}
      placeholder={placeholder}
      min={min}
      max={max}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
      }}
    />
  );
}

/** `{ value, unit }` editor shared by length and typography sizes. */
export function LengthInput({ value, units, min, max, disabled, label, onChange }: {
  value: unknown;
  units: readonly string[];
  min?: number;
  max?: number;
  disabled?: boolean;
  label?: string;
  onChange: (v: { value: number; unit: string } | undefined) => void;
}) {
  const cur = isRecord(value) && typeof value.value === "number" ? value : undefined;
  const curUnit = cur && typeof cur.unit === "string" ? cur.unit : units[0] ?? "px";
  const [unit, setUnit] = useState(curUnit);
  useEffect(() => setUnit(curUnit), [curUnit]);
  const num = cur ? (cur.value as number) : undefined;
  return (
    <div className="flex gap-1.5">
      <NumInput
        value={num}
        min={min}
        max={max}
        disabled={disabled}
        label={label}
        onCommit={(n) => onChange(n === undefined ? undefined : { value: n, unit })}
      />
      <select
        aria-label={label ? `${label} (หน่วย)` : "หน่วย"}
        className={cn(compactSelect, "w-20 shrink-0")}
        value={unit}
        disabled={disabled}
        onChange={(e) => {
          setUnit(e.target.value);
          if (num !== undefined) onChange({ value: num, unit: e.target.value });
        }}
      >
        {units.map((u) => (
          <option key={u} value={u}>{u}</option>
        ))}
      </select>
    </div>
  );
}
