"use client";

import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { isAllowedUrl } from "@/lib/website-builder/tree/text";
import { cn } from "@/lib/utils";
import { compactInput, compactSelect, isRecord, type FieldProps } from "./common";

type Mode = "none" | "url" | "page";

/** `{ url, newTab?, nofollow? }` or `{ pageId, newTab?, nofollow? }`. */
export default function LinkField({ value, disabled, ctx, onChange }: FieldProps) {
  const cur = isRecord(value) ? value : undefined;
  const mode: Mode = !cur ? "none" : typeof cur.pageId === "string" ? "page" : "url";
  const url = cur && typeof cur.url === "string" ? cur.url : "";
  const [draft, setDraft] = useState(url);
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setDraft(url);
    setBad(false);
  }, [url]);
  const pages = ctx ? ctx.pages : [];
  const flags = (): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    if (cur && cur.newTab === true) out.newTab = true;
    if (cur && cur.nofollow === true) out.nofollow = true;
    return out;
  };

  const commitUrl = () => {
    const t = draft.trim();
    if (t === "") {
      setBad(false);
      if (cur) onChange(undefined);
      return;
    }
    if (!isAllowedUrl(t)) {
      setBad(true);
      return;
    }
    setBad(false);
    if (t !== url) onChange({ url: t, ...flags() });
  };

  return (
    <div className="grid gap-1.5">
      <select
        className={compactSelect}
        value={mode}
        disabled={disabled}
        aria-label="ชนิดลิงก์"
        onChange={(e) => {
          const m = e.target.value as Mode;
          if (m === "none") onChange(undefined);
          else if (m === "url") onChange({ url: "#", ...flags() });
          else if (pages[0]) onChange({ pageId: pages[0].id, ...flags() });
        }}
      >
        <option value="none">ไม่มีลิงก์</option>
        <option value="url">ที่อยู่เว็บ (URL)</option>
        <option value="page" disabled={pages.length === 0}>หน้าในเว็บไซต์นี้</option>
      </select>
      {mode === "url" ? (
        <>
          <Input
            className={cn(compactInput, bad && "border-red-500")}
            placeholder="https://..."
            aria-label="URL"
            value={draft}
            disabled={disabled}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitUrl}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitUrl();
              }
            }}
          />
          {bad ? <p className="text-xs text-red-600">ใช้ได้เฉพาะ https, http, mailto, tel, ลิงก์ในเว็บ หรือ #</p> : null}
        </>
      ) : null}
      {mode === "page" && cur ? (
        <select
          className={compactSelect}
          aria-label="หน้า"
          value={String(cur.pageId)}
          disabled={disabled}
          onChange={(e) => onChange({ pageId: e.target.value, ...flags() })}
        >
          {pages.map((p) => (
            <option key={p.id} value={p.id}>{p.title}{p.isHome ? " (หน้าแรก)" : ""}</option>
          ))}
          {pages.every((p) => p.id !== cur.pageId) ? <option value={String(cur.pageId)}>{String(cur.pageId)}</option> : null}
        </select>
      ) : null}
      {mode !== "none" && cur ? (
        <label className="flex items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            className="h-4 w-4 rounded border-input"
            checked={cur.newTab === true}
            disabled={disabled}
            onChange={(e) => {
              const next: Record<string, unknown> = { ...cur };
              if (e.target.checked) next.newTab = true;
              else delete next.newTab;
              onChange(next);
            }}
          />
          เปิดในแท็บใหม่
        </label>
      ) : null}
    </div>
  );
}
