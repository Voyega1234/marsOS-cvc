"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { LS_LIMITS } from "@/lib/local-seo/config";
import { Field } from "./shared";

/** Keyword chips: type a word and press Enter to add it, click the x to remove it. Shared by the add and edit dialogs. */
export function LocationKeywordInput({ id, value, onChange, disabled }: {
  id: string;
  value: string[];
  onChange: (v: string[]) => void;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState("");
  const full = value.length >= LS_LIMITS.maxKeywords;

  function add() {
    const k = draft.trim().replace(/\s+/g, " ").slice(0, LS_LIMITS.keywordMaxLength);
    if (!k) return;
    if (full || value.some((v) => v.toLowerCase() === k.toLowerCase())) { setDraft(""); return; }
    onChange([...value, k]);
    setDraft("");
  }

  return (
    <Field
      label={`คำค้นหา (สูงสุด ${LS_LIMITS.maxKeywords} คำ)`}
      htmlFor={id}
      hint="คำที่ลูกค้าพิมพ์ใน Google Maps เมื่อหาร้านแบบนี้ พิมพ์แล้วกด Enter เพื่อเพิ่ม"
    >
      <Input
        id={id}
        value={draft}
        disabled={disabled || full}
        maxLength={LS_LIMITS.keywordMaxLength}
        placeholder={full ? "ครบจำนวนคำค้นหาแล้ว" : "เช่น ร้านกาแฟ"}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); add(); }
        }}
        onBlur={add}
      />
      {value.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {value.map((k) => (
            <span key={k} className="inline-flex items-center gap-1 rounded-full bg-brand-mist px-3 py-1 text-xs font-medium text-brand-navy">
              {k}
              <button
                type="button"
                aria-label={`ลบ ${k}`}
                disabled={disabled}
                onClick={() => onChange(value.filter((v) => v !== k))}
                className="rounded-full p-0.5 text-gray-500 hover:bg-white hover:text-brand-navy"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      ) : null}
    </Field>
  );
}
