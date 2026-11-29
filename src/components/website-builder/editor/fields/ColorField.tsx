"use client";

import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { compactInput, type FieldProps } from "./common";

const COLOR_RE = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;

export function isColor(v: string): boolean {
  return COLOR_RE.test(v);
}

/** Native colour picker + hex text (#RRGGBB or #RRGGBBAA). The picker commits after a short pause or on blur. */
export function ColorInput({ value, disabled, onChange, label }: {
  value: string | undefined;
  disabled?: boolean;
  onChange: (v: string | undefined) => void;
  label?: string;
}) {
  const shown = value ?? "";
  const [draft, setDraft] = useState(shown);
  const [bad, setBad] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    setDraft(shown);
    setBad(false);
  }, [shown]);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const commitText = () => {
    const t = draft.trim();
    if (t === "") {
      setBad(false);
      if (value !== undefined) onChange(undefined);
      return;
    }
    const withHash = t.charAt(0) === "#" ? t : `#${t}`;
    if (!isColor(withHash)) {
      setBad(true);
      return;
    }
    setBad(false);
    const upper = withHash.toUpperCase();
    setDraft(upper);
    if (upper !== value) onChange(upper);
  };

  const alpha = value && value.length === 9 ? value.slice(7) : "";
  const pickerValue = value && isColor(value) ? value.slice(0, 7) : "#000000";
  return (
    <div className="grid gap-1">
      <div className="flex gap-1.5">
        <input
          type="color"
          aria-label={label ? `${label} (ตัวเลือกสี)` : "ตัวเลือกสี"}
          className="h-9 w-10 shrink-0 cursor-pointer rounded-lg border border-input bg-white/90 p-1 disabled:cursor-not-allowed disabled:opacity-50"
          value={pickerValue}
          disabled={disabled}
          onChange={(e) => {
            const next = (e.target.value + alpha).toUpperCase();
            setDraft(next);
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(() => onChange(next), 400);
          }}
          onBlur={() => {
            if (timer.current) {
              clearTimeout(timer.current);
              timer.current = null;
              if (isColor(draft) && draft !== value) onChange(draft);
            }
          }}
        />
        <Input
          aria-label={label ?? "รหัสสี"}
          className={cn(compactInput, "font-mono uppercase", bad && "border-red-500")}
          placeholder="#RRGGBB"
          maxLength={9}
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitText}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitText();
            }
          }}
        />
      </div>
      {bad ? <p className="text-xs text-red-600">ใช้รูปแบบ #RRGGBB หรือ #RRGGBBAA</p> : null}
    </div>
  );
}

export default function ColorField({ value, disabled, onChange }: FieldProps) {
  return <ColorInput value={typeof value === "string" ? value : undefined} disabled={disabled} onChange={onChange} />;
}
