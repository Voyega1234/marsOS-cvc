/** Website Monitor: Slack incoming-webhook messages. Nothing here throws and nothing logs the webhook URL. */
import type { WmEvent } from "./engine";
import { formatDuration } from "./format";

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

/** appUrl = host of the app, for example "mars.example.com" (VERCEL_PROJECT_PRODUCTION_URL), or null for no link. */
export function messageFor(
  event: WmEvent,
  monitor: { id: string; name: string; url: string },
  appUrl: string | null,
): string {
  const head = `${esc(monitor.name)} (${esc(monitor.url)})`;
  let lines: string[];
  switch (event.type) {
    case "down":
      lines = [`:red_circle: *DOWN* ${head}`, `Cause: ${esc(event.detail)}`, `Since: ${formatBangkok(event.since)}`];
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
  if (appUrl) {
    const host = appUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "");
    lines.push(`<https://${host}/website-monitor/${monitor.id}|Open in Mars>`);
  }
  return lines.join("\n");
}
