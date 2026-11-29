"use client";

import type { FieldKind } from "@/lib/website-builder/tree/catalogue";
import { valueLabel } from "../inspector-labels";
import { compactSelect, type FieldProps } from "./common";

export default function EnumField({ spec, value, disabled, onChange }: FieldProps) {
  const kind = spec.kind as Extract<FieldKind, { k: "enum" }>;
  const current = typeof value === "string" ? value : "";
  const hasDefault = spec.default !== undefined;
  const values = kind.values.filter((v) => v !== "" || kind.values.length === 1);
  return (
    <select
      className={compactSelect}
      value={current}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value === "" && values.indexOf("") < 0 ? undefined : e.target.value)}
    >
      {current === "" && values.indexOf("") < 0 ? (
        <option value="">{hasDefault ? `ค่าเริ่มต้น (${valueLabel(String(spec.default))})` : "ค่าเริ่มต้น"}</option>
      ) : null}
      {values.map((v) => (
        <option key={v || "empty"} value={v}>{valueLabel(v)}</option>
      ))}
    </select>
  );
}
