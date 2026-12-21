"use client";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { IMAGE_STYLES, IMAGE_STYLE_INFO, MAX_IMAGE_TEXT, type ImageStyle } from "@/lib/seeding/types";
import { Field } from "./shared";

/** Which kind of picture to draw, and the words on it for the kinds that have words. */
export default function ImageStylePicker({ idPrefix, style, onStyle, text, onText, manyPosts }: {
  idPrefix: string;
  style: ImageStyle;
  onStyle: (s: ImageStyle) => void;
  text: string;
  onText: (t: string) => void;
  /** The same text would go on several pictures, so the hint says so. */
  manyPosts?: boolean;
}) {
  return (
    <div className="grid grid-cols-1 gap-3">
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">รูปแบบ</legend>
        <div className="grid grid-cols-2 gap-1.5">
          {IMAGE_STYLES.map((s) => (
            <label
              key={s}
              className={cn(
                "flex cursor-pointer items-start gap-2 rounded-xl border p-2.5 focus-within:ring-2 focus-within:ring-ring",
                style === s ? "border-brand-blue bg-brand-mist/60" : "border-input bg-white/70 hover:border-brand-blue/50",
              )}
            >
              <input type="radio" name={`${idPrefix}-style`} value={s} checked={style === s} onChange={() => onStyle(s)} className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-brand-navy">{IMAGE_STYLE_INFO[s].label}</span>
                <span className="block text-[11px] leading-snug text-gray-500">{IMAGE_STYLE_INFO[s].hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {IMAGE_STYLE_INFO[style].hasText ? (
        <Field
          label="ข้อความบนรูป"
          htmlFor={`${idPrefix}-text`}
          hint={text.trim()
            ? `${text.length}/${MAX_IMAGE_TEXT}${manyPosts ? " ใช้ข้อความนี้เหมือนกันทุกรูป" : ""} ข้อความสั้นตัวใหญ่จะสะกดถูกกว่า ตรวจตัวสะกดบนรูปก่อนใช้`
            : `เว้นว่างไว้ AI จะคิดข้อความสั้น ๆ ให้${manyPosts ? "ตามแต่ละโพสต์" : ""} ตรวจตัวสะกดบนรูปก่อนใช้`}
        >
          <Input id={`${idPrefix}-text`} value={text} maxLength={MAX_IMAGE_TEXT} placeholder="เช่น เช็ค 3 ข้อนี้ก่อนซื้อ" onChange={(e) => onText(e.target.value)} />
        </Field>
      ) : null}
    </div>
  );
}
