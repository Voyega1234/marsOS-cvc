/** Mars Report: the language a report is written in, picked with a button or named in the chat. No server imports. */

export const LANGUAGES = [
  { id: "th", label: "ไทย", prompt: "ภาษาไทย", word: "ไทย|thai", locale: "th-TH-u-ca-gregory" },
  { id: "en", label: "English", prompt: "ภาษาอังกฤษ (English)", word: "อังกฤษ|english|eng", locale: "en-GB" },
  { id: "zh", label: "中文", prompt: "ภาษาจีนตัวย่อ (简体中文)", word: "จีน|chinese|中文", locale: "en-GB" },
  { id: "ja", label: "日本語", prompt: "ภาษาญี่ปุ่น (日本語)", word: "ญี่ปุ่น|japanese|日本語", locale: "en-GB" },
  { id: "ko", label: "한국어", prompt: "ภาษาเกาหลี (한국어)", word: "เกาหลี|korean|한국어", locale: "en-GB" },
] as const;

export type LanguageId = (typeof LANGUAGES)[number]["id"];
export const DEFAULT_LANGUAGE: LanguageId = "th";

export const isLanguage = (v: unknown): v is LanguageId => LANGUAGES.some((l) => l.id === v);
export const languageById = (id: LanguageId | undefined) => LANGUAGES.find((l) => l.id === id) ?? LANGUAGES[0];

// "keyword ภาษาอังกฤษ" talks about the data and "ตอบเป็นภาษาอังกฤษ" about one answer: neither sets the language of the report
const ABOUT_DATA = /(?:keywords?|คีย์เวิร์ด|คำค้น(?:หา)?|คำ|query|queries|บทความ|หน้าเว็บ|หน้า|เว็บ(?:ไซต์)?|prompts?|ลูกค้า|ตอบ(?:กลับ)?(?:มา)?|answer|reply)\s*(?:ที่)?\s*(?:เป็น|in)?\s*$/i;

/** The report language the text asks for, or null. */
export function languageInText(text: string): LanguageId | null {
  let found: { id: LanguageId; at: number } | null = null;
  for (const { id, word } of LANGUAGES) {
    const re = new RegExp(`(?:ภาษา|เป็น(?:ภาษา)?|แปล(?:เป็น)?|\\bin\\s+|\\binto\\s+|\\bto\\s+)\\s*(?:${word})|\\b(?:english|thai|chinese|japanese|korean)\\s+(?:version|report|language)`, "gi");
    for (const m of Array.from(text.matchAll(re))) {
      if (!new RegExp(word, "i").test(m[0])) continue;
      if (ABOUT_DATA.test(text.slice(0, m.index))) continue;
      // The last one named wins: "จากภาษาไทยเป็นภาษาอังกฤษ"
      if (!found || m.index! >= found.at) found = { id, at: m.index! };
    }
  }
  return found?.id ?? null;
}
