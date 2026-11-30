/** Website Monitor: Slack incoming-webhook messages. Nothing here throws and nothing logs the webhook URL. */
import type { WmEvent } from "./engine";
import { formatDuration } from "./format";
import type { CauseCode } from "./types";

export function isSlackWebhook(url: string): boolean {
  return typeof url === "string" && url.startsWith("https://hooks.slack.com/") && url.length > "https://hooks.slack.com/".length;
}

export async function postSlack(
  url: string,
  text: string,
): Promise<{ ok: boolean; status: number | null; error: string | null }> {
  if (!isSlackWebhook(url)) return { ok: false, status: null, error: "Not a Slack webhook URL" };
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(8000),
      redirect: "error",
    });
    if (res.ok) return { ok: true, status: res.status, error: null };
    return { ok: false, status: res.status, error: `Slack answered HTTP ${res.status}` };
  } catch (e) {
    const name = (e as { name?: string } | null)?.name;
    return { ok: false, status: null, error: name === "TimeoutError" ? "Slack did not answer within 8 seconds" : "Could not reach Slack" };
  }
}

/** "2026-01-01 14:05:09 (Asia/Bangkok)" */
export function formatBangkok(d: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const p = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
  const hour = p("hour") === "24" ? "00" : p("hour");
  return `${p("year")}-${p("month")}-${p("day")} ${hour}:${p("minute")}:${p("second")} (Asia/Bangkok)`;
}

/** Slack reads &, < and > as markup, so text that comes from a monitor or a checked site is escaped. */
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** A Slack member id such as "U012ABCDEF" from "U012ABCDEF", "@u012abcdef" or "<@U012ABCDEF>"; null when it is not one. */
export function normalizeSlackMemberId(input: string): string | null {
  if (typeof input !== "string") return null;
  let v = input.trim();
  if (v.startsWith("<") && v.endsWith(">")) v = v.slice(1, -1).trim();
  if (v.startsWith("@")) v = v.slice(1).trim();
  v = v.toUpperCase();
  return /^[UW][A-Z0-9]{5,20}$/.test(v) ? v : null;
}

/** A person to tag in an alert: Slack member id plus the name the message addresses them by. */
export interface SlackMention {
  memberId: string;
  name: string;
}

/**
 * The line that tags the owners and addresses them by name, for example "<@U012ABCDEF> พี่กิ๊กครับ"
 * (wording set by the owner on 2026-11-30: "พี่" + name + "ครับ", names stored in Thai; the ending was "ค้าบ" at first and the owner changed it to "ครับ" the same day).
 * A name in Latin letters gets a space on each side ("พี่ Giggs ครับ"), a Thai name does not.
 * A name that already starts with "พี่" or "คุณ" is used as typed.
 * The tag itself must stay unescaped; the name is typed by a user, so it is escaped. Invalid ids and repeats are dropped.
 */
function ownerLine(mentions: SlackMention[]): string | null {
  const latin = /[A-Za-z0-9]/;
  const seen = new Set<string>();
  const parts: string[] = [];
  let lastName = "";
  for (const m of mentions) {
    const id = normalizeSlackMemberId(m.memberId);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = (m.name || "").trim();
    lastName = name;
    const called = !name
      ? ""
      : name.startsWith("พี่") || name.startsWith("คุณ")
        ? name
        : latin.test(name[0])
          ? `พี่ ${name}`
          : `พี่${name}`;
    parts.push(called ? `<@${id}> ${esc(called)}` : `<@${id}>`);
  }
  if (!parts.length) return null;
  return `${parts.join(" ")}${lastName && latin.test(lastName[lastName.length - 1]) ? " " : ""}ครับ`;
}

const MEANING_REFUSED = "เว็บยังทำงานอยู่ แต่ติดสิทธิ์ หรือโดนไฟร์วอลล์บล็อก";
const MEANING_RATE_LIMITED = "เว็บยังทำงานอยู่ แต่จำกัดจำนวนคำขอ (ยิงถี่เกินไป)";

/** What a refused check means (the yellow rows of the owner's status table), for the "blocked" warning. */
export function blockedMeaning(httpStatus: number | null): string {
  if (httpStatus === 429) return MEANING_RATE_LIMITED;
  if (httpStatus === 401 || httpStatus === 403) return MEANING_REFUSED;
  return "เว็บยังทำงานอยู่ แต่ระบบกันบอตของเว็บบล็อกตัวตรวจ";
}

/**
 * What a failed check means, in plain words, following the status table the owner gave on 2026-11-30.
 * level "warn" = the site itself still answers but refuses the monitor (401, 403, 429): shown yellow, not red.
 * Since 2026-11-30 the checker passes those three statuses with a note (blockedNote in check.ts) and they are
 * reported by the "blocked" event instead, so they no longer reach this function from a live check; the branch
 * stays for incidents opened before that change.
 * text null = nothing useful to add beyond the cause line.
 */
export function downMeaning(cause: CauseCode, httpStatus: number | null): { level: "warn" | "down"; text: string | null } {
  const down = (text: string | null) => ({ level: "down" as const, text });
  const warn = (text: string) => ({ level: "warn" as const, text });
  switch (cause) {
    case "keyword":
      return down("หน้าเว็บเปิดได้ แต่ไม่เจอ keyword ที่ตั้งไว้ (เนื้อหาอาจเปลี่ยน หรือขึ้นหน้า error)");
    case "redirect":
      return down("redirect ผิดปกติ (วนซ้ำ มากเกิน 5 ครั้ง หรือปลายทางใช้ไม่ได้)");
    case "timeout":
      return down("ไม่มีรหัสตอบกลับ: server ไม่ตอบภายในเวลาที่ตั้งไว้ (timeout)");
    case "dns":
      return down("ไม่มีรหัสตอบกลับ: DNS พัง หาโดเมนไม่เจอ");
    case "refused":
      return down("ไม่มีรหัสตอบกลับ: server ปฏิเสธการเชื่อมต่อ");
    case "reset":
      return down("ไม่มีรหัสตอบกลับ: server ตัดการเชื่อมต่อกลางทาง");
    case "tls":
      return down("ไม่มีรหัสตอบกลับ: SSL มีปัญหา หรือหมดอายุ");
    case "blocked_target":
      return down("ที่อยู่ปลายทางเป็นเครือข่ายภายใน ระบบไม่ตรวจให้");
    case "http_4xx":
    case "http_5xx":
      break;
    default:
      return down(null);
  }
  const s = httpStatus ?? 0;
  if (s === 401 || s === 403) return warn(MEANING_REFUSED);
  if (s === 429) return warn(MEANING_RATE_LIMITED);
  if (s === 404 || s === 410) return down("ไม่พบหน้า");
  if (s === 500) return down("ระบบหลังบ้าน error เช่น PHP หรือฐานข้อมูล");
  if (s === 502 || s === 503 || s === 504) return down("server ล่ม รับโหลดไม่ไหว หรือ timeout");
  if (s >= 520 && s <= 526) return down("error ของ Cloudflare (Cloudflare ติดต่อ server ต้นทางไม่ได้)");
  if (s >= 500) return down("server ตอบ error (5xx)");
  if (s >= 400) return down("เว็บปฏิเสธคำขอ (4xx)");
  return down(null);
}

/**
 * The message of the "Test notification" buttons. Without a monitor: one line.
 * With a monitor: the site, then its owners tagged exactly as a real alert tags them, or a line saying that nobody
 * is chosen, so a run over every monitor shows which projects are still without an owner (owner's order, 2026-11-30).
 * position = "project 3 of 25" for such a run.
 */
export function testMessageFor(
  monitor: { name: string; url: string } | null,
  mentions: SlackMention[] = [],
  position: { index: number; total: number } | null = null,
): string {
  const lines = [":white_check_mark: *TEST* Test notification from Mars Website Monitor"];
  if (!monitor) return lines[0];
  lines.push(`Website: ${esc(monitor.name)} (${esc(monitor.url)})`);
  if (position) lines.push(`โปรเจกต์ที่ ${position.index} จาก ${position.total}`);
  lines.push(ownerLine(mentions) ?? "ผู้ดูแล: ยังไม่ได้เลือก");
  return lines.join("\n");
}

/** appUrl = host of the app, for example "mars.example.com" (VERCEL_PROJECT_PRODUCTION_URL), or null for no link. */
export function messageFor(
  event: WmEvent,
  monitor: { id: string; name: string; url: string },
  appUrl: string | null,
  mentions: SlackMention[] = [],
): string {
  const head = `${esc(monitor.name)} (${esc(monitor.url)})`;
  let lines: string[];
  switch (event.type) {
    case "down": {
      const meaning = downMeaning(event.cause, event.httpStatus);
      lines = [
        meaning.level === "warn" ? `:large_yellow_circle: *WARNING* ${head}` : `:red_circle: *DOWN* ${head}`,
        `Cause: ${esc(event.detail)}`,
      ];
      if (meaning.text) lines.push(`อาการ: ${meaning.text}`);
      lines.push(`Since: ${formatBangkok(event.since)}`);
      break;
    }
    case "blocked":
      lines = [
        `:large_yellow_circle: *WARNING* ${head}`,
        `Cause: ${esc(event.detail)}`,
        `อาการ: ${blockedMeaning(event.httpStatus)}`,
        "Mars ยังนับว่าเว็บ Up แต่ตรวจหน้าเว็บจริงไม่ได้ จนกว่าผู้ดูแลเว็บจะอนุญาต User-Agent MarsWebsiteMonitor/1.0",
        `Since: ${formatBangkok(event.since)}`,
      ];
      break;
    case "up":
      lines = [`:large_green_circle: *UP* ${head}`, `Down for ${formatDuration(event.durationSec)}`];
      break;
    case "ssl":
      lines = [
        `:warning: *SSL* ${head}`,
        `Certificate expires in ${event.daysLeft} day${event.daysLeft === 1 ? "" : "s"} (${formatBangkok(event.expiresAt)})`,
      ];
      break;
    case "domain":
      lines = [
        `:warning: *DOMAIN* ${head}`,
        event.daysLeft < 0
          ? `Domain ${esc(event.domain)} expired on ${formatBangkok(event.expiresAt)}`
          : `Domain ${esc(event.domain)} expires in ${event.daysLeft} day${event.daysLeft === 1 ? "" : "s"} (${formatBangkok(event.expiresAt)})`,
      ];
      break;
    case "slow":
      lines = [`:warning: *SLOW* ${head}`, `Response time ${event.responseMs} ms (limit ${event.thresholdMs} ms)`];
      break;
  }
  const call = ownerLine(mentions);
  if (call) lines.push(call);
  if (appUrl) {
    const host = appUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "");
    lines.push(`<https://${host}/website-monitor/${monitor.id}|Open in Mars>`);
  }
  return lines.join("\n");
}
