"use client";

import { ColorInput } from "./ColorField";
import { NumInput, isRecord, type FieldProps } from "./common";

const PARTS = [
  ["x", "X", -500, 500],
  ["y", "Y", -500, 500],
  ["blur", "เบลอ", 0, 500],
  ["spread", "ขยาย", -500, 500],
] as const;

/** `{ x, y, blur, spread, color }`. */
export default function ShadowField({ value, disabled, onChange }: FieldProps) {
  const cur = isRecord(value) ? value : undefined;
  const num = (k: string): number | undefined => (cur && typeof cur[k] === "number" ? (cur[k] as number) : undefined);
  const color = cur && typeof cur.color === "string" ? cur.color : undefined;
  const write = (patch: Record<string, unknown>) =>
    onChange({ x: num("x") ?? 0, y: num("y") ?? 4, blur: num("blur") ?? 12, spread: num("spread") ?? 0, color: color ?? "#00000033", ...patch });
  return (
    <div className="grid gap-2">
      <div className="grid grid-cols-4 gap-1.5">
        {PARTS.map(([k, label, min, max]) => (
          <label key={k} className="grid gap-0.5">
            <span className="text-center text-[10px] text-gray-500">{label}</span>
            <NumInput value={num(k)} min={min} max={max} disabled={disabled} label={label} className="px-1.5 text-center" onCommit={(n) => write({ [k]: n ?? 0 })} />
          </label>
        ))}
      </div>
      <ColorInput value={color} disabled={disabled} label="สีเงา" onChange={(c) => write({ color: c ?? "#00000033" })} />
    </div>
  );
}
