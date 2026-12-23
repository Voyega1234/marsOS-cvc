/**
 * ชื่อเอกสารจากลิงก์ Google Drive / Docs (อ่าน <title> ของหน้า) — best effort, ไม่ throw
 *
 * - ใช้เฉพาะลิงก์ที่ผ่าน normalizeAttachmentLink แล้ว (https + docs.google.com / drive.google.com)
 * - ตาม redirect เองทีละขั้น และตามเฉพาะเมื่อปลายทางยังเป็น docs.google.com / drive.google.com
 *   (เอกสารที่ไม่เปิดสาธารณะจะเด้งไปหน้า sign-in = ไม่ได้ชื่อ ผู้เรียกใช้ชื่อสำรองแทน)
 * - ไม่ส่ง cookie / header ของผู้ใช้ อ่านไม่เกิน MAX_BYTES ภายใน TIMEOUT_MS
 */
import { googleTitleFromHtml } from "./attachments";

const TIMEOUT_MS = 4_000;
const MAX_BYTES = 256 * 1024;
const MAX_REDIRECTS = 3;
const ALLOWED_HOSTS = new Set(["docs.google.com", "drive.google.com"]);

function allowedUrl(raw: string, base?: string): URL | null {
  try {
    const u = new URL(raw, base);
    if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
    return ALLOWED_HOSTS.has(u.hostname.toLowerCase()) ? u : null;
  } catch {
    return null;
  }
}

async function readCapped(res: Response, deadline: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < MAX_BYTES && Date.now() < deadline) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      size += value.length;
      // <title> อยู่ต้น <head> — เจอแล้วหยุดอ่าน
      if (/<\/title>/i.test(new TextDecoder().decode(value))) break;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  const all = new Uint8Array(Math.min(size, MAX_BYTES));
  let off = 0;
  for (const c of chunks) {
    const part = c.subarray(0, all.length - off);
    all.set(part, off);
    off += part.length;
    if (off >= all.length) break;
  }
  return new TextDecoder().decode(all);
}

export async function fetchGoogleDocTitle(link: string): Promise<string> {
  let url = allowedUrl(link);
  if (!url) return "";
  const deadline = Date.now() + TIMEOUT_MS;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await fetch(url.toString(), {
        method: "GET",
        redirect: "manual",
        signal: ctrl.signal,
        cache: "no-store",
        headers: { Accept: "text/html", "Accept-Language": "th,en;q=0.8", "User-Agent": "Mozilla/5.0 (compatible; MarsOS-link-title)" },
      });
      if (res.status >= 300 && res.status < 400) {
        res.body?.cancel().catch(() => {});
        const next = allowedUrl(res.headers.get("location") ?? "", url.toString());
        if (!next) return "";
        url = next;
        continue;
      }
      if (!res.ok || !(res.headers.get("content-type") ?? "").toLowerCase().includes("text/html")) {
        res.body?.cancel().catch(() => {});
        return "";
      }
      return googleTitleFromHtml(await readCapped(res, deadline));
    }
    return "";
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}
