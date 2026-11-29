"use client";

import { Switch } from "@/components/ui/switch";
import type { FieldProps } from "./common";

export default function BooleanField({ value, disabled, onChange }: FieldProps) {
  return <Switch checked={value === true} disabled={disabled} onCheckedChange={(v) => onChange(v)} />;
}
