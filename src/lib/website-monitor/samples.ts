/**
 * Website Monitor: one sample of every alert format, for the "send every format" test in Settings
 * (owner's order, 2026-11-30: see every message the module can send, in Slack).
 * Pure and safe to import from the browser: no database, no network. The cause texts are copies of the ones
 * check.ts produces (samples.test.ts compares the HTTP ones), because check.ts itself needs Node modules.
 */
import type { WmEvent } from "./engine";
import { messageFor } from "./slack";

export interface WmSample {
  key: string;
  /** Shown on the first line of the sample message and in the Settings page. */
  label: string;
  build: (now: Date) => WmEvent;
}

const minutesAgo = (now: Date, min: number) => new Date(now.getTime() - min * 60_000);
const daysAhead = (now: Date, days: number) => new Date(now.getTime() + days * 86_400_000);

function down(key: string, label: string, cause: Extract<WmEvent, { type: "down" }>["cause"], detail: string, httpStatus: number | null): WmSample {
  return { key, label, build: (now) => ({ type: "down", cause, detail, httpStatus, since: minutesAgo(now, 6) }) };
}

function blocked(key: string, label: string, detail: string, httpStatus: number): WmSample {
  return { key, label, build: (now) => ({ type: "blocked", detail, httpStatus, since: minutesAgo(now, 6) }) };
}

export const WM_SAMPLES: WmSample[] = [
  down("down_404", "DOWN: ไม่พบหน้า (404)", "http_4xx", "HTTP 404 (Not Found)", 404),
  down("down_4xx", "DOWN: เว็บปฏิเสธคำขอ (4xx อื่น)", "http_4xx", "HTTP 400 (Bad Request)", 400),
  down("down_500", "DOWN: ระบบหลังบ้าน error (500)", "http_5xx", "HTTP 500 (Internal Server Error)", 500),
  down("down_503", "DOWN: server ล่ม (502 / 503 / 504)", "http_5xx", "HTTP 503 (Service Unavailable)", 503),
  down("down_522", "DOWN: error ของ Cloudflare (520 ถึง 526)", "http_5xx", "HTTP 522 (Cloudflare: Connection Timed Out)", 522),
  down("down_5xx", "DOWN: server ตอบ error (5xx อื่น)", "http_5xx", "HTTP 501 (Not Implemented)", 501),
  down("down_timeout", "DOWN: timeout", "timeout", "Connection timed out", null),
  down("down_dns", "DOWN: DNS พัง", "dns", "DNS lookup failed (domain not found)", null),
  down("down_refused", "DOWN: server ปฏิเสธการเชื่อมต่อ", "refused", "Connection refused", null),
  down("down_reset", "DOWN: server ตัดการเชื่อมต่อ", "reset", "Connection reset by the server", null),
  down("down_tls", "DOWN: SSL มีปัญหา", "tls", "TLS/certificate error (CERT_HAS_EXPIRED)", null),
  down("down_keyword", "DOWN: ไม่เจอ keyword", "keyword", 'Keyword "ราคา" was not found on the page', 200),
  down("down_redirect", "DOWN: redirect ผิดปกติ", "redirect", "Too many redirects (more than 5)", 301),
  down("down_blocked_target", "DOWN: ที่อยู่ปลายทางเป็นเครือข่ายภายใน", "blocked_target", "Target address is not allowed (private or reserved network)", null),
  blocked("blocked_403", "WARNING: เว็บบล็อกตัวตรวจ (401 / 403)", "Monitor blocked: HTTP 403 (Forbidden), server cloudflare", 403),
  blocked("blocked_429", "WARNING: เว็บจำกัดจำนวนคำขอ (429)", "Monitor blocked: HTTP 429 (Too Many Requests), server nginx", 429),
  blocked("blocked_bot", "WARNING: ระบบกันบอตบล็อกตัวตรวจ", "Cloudflare bot challenge", 503),
  { key: "up", label: "UP: เว็บกลับมาปกติ", build: () => ({ type: "up", durationSec: 754 }) },
  { key: "slow", label: "SLOW: เว็บตอบช้า", build: () => ({ type: "slow", responseMs: 4200, thresholdMs: 3000 }) },
  { key: "ssl", label: "SSL: ใบรับรองใกล้หมดอายุ", build: (now) => ({ type: "ssl", daysLeft: 7, expiresAt: daysAhead(now, 7) }) },
  {
    key: "domain_expiring",
    label: "DOMAIN: โดเมนใกล้หมดอายุ",
    build: (now) => ({ type: "domain", domain: "example.com", daysLeft: 14, expiresAt: daysAhead(now, 14) }),
  },
  {
    key: "domain_expired",
    label: "DOMAIN: โดเมนหมดอายุแล้ว",
    build: (now) => ({ type: "domain", domain: "example.com", daysLeft: -3, expiresAt: daysAhead(now, -3) }),
  },
];

/** The site every sample is about. It is not a real monitor, so the sample carries no owner tag and no link to Mars. */
const SAMPLE_MONITOR = { id: "sample", name: "เว็บตัวอย่าง", url: "https://example.com/" };

/** The Slack text of one sample: a first line that says it is not a real event, then the alert exactly as it is sent. */
export function sampleMessage(key: string, now: Date = new Date()): string | null {
  const s = WM_SAMPLES.find((x) => x.key === key);
  if (!s) return null;
  return [`:test_tube: *ข้อความตัวอย่าง ไม่ใช่เหตุการณ์จริง* ${s.label}`, messageFor(s.build(now), SAMPLE_MONITOR, null)].join("\n");
}
