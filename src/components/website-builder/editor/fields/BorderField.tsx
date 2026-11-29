"use client";

import { valueLabel } from "../inspector-labels";
import BoxField from "./BoxField";
import { NumInput, compactSelect, isRecord, type FieldProps } from "./common";

const STYLES = ["solid", "dashed", "dotted", "double"];

/** `{ style, width }`; width is a number (px) or, when the stored value already has it, a four-side box. */
export default function BorderField({ value, disabled, onChange }: FieldProps) {
  const cur = isRecord(value) ? value : undefined;
  const style = cur && typeof cur.style === "string" ? cur.style : "solid";
  const width = cur ? cur.width : undefined;
  return (
    <div className="grid gap-2">
      <div className="grid grid-cols-2 gap-2">
        <label className="grid gap-0.5">
          <span className="text-[10px] text-gray-500">รูปแบบเส้น</span>
          <select
            className={compactSelect}
            value={cur ? style : ""}
            disabled={disabled}
            onChange={(e) => (e.target.value === "" ? onChange(undefined) : onChange({ style: e.target.value, width: width ?? 1 }))}
          >
            {!cur ? <option value="">ไม่มีเส้นขอบ</option> : null}
            {STYLES.map((s) => (
              <option key={s} value={s}>{valueLabel(s)}</option>
            ))}
          </select>
        </label>
        {typeof width === "number" || width === undefined ? (
          <label className="grid gap-0.5">
            <span className="text-[10px] text-gray-500">ความหนา (px)</span>
            <NumInput
              value={typeof width === "number" ? width : undefined}
              min={0}
              max={100}
              disabled={disabled || !cur}
              label="ความหนาเส้นขอบ"
              onCommit={(n) => onChange({ style, width: n ?? 1 })}
            />
          </label>
        ) : null}
      </div>
      {isRecord(width) ? (
        <BoxField
          spec={{ kind: { k: "box", units: ["px"] } }}
          value={width}
          disabled={disabled}
          onChange={(w) => onChange({ style, width: w ?? 1 })}
        />
      ) : null}
    </div>
  );
}
