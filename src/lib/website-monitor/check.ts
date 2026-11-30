/**
 * Website Monitor: the HTTP checker.
 * Uses node:http / node:https (not fetch) so the address that was validated is the address that is connected to
 * (custom `lookup`), and so the TLS certificate can be read from the socket.
 * responseMs = time from the start of the FINAL hop's request until its response headers arrive
 * (time spent on earlier redirect hops is not counted; the timeout deadline covers all hops together).
 */
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import type { TLSSocket } from "node:tls";
import type { CauseCode } from "./types";

export interface CheckTarget {
  url: string;
  timeoutMs: number;
  keyword: string | null;
  keywordMode: "present" | "absent";
}

export interface CheckResult {
  ok: boolean;
  httpStatus: number | null;
  responseMs: number | null;
  cause: CauseCode | null;
  /** Human text of the failure, or null when the check passed. */
  detail: string | null;
  /** A warning on a passing check, for example "Cloudflare bot challenge" or "Monitor blocked: HTTP 403 (Forbidden), server cloudflare". */
  note: string | null;
  ssl: { expiresAt: Date; issuer: string | null } | null;
}

const MAX_REDIRECTS = 5;

/**
 * A bot-protection layer in front of the site answered instead of the site (the site itself is up for real visitors,
 * the monitor is simply not a browser). Returns the note to show, or null when the response is not such a block page.
 *   Cloudflare: 403/503 with "cf-mitigated: challenge".
 *   DataDome:   403 with "x-datadome: protected" and the block marker "x-dd-b" (a 403 from the site itself has no "x-dd-b").
 */
export function botChallenge(status: number, headers: Record<string, string | string[] | undefined>): string | null {
  const h = (name: string) => String(headers[name] ?? "").toLowerCase();
  if ((status === 403 || status === 503) && h("cf-mitigated") === "challenge") return "Cloudflare bot challenge";
  if (status === 403 && h("x-datadome") === "protected" && h("x-dd-b") !== "") return "DataDome bot challenge";
  return null;
}

/**
 * The site answered, but it refuses the monitor instead of serving the page: a bot challenge, or 401, 403 or 429
 * (the owner's status table, 2026-11-30: "the site still works, but access is denied or a firewall blocks it").
 * Such a check passes with this note, so a site that works for visitors is never shown as Down because of its protection
 * (owner's order, 2026-11-30, after goodmoneybygsb.com was shown Down while it worked in a browser).
 * The note names the status and the "server" header, so the source of the refusal can be told from the screen.
 * Known blind spot: a 401 or 403 that every visitor gets too (suspended hosting, missing index page) passes as well.
 * Returns null for every other response.
 */
export function blockedNote(status: number, headers: Record<string, string | string[] | undefined>): string | null {
  const challenge = botChallenge(status, headers);
  if (challenge) return challenge;
  if (status !== 401 && status !== 403 && status !== 429) return null;
  const server = String(headers["server"] ?? "")
    .replace(/[^A-Za-z0-9._/ -]/g, "")
    .trim()
    .slice(0, 40);
  return `Monitor blocked: ${describeHttp(status)}${server ? `, server ${server}` : ""}`;
}
const MAX_BODY_BYTES = 512 * 1024;

// ---------------------------------------------------------------------------
// SSRF guard
// ---------------------------------------------------------------------------

const blockList = new net.BlockList();
for (const [net4, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const) {
  blockList.addSubnet(net4, prefix, "ipv4");
}
for (const [net6, prefix] of [
  // ::/96 covers the unspecified address, loopback (::1) and the old IPv4-compatible form (::a.b.c.d).
  ["::", 96],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
  ["64:ff9b::", 96],
] as const) {
  blockList.addSubnet(net6, prefix, "ipv6");
}

/** Expands an IPv6 text address to 8 numeric groups, or null when it cannot be parsed. */
function expandIPv6(ip: string): number[] | null {
  let s = ip.split("%")[0].toLowerCase();
  // Trailing dotted IPv4 (::ffff:1.2.3.4) becomes two hex groups.
  const dotted = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    if (net.isIPv4(dotted[2]) === false) return null;
    const p = dotted[2].split(".").map(Number);
    s = `${dotted[1]}${((p[0] << 8) | p[1]).toString(16)}:${((p[2] << 8) | p[3]).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  const nums = groups.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return nums.length === 8 && nums.every((n) => !Number.isNaN(n)) ? nums : null;
}

/** True when the address must never be contacted (private, loopback, link-local, metadata, reserved). Unparseable = blocked. */
export function isBlockedAddress(ip: string): boolean {
  const addr = ip.trim().replace(/^\[|\]$/g, "");
  if (net.isIPv4(addr)) return blockList.check(addr, "ipv4");
  if (net.isIPv6(addr)) {
    const g = expandIPv6(addr);
    if (!g) return true;
    // IPv4-mapped (::ffff:a.b.c.d): judge the embedded IPv4 address.
    if (g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff) {
      const v4 = `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
      return blockList.check(v4, "ipv4");
    }
    return blockList.check(addr, "ipv6");
  }
  return true;
}

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;

/** `lookup` for http(s).request: resolves, rejects when ANY answer is blocked, then pins the validated answer. */
function guardedLookup(hostname: string, options: dns.LookupOptions | number | undefined, cb: LookupCb): void {
  const opts: dns.LookupOptions = typeof options === "object" && options ? options : {};
  dns.lookup(hostname, { all: true, family: opts.family }, (err, addresses) => {
    if (err) return cb(err, "", 0);
    if (!addresses.length) {
      const e: NodeJS.ErrnoException = new Error(`no address for ${hostname}`);
      e.code = "ENOTFOUND";
      return cb(e, "", 0);
    }
    if (addresses.some((a) => isBlockedAddress(a.address))) {
      const e: NodeJS.ErrnoException = new Error("address is not allowed");
      e.code = "EBLOCKED";
      return cb(e, "", 0);
    }
    if (opts.all) return cb(null, addresses.map((a) => ({ address: a.address, family: a.family })));
    return cb(null, addresses[0].address, addresses[0].family);
  });
}

// ---------------------------------------------------------------------------
// Error and status text
// ---------------------------------------------------------------------------

/** Pure: maps a network error to a cause code and human text. */
export function classifyError(err: unknown): { cause: CauseCode; detail: string } {
  const e = err as { code?: unknown; message?: unknown } | null;
  const code = typeof e?.code === "string" ? e.code : "";
  const message = typeof e?.message === "string" ? e.message : "";
  if (code === "ETIMEDOUT" || code === "ESOCKETTIMEDOUT" || code === "WM_TIMEOUT") {
    return { cause: "timeout", detail: "Connection timed out" };
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "EAI_NODATA" || code === "EAI_NONAME") {
    return { cause: "dns", detail: "DNS lookup failed (domain not found)" };
  }
  if (code === "ECONNREFUSED") return { cause: "refused", detail: "Connection refused" };
  if (code === "ECONNRESET" || code === "EPIPE" || /socket hang up/i.test(message)) {
    return { cause: "reset", detail: "Connection reset by the server" };
  }
  if (
    code.startsWith("CERT_") ||
    code.startsWith("ERR_TLS_") ||
    code.startsWith("ERR_SSL_") ||
    code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" ||
    code === "DEPTH_ZERO_SELF_SIGNED_CERT" ||
    code === "SELF_SIGNED_CERT_IN_CHAIN" ||
    code === "UNABLE_TO_GET_ISSUER_CERT_LOCALLY" ||
    code === "ERR_OSSL_EVP_UNSUPPORTED"
  ) {
    return { cause: "tls", detail: `TLS/certificate error (${code})` };
  }
  if (code === "EBLOCKED") return { cause: "blocked_target", detail: "Target address is not allowed (private or reserved network)" };
  return { cause: "unknown", detail: message ? `Unexpected error: ${message.slice(0, 200)}` : "Unexpected error" };
}

const HTTP_NAMES: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  408: "Request Timeout",
  410: "Gone",
  418: "I'm a teapot",
  429: "Too Many Requests",
  451: "Unavailable For Legal Reasons",
  500: "Internal Server Error",
  501: "Not Implemented",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
  520: "Cloudflare: Web Server Returned an Unknown Error",
  521: "Cloudflare: Web Server Is Down",
  522: "Cloudflare: Connection Timed Out",
  523: "Cloudflare: Origin Is Unreachable",
  524: "Cloudflare: A Timeout Occurred",
  525: "Cloudflare: SSL Handshake Failed",
  526: "Cloudflare: Invalid SSL Certificate",
};

/** Pure: "HTTP 522 (Cloudflare: Connection Timed Out)". */
export function describeHttp(status: number): string {
  const name = HTTP_NAMES[status];
  return name ? `HTTP ${status} (${name})` : `HTTP ${status}`;
}

// ---------------------------------------------------------------------------
// The checker
// ---------------------------------------------------------------------------

interface Hop {
  status: number;
  headers: http.IncomingHttpHeaders;
  responseMs: number;
  ssl: { expiresAt: Date; issuer: string | null } | null;
  body: string | null;
}

class CheckFail extends Error {
  cause_: CauseCode;
  constructor(cause: CauseCode, message: string) {
    super(message);
    this.cause_ = cause;
  }
}

function fail(cause: CauseCode, detail: string, httpStatus: number | null = null, responseMs: number | null = null): CheckResult {
  return { ok: false, httpStatus, responseMs, cause, detail, note: null, ssl: null };
}

function readCert(res: http.IncomingMessage): { expiresAt: Date; issuer: string | null } | null {
  const socket = res.socket as TLSSocket | undefined;
  if (!socket || typeof socket.getPeerCertificate !== "function") return null;
  try {
    const cert = socket.getPeerCertificate();
    if (!cert || !cert.valid_to) return null;
    const expiresAt = new Date(cert.valid_to);
    if (Number.isNaN(expiresAt.getTime())) return null;
    const issuer = cert.issuer?.O || cert.issuer?.CN || null;
    return { expiresAt, issuer: Array.isArray(issuer) ? issuer[0] : issuer };
  } catch {
    return null;
  }
}

function doHop(url: URL, wantBody: boolean, state: { deadlineHit: boolean; destroy: (() => void) | null }): Promise<Hop> {
  return new Promise<Hop>((resolve, reject) => {
    const isHttps = url.protocol === "https:";
    const started = Date.now();
    const req = (isHttps ? https : http).request(
      url,
      {
        method: "GET",
        agent: false,
        lookup: guardedLookup as unknown as net.LookupFunction,
        rejectUnauthorized: true,
        headers: { "User-Agent": "MarsWebsiteMonitor/1.0", Accept: "*/*" },
      },
      (res) => {
        const responseMs = Date.now() - started;
        const ssl = isHttps ? readCert(res) : null;
        const base = { status: res.statusCode || 0, headers: res.headers, responseMs, ssl };
        if (!wantBody) {
          res.destroy();
          resolve({ ...base, body: null });
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          res.destroy();
          resolve({ ...base, body: Buffer.concat(chunks).toString("utf8") });
        };
        res.on("data", (c: Buffer) => {
          chunks.push(c);
          size += c.length;
          if (size >= MAX_BODY_BYTES) finish();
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
    state.destroy = () => req.destroy();
    req.on("error", (err) => reject(err));
    req.end();
  });
}

/** Runs one check. Never throws. */
export async function runCheck(target: CheckTarget): Promise<CheckResult> {
  let current: URL;
  try {
    current = new URL(target.url);
  } catch {
    return fail("unknown", "Invalid URL");
  }
  const state = { deadlineHit: false, destroy: null as (() => void) | null };
  const timer = setTimeout(() => {
    state.deadlineHit = true;
    state.destroy?.();
  }, Math.max(1000, target.timeoutMs));
  const wantKeyword = !!target.keyword;

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (current.protocol !== "http:" && current.protocol !== "https:") {
        return fail(hop === 0 ? "unknown" : "redirect", "Only http and https addresses are allowed");
      }
      const host = current.hostname.replace(/^\[|\]$/g, "");
      if (net.isIP(host) && isBlockedAddress(host)) {
        return fail("blocked_target", "Target address is not allowed (private or reserved network)");
      }
      if (host.toLowerCase() === "localhost" || host.toLowerCase().endsWith(".localhost")) {
        return fail("blocked_target", "Target address is not allowed (private or reserved network)");
      }

      let res: Hop;
      try {
        res = await doHop(current, wantKeyword, state);
      } catch (err) {
        if (state.deadlineHit) return fail("timeout", `No response within ${Math.round(target.timeoutMs / 1000)} s`);
        const c = classifyError(err);
        return fail(c.cause, c.detail);
      }
      if (state.deadlineHit) return fail("timeout", `No response within ${Math.round(target.timeoutMs / 1000)} s`);

      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const loc = res.headers.location;
        if (hop === MAX_REDIRECTS) return fail("redirect", "Too many redirects (more than 5)", res.status, res.responseMs);
        if (!loc) return fail("redirect", "Redirect without a Location header", res.status, res.responseMs);
        try {
          current = new URL(loc, current);
        } catch {
          return fail("redirect", "Redirect to an invalid address", res.status, res.responseMs);
        }
        continue;
      }

      const status = res.status;
      // A refusal aimed at the monitor passes with a note. Its body is a block page, not the site's page, so the keyword is not checked.
      const note = blockedNote(status, res.headers);
      if (status >= 400 && note === null) {
        return {
          ok: false,
          httpStatus: status,
          responseMs: res.responseMs,
          cause: status >= 500 ? "http_5xx" : "http_4xx",
          detail: describeHttp(status),
          note: null,
          ssl: res.ssl,
        };
      }
      if (wantKeyword && note === null && res.body !== null) {
        const found = res.body.toLowerCase().includes((target.keyword as string).toLowerCase());
        const bad = target.keywordMode === "absent" ? found : !found;
        if (bad) {
          return {
            ok: false,
            httpStatus: status,
            responseMs: res.responseMs,
            cause: "keyword",
            detail:
              target.keywordMode === "absent"
                ? `Keyword "${target.keyword}" was found on the page but should not be there`
                : `Keyword "${target.keyword}" was not found on the page`,
            note: null,
            ssl: res.ssl,
          };
        }
      }
      return { ok: true, httpStatus: status, responseMs: res.responseMs, cause: null, detail: null, note, ssl: res.ssl };
    }
    return fail("redirect", "Too many redirects (more than 5)");
  } catch (err) {
    const c = classifyError(err);
    return fail(c.cause, c.detail);
  } finally {
    clearTimeout(timer);
  }
}
