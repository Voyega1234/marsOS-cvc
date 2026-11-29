"use client";

import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { compactInput, type FieldProps } from "./common";

const CSS_ID_RE = /^[a-z][a-z0-9-]{0,49}$/;

export default function CssIdField({ value, disabled, onChange }: FieldProps) {
  const shown = typeof value === "string" ? value : "";
  const [draft, setDraft] = useState(shown);
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setDraft(shown);
    setBad(false);
  }, [shown]);
  const commit = () => {
    const t = draft.trim();
    if (t === "") {
      setBad(false);
      if (shown !== "") onChange(undefined);
      return;
    }
    if (!CSS_ID_RE.test(t)) {
      setBad(true);
      return;
    }
    setBad(false);
    if (t !== shown) onChange(t);
  };
  return (
    <div className="grid gap-1">
      <Input
        className={cn(compactInput, bad && "border-red-500")}
        value={draft}
        disabled={disabled}
        placeholder="เช่น hero-section"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") commit(); }}
      />
      {bad ? <p className="text-xs text-red-600">ใช้ a-z 0-9 และ - ขึ้นต้นด้วยตัวอักษร ยาวไม่เกิน 50</p> : null}
    </div>
  );
}
