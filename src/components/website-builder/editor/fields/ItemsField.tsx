"use client";

import { Plus, Trash2 } from "lucide-react";
import type { FieldKind } from "@/lib/website-builder/tree/catalogue";
import { Button } from "@/components/ui/button";
import { fieldLabel } from "../inspector-labels";
import { defaultValueFor } from "../inspector-logic";
import FieldControl from "./FieldControl";
import { isRecord, type FieldProps } from "./common";

function newRowId(): string {
  let id = "";
  for (let i = 0; i < 7; i += 1) id += Math.floor(Math.random() * 16).toString(16);
  return id;
}

/** Simple repeater: rows of sub-fields, add and remove within min/max. (No catalogue type uses it yet.) */
export default function ItemsField({ spec, value, disabled, ctx, onChange }: FieldProps) {
  const kind = spec.kind as Extract<FieldKind, { k: "items" }>;
  const rows = Array.isArray(value) ? value.filter(isRecord) : [];
  const update = (next: Array<Record<string, unknown>>) => onChange(next);
  return (
    <div className="grid gap-2">
      {rows.map((row, i) => (
        <div key={typeof row.id === "string" ? row.id : i} className="grid gap-2 rounded-xl border border-input p-2">
          {Object.keys(kind.item).map((key) => {
            const sub = kind.item[key];
            if (!sub) return null;
            return (
              <label key={key} className="grid gap-0.5">
                <span className="text-[11px] text-gray-500">{fieldLabel("content", key)}</span>
                <FieldControl
                  spec={sub}
                  value={row[key]}
                  disabled={disabled}
                  ctx={ctx}
                  onChange={(v) => {
                    const copy = rows.slice();
                    const nextRow: Record<string, unknown> = { ...row };
                    if (v === undefined) delete nextRow[key];
                    else nextRow[key] = v;
                    copy[i] = nextRow;
                    update(copy);
                  }}
                />
              </label>
            );
          })}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="justify-self-end"
            disabled={disabled || rows.length <= kind.min}
            onClick={() => update(rows.filter((_, j) => j !== i))}
          >
            <Trash2 className="mr-1.5 h-4 w-4" />ลบรายการ
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled || rows.length >= kind.max}
        onClick={() => {
          const row: Record<string, unknown> = { id: newRowId() };
          for (const key of Object.keys(kind.item)) {
            const sub = kind.item[key];
            if (sub && sub.required) row[key] = defaultValueFor(sub);
          }
          update(rows.concat([row]));
        }}
      >
        <Plus className="mr-1.5 h-4 w-4" />เพิ่มรายการ
      </Button>
    </div>
  );
}
