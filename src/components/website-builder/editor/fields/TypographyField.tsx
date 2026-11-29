"use client";

import { valueLabel } from "../inspector-labels";
import { LengthInput, compactSelect, isRecord, type FieldProps } from "./common";

/**
 * Copy of DEFAULT_FONTS in tree/fields.ts (that module imports node:crypto, so it cannot be bundled for the
 * browser). Keep the two lists the same: the tree rejects a family that is not in its list (E-045).
 */
const FONTS = [
  "Kanit", "Prompt", "Sarabun", "IBM Plex Sans Thai", "Noto Sans Thai", "Noto Serif Thai", "Anuphan",
  "Bai Jamjuree", "Mitr", "Chakra Petch", "Inter", "Manrope", "Poppins", "DM Sans",
];
const WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900];
const TRANSFORMS = ["none", "uppercase", "lowercase", "capitalize"];
const STYLES = ["normal", "italic"];

/** `{ fontFamily, fontWeight, fontSize, lineHeight, letterSpacing, textTransform, fontStyle }`, every part optional. */
export default function TypographyField({ spec, value, disabled, onChange }: FieldProps) {
  const cur = isRecord(value) ? value : {};
  const set = (key: string, v: unknown) => {
    const next: Record<string, unknown> = { ...cur };
    if (v === undefined || v === "") delete next[key];
    else next[key] = v;
    // A required-global field keeps `{}` instead of being cleared (the tree needs a literal or a token).
    onChange(Object.keys(next).length === 0 && !spec.g ? undefined : next);
  };
  const family = typeof cur.fontFamily === "string" ? cur.fontFamily : "";
  const weight = typeof cur.fontWeight === "number" ? String(cur.fontWeight) : "";
  const transform = typeof cur.textTransform === "string" ? cur.textTransform : "";
  const fstyle = typeof cur.fontStyle === "string" ? cur.fontStyle : "";
  const fonts = family && FONTS.indexOf(family) < 0 ? [family].concat(FONTS) : FONTS;
  return (
    <div className="grid gap-2">
      <label className="grid gap-0.5">
        <span className="text-[10px] text-gray-500">ฟอนต์</span>
        <select className={compactSelect} value={family} disabled={disabled} onChange={(e) => set("fontFamily", e.target.value)}>
          <option value="">ค่าเริ่มต้น</option>
          {fonts.map((f) => (
            <option key={f} value={f}>{f}</option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-2">
        <div className="grid gap-0.5">
          <span className="text-[10px] text-gray-500">ขนาด</span>
          <LengthInput value={cur.fontSize} units={["px", "em", "rem", "vw"]} min={1} max={1000} disabled={disabled} label="ขนาดตัวอักษร" onChange={(v) => set("fontSize", v)} />
        </div>
        <label className="grid gap-0.5">
          <span className="text-[10px] text-gray-500">น้ำหนัก</span>
          <select className={compactSelect} value={weight} disabled={disabled} onChange={(e) => set("fontWeight", e.target.value === "" ? undefined : Number(e.target.value))}>
            <option value="">ค่าเริ่มต้น</option>
            {WEIGHTS.map((w) => (
              <option key={w} value={w}>{w}</option>
            ))}
          </select>
        </label>
        <div className="grid gap-0.5">
          <span className="text-[10px] text-gray-500">ความสูงบรรทัด</span>
          <LengthInput value={cur.lineHeight} units={["em", "px", "rem"]} min={0.1} max={1000} disabled={disabled} label="ความสูงบรรทัด" onChange={(v) => set("lineHeight", v)} />
        </div>
        <div className="grid gap-0.5">
          <span className="text-[10px] text-gray-500">ระยะห่างตัวอักษร</span>
          <LengthInput value={cur.letterSpacing} units={["px", "em"]} min={-100} max={100} disabled={disabled} label="ระยะห่างตัวอักษร" onChange={(v) => set("letterSpacing", v)} />
        </div>
        <label className="grid gap-0.5">
          <span className="text-[10px] text-gray-500">การแปลงตัวอักษร</span>
          <select className={compactSelect} value={transform} disabled={disabled} onChange={(e) => set("textTransform", e.target.value)}>
            <option value="">ค่าเริ่มต้น</option>
            {TRANSFORMS.map((t) => (
              <option key={t} value={t}>{valueLabel(t)}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-0.5">
          <span className="text-[10px] text-gray-500">รูปแบบ</span>
          <select className={compactSelect} value={fstyle} disabled={disabled} onChange={(e) => set("fontStyle", e.target.value)}>
            <option value="">ค่าเริ่มต้น</option>
            {STYLES.map((t) => (
              <option key={t} value={t}>{valueLabel(t)}</option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}
