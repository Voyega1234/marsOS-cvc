"use client";

import { useEffect, useRef, useState } from "react";
import type { FieldKind } from "@/lib/website-builder/tree/catalogue";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { decodeText, encodeText } from "../inspector-logic";
import { compactInput, type FieldProps } from "./common";

/**
 * Plain-text editing of a stored text value. Inline text is shown unescaped; the rich `html` field of the text
 * widget is shown as plain paragraphs (tags removed; a blank line starts a new paragraph) and written back as
 * escaped `<p>` paragraphs, so links and bold inside an existing paragraph are not kept after an edit here.
 * Commits 500 ms after typing stops and on blur.
 */
export default function TextField({ spec, value, disabled, onChange }: FieldProps) {
  const kind = spec.kind as Extract<FieldKind, { k: "text" }>;
  const stored = typeof value === "string" ? value : "";
  const decoded = decodeText(kind.cls, stored);
  const [draft, setDraft] = useState(decoded);
  const [error, setError] = useState<string | null>(null);
  const focused = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ decoded, onChange });
  latest.current = { decoded, onChange };

  useEffect(() => {
    if (!focused.current) setDraft(decoded);
  }, [decoded]);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const commit = (text: string) => {
    if (text === latest.current.decoded) {
      setError(null);
      return;
    }
    if (text.trim().length === 0 && spec.required) {
      setError("ห้ามเว้นว่าง");
      return;
    }
    const encoded = text.trim().length === 0 ? undefined : encodeText(kind.cls, text);
    if (encoded !== undefined && encoded.length > kind.max) {
      setError(`ยาวเกิน ${kind.max} ตัวอักษร`);
      return;
    }
    setError(null);
    latest.current.onChange(encoded);
  };

  const onType = (text: string) => {
    setDraft(text);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => commit(text), 500);
  };
  const onBlur = () => {
    focused.current = false;
    if (timer.current) clearTimeout(timer.current);
    commit(draft);
  };

  const multiline = kind.max > 120 || kind.cls === "rich";
  return (
    <div className="grid gap-1">
      {multiline ? (
        <Textarea
          className="min-h-[96px] rounded-lg px-2.5 py-2 text-[13px]"
          value={draft}
          disabled={disabled}
          onFocus={() => { focused.current = true; }}
          onChange={(e) => onType(e.target.value)}
          onBlur={onBlur}
        />
      ) : (
        <Input
          className={compactInput}
          value={draft}
          disabled={disabled}
          onFocus={() => { focused.current = true; }}
          onChange={(e) => onType(e.target.value)}
          onBlur={onBlur}
          onKeyDown={(e) => { if (e.key === "Enter") commit(draft); }}
        />
      )}
      {error ? <p className="text-xs text-red-600">{error}</p> : null}
    </div>
  );
}
