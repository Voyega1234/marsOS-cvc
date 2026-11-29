"use client";

import type { FieldKind } from "@/lib/website-builder/tree/catalogue";
import { LengthInput, type FieldProps } from "./common";

export default function LengthField({ spec, value, disabled, onChange }: FieldProps) {
  const kind = spec.kind as Extract<FieldKind, { k: "length" }>;
  return <LengthInput value={value} units={kind.units} min={kind.min} max={kind.max} disabled={disabled} onChange={onChange} />;
}
