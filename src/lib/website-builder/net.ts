/**
 * Network rules for talking to a customer's WordPress site.
 *
 * Credentials go out in the Authorization header, so the address must be a public https host
 * (checkCredentialUrl: https, no userinfo, SSRF guard with DNS). The single exception is the
 * local test WordPress sites: only outside production, only with WB_ALLOW_LOCAL_WP=1, and only
 * for the host 127.0.0.1 or localhost.
 */
import { checkCredentialUrl, safeFetch } from "@/lib/upload-article/safe-fetch";
import { WbError } from "./util";

export const WP_TIMEOUT_MS = 20_000;
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 60_000;

function clampTimeout(ms: number | undefined): number {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return WP_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(ms)));
}

/**
 * Reads the body as UTF-8 text and throws WbError(502) as soon as it passes `maxBytes`
 * (the stream is cancelled, so an endless body never fills memory).
 */
export async function readCapped(res: Response, maxBytes: number): Promise<string> {
  const tooBig = () => new WbError(`คำตอบจากเว็บใหญ่เกินกำหนด (เกิน ${maxBytes} ไบต์)`, 502);
  if (!res.body) {
    const text = await res.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) throw tooBig();
    return text;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw tooBig();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))).toString("utf8");
}

export function isLocalDevWpAllowed(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.WB_ALLOW_LOCAL_WP === "1";
}

function isLocalDevHost(u: URL): boolean {
  return u.hostname === "127.0.0.1" || u.hostname === "localhost";
}

/** Throws WbError(400, Thai message) unless the site address may receive WordPress credentials. */
export async function assertWpUrlAllowed(url: string): Promise<void> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new WbError("URL เว็บไม่ถูกต้อง", 400);
  }
  if (u.username || u.password) throw new WbError("URL เว็บห้ามมีชื่อผู้ใช้/รหัสผ่านฝังมา", 400);
  if (isLocalDevWpAllowed() && isLocalDevHost(u) && (u.protocol === "http:" || u.protocol === "https:")) return;
  const problem = await checkCredentialUrl(url);
  if (problem) throw new WbError(problem, 400);
}

export interface WpAuth {
  siteUrl: string;
  username: string;
  appPassword: string;
}

export function basicAuthHeader(username: string, appPassword: string): string {
  return `Basic ${Buffer.from(`${username}:${appPassword.replace(/\s+/g, "")}`).toString("base64")}`;
}

/**
 * Calls `${siteUrl}/wp-json${path}` with Basic auth and a time limit (`init.timeoutMs`, default 20 s, clamped 1-60 s).
 * Normal hosts go through safeFetch (https only, same host only; writes never follow a redirect).
 * The local-dev exception uses plain fetch and never follows a redirect.
 * Errors never contain the password.
 */
export async function wbWpFetch(conn: WpAuth, path: string, rawInit: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  const { timeoutMs, ...init } = rawInit;
  const limitMs = clampTimeout(timeoutMs);
  if (!path.startsWith("/") || path.includes("..") || path.includes("://")) {
    throw new WbError("เส้นทาง WordPress ไม่ถูกต้อง", 400);
  }
  const base = conn.siteUrl.replace(/\/+$/, "");
  const url = `${base}/wp-json${path}`;
  const headers = new Headers(init.headers);
  headers.set("Authorization", basicAuthHeader(conn.username, conn.appPassword));
  if (!headers.has("Accept")) headers.set("Accept", "application/json");
  const method = (init.method || "GET").toUpperCase();
  const reqInit: RequestInit = { ...init, headers, method, signal: AbortSignal.timeout(limitMs) };
  try {
    const u = new URL(url);
    if (isLocalDevWpAllowed() && isLocalDevHost(u)) {
      return await fetch(url, { cache: "no-store", ...reqInit, redirect: "manual" });
    }
    return await safeFetch(url, reqInit, { requireHttps: true, sameHostOnly: true, noRedirect: method !== "GET" });
  } catch (e) {
    let msg = e instanceof Error ? e.message : "fetch failed";
    const pw = conn.appPassword.replace(/\s+/g, "");
    if (pw) msg = msg.split(pw).join("***");
    if (/timeout|abort/i.test(msg)) throw new WbError(`เว็บตอบช้าเกินไป (เกิน ${Math.round(limitMs / 1000)} วินาที)`, 504);
    throw new WbError(`เชื่อมต่อเว็บไม่ได้ (${msg.slice(0, 120)})`, 502);
  }
}

/**
 * GET of a public page on the connection's own site, WITHOUT credentials (visual QA reads the pushed page).
 * The URL must have the same origin as `siteUrl`. Normal hosts go through safeFetch (https only, redirects only
 * inside the same host); the local-dev exception uses plain fetch and never follows a redirect.
 */
export async function wbSitePageFetch(siteUrl: string, pageUrl: string, timeoutMs?: number): Promise<Response> {
  const limitMs = clampTimeout(timeoutMs);
  let base: URL;
  let u: URL;
  try {
    base = new URL(siteUrl);
    u = new URL(pageUrl);
  } catch {
    throw new WbError("URL หน้าเว็บไม่ถูกต้อง", 400);
  }
  if (u.origin !== base.origin || u.username || u.password) throw new WbError("URL หน้าเว็บไม่ได้อยู่ในเว็บที่เชื่อมต่อ", 400);
  const init: RequestInit = { method: "GET", headers: { Accept: "text/html" }, signal: AbortSignal.timeout(limitMs) };
  try {
    if (isLocalDevWpAllowed() && isLocalDevHost(u)) return await fetch(u.toString(), { cache: "no-store", ...init, redirect: "manual" });
    return await safeFetch(u.toString(), init, { requireHttps: true, sameHostOnly: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "fetch failed";
    if (/timeout|abort/i.test(msg)) throw new WbError(`เว็บตอบช้าเกินไป (เกิน ${Math.round(limitMs / 1000)} วินาที)`, 504);
    throw new WbError(`เปิดหน้าเว็บไม่ได้ (${msg.slice(0, 120)})`, 502);
  }
}
