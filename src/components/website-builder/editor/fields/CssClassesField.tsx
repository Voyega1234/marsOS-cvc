"use client";

import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { compactInput, type FieldProps } from "./common";

const CSS_CLASS_RE = /^[a-z][a-z0-9-]{0,39}$/;
const MAX_CLASSES = 5; // TREE_LIMITS.maxCssClasses

/** Space-separated class names, up to five. */
export default function CssClassesField({ value, disabled, onChange }: FieldProps) {
  const list = Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  const shown = list.join(" ");
  const [draft, setDraft] = useState(shown);
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setDraft(shown);
    setBad(false);
  }, [shown]);
  const commit = () => {
    const parts = draft.split(/\s+/).filter((p) => p.length > 0);
    if (parts.length === 0) {
      setBad(false);
      if (list.length > 0) onChange(undefined);
      return;
    }
    if (parts.length > MAX_CLASSES || parts.some((p) => !CSS_CLASS_RE.test(p))) {
      setBad(true);
      return;
    }
    setBad(false);
    if (parts.join(" ") !== shown) onChange(parts);
  };
  return (
    <div className="grid gap-1">
      <Input
        className={cn(compactInput, bad && "border-red-500")}
        value={draft}
        disabled={disabled}
        placeholder="เช่น card highlight"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") commit(); }}
      />
      {bad ? <p className="text-xs text-red-600">สูงสุด {MAX_CLASSES} class, แต่ละชื่อใช้ a-z 0-9 และ - ขึ้นต้นด้วยตัวอักษร</p> : null}
    </div>
  );
}
