/** โดเมนแบบมาตรฐานของคลังเว็บ: ตัวพิมพ์เล็ก ไม่มี protocol / www / path / port (ไฟล์บริสุทธิ์ ใช้ได้ทั้ง client และ server) */
export function normalizeDomain(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/^www\./, "")
    .split(/[\/?#]/)[0]
    .replace(/:\d+$/, "");
}

/** หน้าตาเป็นโดเมนจริง (มีจุด, ไม่มีช่องว่าง, TLD เป็นตัวอักษร) */
export function looksLikeDomain(d: string): boolean {
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(d);
}

/** คืน URL เฉพาะ http/https ที่ parse ได้ นอกนั้นคืน "" (กัน javascript: / data: ที่มากับไฟล์) */
export function safeHttpUrl(v: unknown, max = 1000): string {
  if (typeof v !== "string") return "";
  const s = v.trim();
  if (!/^https?:\/\//i.test(s) || s.length > max) return "";
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? s : "";
  } catch {
    return "";
  }
}

/**
 * URL ที่คนพิมพ์เอง: มี http/https อยู่แล้วคืนตามที่พิมพ์; ไม่มี scheme แต่ขึ้นต้นด้วยโดเมนจริง (เช่น example.com/page)
 * เติม https:// ให้; scheme อื่นหรือข้อความที่ไม่ใช่ที่อยู่เว็บคืน ""
 */
export function ensureHttpUrl(v: unknown, max = 1000): string {
  if (typeof v !== "string") return "";
  const s = v.trim();
  if (!s || /\s/.test(s)) return "";
  if (/^https?:\/\//i.test(s)) return safeHttpUrl(s, max);
  if (s.includes("://")) return "";
  const bare = s.replace(/^\/\//, "");
  return looksLikeDomain(normalizeDomain(bare)) ? safeHttpUrl(`https://${bare}`, max) : "";
}
