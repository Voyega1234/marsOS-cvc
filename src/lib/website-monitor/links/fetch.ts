/**
 * Website Monitor layer 2: the crawler's HTTP fetcher.
 * Own small fetcher on node:http / node:https (check.ts keeps its guardedLookup private): every request, including each
 * redirect hop, refuses private and reserved addresses. The address that was validated is the address connected to.
 * Never throws.
 */
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { botChallenge, isBlockedAddress } from "../check";
import { SEC_CSP, SEC_HSTS, SEC_X_CONTENT_TYPE_OPTIONS, SEC_X_FRAME_OPTIONS } from "./crawler-types";

export const FETCH_TIMEOUT_MS = 12_000;
export const MAX_BODY_BYTES = 2 * 1024 * 1024;
export const MAX_REDIRECTS = 5;
export const USER_AGENT = "MarsWebsiteMonitor/1.0";

export interface LinkFetchResult {
  /** HTTP status of the last answer, or null when there was none. */
  status: number | null;
  finalUrl: string;
  /** Body text when the caller asked for it and the content type fit; otherwise null. */
  html: string | null;
  /** timeout, dns, refused, reset, tls, blocked_address, too_many_redirects, bad_redirect, challenge or network. */
  error: string | null;
  redirected: boolean;
  /** Milliseconds from sending the request of the final hop to its response headers; null when there was no answer. */
  ttfbMs: number | null;
  /** Content-Type of the final answer, lower case, without parameters. */
  contentType: string | null;
  /** X-Robots-Tag header of the final answer. */
  xRobotsTag: string | null;
  /** Redirects followed. */
  hops: number;
  /** SEC_* bits of crawler-types.ts: the security headers of the final answer. Optional: only a real fetch fills it. */
  secHeaders?: number;
}

function headerText(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value.join(", ") : value ?? "").trim();
}

/** SEC_* bits for the headers of a response: HSTS, CSP (not the report-only one), a frame guard, and nosniff. */
export function secHeaderBits(headers: http.IncomingHttpHeaders): number {
  let bits = 0;
  if (headerText(headers["strict-transport-security"])) bits |= SEC_HSTS;
  const csp = headerText(headers["content-security-policy"]);
  if (csp) bits |= SEC_CSP;
  if (headerText(headers["x-frame-options"]) || /(^|;)\s*frame-ancestors\s/i.test(csp)) bits |= SEC_X_FRAME_OPTIONS;
  if (headerText(headers["x-content-type-options"])) bits |= SEC_X_CONTENT_TYPE_OPTIONS;
  return bits;
}

export interface LinkFetchOptions {
  /** Read the body (up to 2 MB) when the content type fits `accept`. */
  wantBody: boolean;
  /** "html" (default): HTML only. "text": HTML, XML and plain text, for robots.txt and sitemaps. */
  accept?: "html" | "text";
  /** Decides which addresses must never be contacted. Only tests pass anything but the default. */
  isBlocked?: (ip: string) => boolean;
  timeoutMs?: number;
}

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;

function makeLookup(isBlocked: (ip: string) => boolean) {
  return (hostname: string, options: dns.LookupOptions | number | undefined, cb: LookupCb): void => {
    const opts: dns.LookupOptions = typeof options === "object" && options ? options : {};
    dns.lookup(hostname, { all: true, family: opts.family }, (err, addresses) => {
      if (err) return cb(err, "", 0);
      if (!addresses.length) {
        const e: NodeJS.ErrnoException = new Error(`no address for ${hostname}`);
        e.code = "ENOTFOUND";
        return cb(e, "", 0);
      }
      if (addresses.some((a) => isBlocked(a.address))) {
        const e: NodeJS.ErrnoException = new Error("address is not allowed");
        e.code = "EBLOCKED";
        return cb(e, "", 0);
      }
      if (opts.all) return cb(null, addresses.map((a) => ({ address: a.address, family: a.family })));
      return cb(null, addresses[0].address, addresses[0].family);
    });
  };
}

/** Maps a thrown network error to the short code stored in WmLinkUrl.error. */
export function errorCode(err: unknown, aborted: boolean): string {
  if (aborted) return "timeout";
  const e = err as { code?: unknown; message?: unknown } | null;
  const code = typeof e?.code === "string" ? e.code : "";
  const message = typeof e?.message === "string" ? e.message : "";
  if (code === "EBLOCKED") return "blocked_address";
  if (code === "ETIMEDOUT" || code === "ESOCKETTIMEDOUT" || code === "ABORT_ERR") return "timeout";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "EAI_NODATA" || code === "EAI_NONAME") return "dns";
  if (code === "ECONNREFUSED") return "refused";
  if (code === "ECONNRESET" || code === "EPIPE" || /socket hang up/i.test(message)) return "reset";
  if (code.startsWith("CERT_") || code.startsWith("ERR_TLS") || code.startsWith("ERR_SSL") || /certificate|self.signed|ssl|tls/i.test(message)) return "tls";
  return "network";
}

interface Hop {
  ttfbMs: number;
  status: number;
  headers: http.IncomingHttpHeaders;
  html: string | null;
}

function bodyWanted(contentType: string, accept: "html" | "text"): boolean {
  const t = contentType.toLowerCase();
  if (t.includes("html")) return true;
  if (accept === "text") return t.startsWith("text/") || t.includes("xml");
  return false;
}

function doHop(url: URL, opts: Required<Pick<LinkFetchOptions, "wantBody">> & { accept: "html" | "text" }, lookup: ReturnType<typeof makeLookup>, signal: AbortSignal): Promise<Hop> {
  return new Promise<Hop>((resolve, reject) => {
    const sentAt = Date.now();
    const lib = url.protocol === "https:" ? https : http;
    const req = lib.request(
      url,
      {
        method: "GET",
        agent: false,
        lookup: lookup as unknown as net.LookupFunction,
        signal,
        headers: { "User-Agent": USER_AGENT, Accept: "text/html,*/*", "Accept-Encoding": "identity" },
      },
      (res) => {
        const ttfbMs = Date.now() - sentAt;
        const status = res.statusCode ?? 0;
        const type = String(res.headers["content-type"] ?? "");
        const isRedirect = [301, 302, 303, 307, 308].includes(status) && !!res.headers.location;
        if (!opts.wantBody || isRedirect || !bodyWanted(type, opts.accept)) {
          res.destroy();
          resolve({ ttfbMs, status, headers: res.headers, html: null });
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve({ ttfbMs, status, headers: res.headers, html: Buffer.concat(chunks).toString("utf8") });
        };
        res.on("data", (c: Buffer) => {
          if (done) return;
          size += c.length;
          chunks.push(c);
          if (size >= MAX_BODY_BYTES) {
            finish();
            res.destroy();
          }
        });
        res.on("end", finish);
        res.on("close", finish);
        res.on("error", (err) => {
          if (done) return;
          done = true;
          reject(err);
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/** One GET with up to 5 hand-followed redirects, every hop validated. Never throws. */
export async function fetchUrl(startUrl: string, options: LinkFetchOptions): Promise<LinkFetchResult> {
  const isBlocked = options.isBlocked ?? isBlockedAddress;
  const lookup = makeLookup(isBlocked);
  const accept = options.accept ?? "html";
  const ac = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ac.abort();
  }, options.timeoutMs ?? FETCH_TIMEOUT_MS);

  let current: URL;
  try {
    current = new URL(startUrl);
  } catch {
    clearTimeout(timer);
    return { status: null, finalUrl: startUrl, html: null, error: "bad_redirect", redirected: false, ttfbMs: null, contentType: null, xRobotsTag: null, hops: 0 };
  }
  let redirected = false;
  try {
    for (let hopNo = 0; hopNo <= MAX_REDIRECTS; hopNo++) {
      const fail = (error: string): LinkFetchResult => ({ status: null, finalUrl: current.toString(), html: null, error, redirected, ttfbMs: null, contentType: null, xRobotsTag: null, hops: hopNo });
      if (current.protocol !== "http:" && current.protocol !== "https:") return fail("bad_redirect");
      const host = current.hostname.replace(/^\[|\]$/g, "");
      // Node skips `lookup` for an IP literal, so the literal is judged here.
      if (net.isIP(host) && isBlocked(host)) return fail("blocked_address");
      let hop: Hop;
      try {
        hop = await doHop(current, { wantBody: options.wantBody, accept }, lookup, ac.signal);
      } catch (err) {
        return fail(errorCode(err, timedOut));
      }
      if (timedOut) return fail("timeout");
      const location = hop.headers.location;
      if ([301, 302, 303, 307, 308].includes(hop.status) && location) {
        if (hopNo === MAX_REDIRECTS) return { ...fail("too_many_redirects"), status: hop.status };
        try {
          current = new URL(location, current);
        } catch {
          return { ...fail("bad_redirect"), status: hop.status };
        }
        redirected = true;
        continue;
      }
      const challenge = botChallenge(hop.status, hop.headers as Record<string, string | string[] | undefined>);
      const type = String(hop.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
      const robots = hop.headers["x-robots-tag"];
      return {
        status: hop.status,
        finalUrl: current.toString(),
        html: hop.html,
        error: challenge ? "challenge" : null,
        redirected,
        ttfbMs: hop.ttfbMs,
        contentType: type || null,
        xRobotsTag: (Array.isArray(robots) ? robots.join(", ") : robots) || null,
        hops: hopNo,
        secHeaders: secHeaderBits(hop.headers),
      };
    }
    return { status: null, finalUrl: current.toString(), html: null, error: "too_many_redirects", redirected, ttfbMs: null, contentType: null, xRobotsTag: null, hops: MAX_REDIRECTS };
  } finally {
    clearTimeout(timer);
  }
}
