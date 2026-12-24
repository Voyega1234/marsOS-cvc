// Which addresses a short link (/s/{code}) may redirect to. The link is public and carries
// our domain, so it must not lead into an internal network or into another short link.
import { isIP } from "net";
import { validateDestination } from "@/lib/line-tracking/services/customWebhookSender";

export type ShortLinkTargetProblem = "invalid" | "internal" | "nested";
export type ShortLinkTargetCheck =
  | { ok: true; url: string }
  | { ok: false; reason: ShortLinkTargetProblem; error: string };

const INVALID = "ลิงก์ปลายทางต้องเป็น URL เต็มที่ขึ้นต้นด้วย http:// หรือ https://";
const INTERNAL = "ลิงก์ปลายทางเป็นที่อยู่ภายในเครือข่ายหรือเป็นหมายเลข IP ใช้ไม่ได้";
const NESTED = "ลิงก์ปลายทางเป็นลิงก์สั้นของระบบอยู่แล้ว กรุณาใช้ลิงก์ปลายทางจริง";

/** Text for each reason, for a page that only gets the code in its address. */
export const SHORT_LINK_TARGET_ERRORS: Record<ShortLinkTargetProblem, string> = {
  invalid: INVALID,
  internal: INTERNAL,
  nested: NESTED,
};

const refuse = (reason: ShortLinkTargetProblem): ShortLinkTargetCheck => ({
  ok: false,
  reason,
  error: SHORT_LINK_TARGET_ERRORS[reason],
});

function parse(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** Lower-case host without IPv6 brackets or a trailing dot ("localhost." is localhost). */
function hostOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
}

export function validateShortLinkTarget(raw: string, ownBaseUrl: string): ShortLinkTargetCheck {
  const url = parse(raw.trim());
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) {
    return refuse("invalid");
  }
  const host = hostOf(url);
  const own = parse(ownBaseUrl);

  if (own && host === hostOf(own) && url.pathname.replace(/\/{2,}/g, "/").startsWith("/s/")) {
    return refuse("nested");
  }
  // Our own /go, /t and /line/start addresses, including localhost during development.
  if (own && url.origin === own.origin) return { ok: true, url: url.href };

  // The shared host check insists on https; only the host matters here.
  const probe = new URL(url.href);
  probe.protocol = "https:";
  probe.hostname = host;
  if (isIP(host) !== 0 || host.endsWith(".localhost") || !validateDestination(probe.href).ok) {
    return refuse("internal");
  }
  return { ok: true, url: url.href };
}
