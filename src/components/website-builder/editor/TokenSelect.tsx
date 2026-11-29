"use client";

import type { FieldSpec } from "@/lib/website-builder/tree/catalogue";
import type { ResolvedDesignSystem } from "@/lib/website-builder/elementor/types";
import { cn } from "@/lib/utils";
import { compactSelect } from "./fields/common";
import { tokensFor } from "./inspector-logic";

/** Short text of what a token stands for, for the option label and the preview. */
function describe(tokenId: string, ds: ResolvedDesignSystem): string {
  if (Object.prototype.hasOwnProperty.call(ds.colors, tokenId)) return ds.colors[tokenId] as string;
  if (Object.prototype.hasOwnProperty.call(ds.typography, tokenId)) {
    const t = ds.typography[tokenId];
    if (!t) return "";
    const parts: string[] = [];
    if (t.fontFamily) parts.push(t.fontFamily);
    if (t.fontSize) parts.push(`${t.fontSize.value}${t.fontSize.unit}`);
    if (t.fontWeight) parts.push(String(t.fontWeight));
    return parts.join(" · ");
  }
  if (Object.prototype.hasOwnProperty.call(ds.spacing, tokenId)) {
    const s = ds.spacing[tokenId];
    return s ? `${s.value}${s.unit ?? "px"}` : "";
  }
  return "";
}

/** "ใช้ค่าจากระบบดีไซน์": a token of the field's family, or "กำหนดเอง" (null) to write a literal. */
export default function TokenSelect({ spec, tokenId, tokenIds, ds, disabled, onSelect }: {
  spec: FieldSpec;
  tokenId: string | undefined;
  tokenIds: readonly string[];
  ds: ResolvedDesignSystem;
  disabled: boolean;
  onSelect: (tokenId: string | null) => void;
}) {
  const options = tokensFor(spec, tokenIds);
  if (options.length === 0) return null;
  const known = tokenId === undefined || options.indexOf(tokenId) >= 0;
  const preview = tokenId ? describe(tokenId, ds) : "";
  const swatch = tokenId && spec.kind.k === "color" && preview ? preview : null;
  return (
    <div className="grid gap-1">
      <span className="text-[10px] text-gray-500">ใช้ค่าจากระบบดีไซน์</span>
      <div className="flex items-center gap-1.5">
        {swatch ? (
          <span
            aria-hidden
            className="h-9 w-9 shrink-0 rounded-lg border border-input"
            style={{ background: swatch }}
          />
        ) : null}
        <select
          aria-label="ใช้ค่าจากระบบดีไซน์"
          className={cn(compactSelect, "min-w-0 flex-1")}
          value={tokenId ?? ""}
          disabled={disabled}
          onChange={(e) => onSelect(e.target.value === "" ? null : e.target.value)}
        >
          <option value="">กำหนดเอง</option>
          {!known && tokenId ? <option value={tokenId}>{tokenId}</option> : null}
          {options.map((id) => {
            const d = describe(id, ds);
            return (
              <option key={id} value={id}>{d ? `${id} (${d})` : id}</option>
            );
          })}
        </select>
      </div>
      {tokenId && !swatch && preview ? <p className="text-xs text-gray-500">{preview}</p> : null}
    </div>
  );
}
