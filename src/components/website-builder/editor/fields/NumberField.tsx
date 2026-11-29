"use client";

import type { FieldKind } from "@/lib/website-builder/tree/catalogue";
import { NumInput, type FieldProps } from "./common";

export default function NumberField({ spec, value, disabled, onChange }: FieldProps) {
  const kind = spec.kind as Extract<FieldKind, { k: "number" }>;
  return (
    <NumInput
      value={typeof value === "number" ? value : undefined}
      min={kind.min}
      max={kind.max}
      integer={kind.integer}
      disabled={disabled}
      onCommit={(n) => onChange(n)}
    />
  );
}
