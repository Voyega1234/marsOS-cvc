"use client";

import { NumInput, isRecord, type FieldProps } from "./common";

/** `{ row, column, unit: "px" }`. */
export default function GapField({ value, disabled, onChange }: FieldProps) {
  const cur = isRecord(value) ? value : undefined;
  const get = (k: "row" | "column"): number | undefined => (cur && typeof cur[k] === "number" ? (cur[k] as number) : undefined);
  const write = (k: "row" | "column", n: number | undefined) => {
    if (n === undefined) {
      if (cur) onChange(undefined);
      return;
    }
    onChange({ row: get("row") ?? 0, column: get("column") ?? 0, [k]: n, unit: "px" });
  };
  return (
    <div className="grid grid-cols-2 gap-1.5">
      <label className="grid gap-0.5">
        <span className="text-[10px] text-gray-500">แถว (px)</span>
        <NumInput value={get("row")} min={0} max={10000} disabled={disabled} label="ระยะห่างแถว" onCommit={(n) => write("row", n)} />
      </label>
      <label className="grid gap-0.5">
        <span className="text-[10px] text-gray-500">คอลัมน์ (px)</span>
        <NumInput value={get("column")} min={0} max={10000} disabled={disabled} label="ระยะห่างคอลัมน์" onCommit={(n) => write("column", n)} />
      </label>
    </div>
  );
}
