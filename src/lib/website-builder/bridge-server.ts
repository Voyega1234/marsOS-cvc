/**
 * Server-only access to the MarsOS Website Bridge of one stored WordPress connection.
 *
 * The connection is loaded by organization, the Application Password is decrypted here and goes only into
 * the Authorization header built by wbWpFetch (net.ts: SSRF rules, https only, no redirect on writes).
 * Nothing in this file logs, returns or throws the password, the username, the Authorization value or an
 * idempotency key. The guards and the fetch adapter are pure so tests can inject fakes; the DB load is one
 * small function. No import from @/lib/auth.
 */
import { prisma } from "@/lib/prisma";
import { decrypt } from "@/lib/crypto";
import { BridgeError, createBridgeClient, type BridgeClient } from "./bridge/client";
import type { BridgeRequestInit, FetchLike } from "./bridge/client-types";
import { assertWpUrlAllowed, readCapped, wbSitePageFetch, wbWpFetch, type WpAuth } from "./net";
import { WbError } from "./util";

const BRIDGE_ROUTE = "/wp-json/marsos-bridge/v1/";
const CORE_USERS_ME = "/wp-json/wp/v2/users/me";
const MEDIA_ROUTE = "/wp-json/wp/v2/media";
/** `<folder>/<main file without .php>` of the bridge, as WordPress core REST names a plugin. */
const BRIDGE_PLUGIN_SLUG = "marsos-website-bridge/marsos-website-bridge";
const CORE_BODY_CAP_BYTES = 256 * 1024;

export interface BridgeConnInfo {
  id: string;
  siteUrl: string;
  status: string;
}

/** The columns this module needs from `wbWpConnection`. */
export interface ConnectionRow {
  id: string;
  siteUrl: string;
  username: string;
  status: string;
  appPasswordEnc: string;
}

/** Same signature as `wbWpFetch`; tests inject a fake. */
export type WpFetchFn = (conn: WpAuth, path: string, init?: RequestInit & { timeoutMs?: number }) => Promise<Response>;

/* ---------------------------------------------------------------- DB */

async function loadConnectionRow(orgId: string, connectionId: string): Promise<ConnectionRow | null> {
  const r = await prisma.wbWpConnection.findFirst({
    where: { id: connectionId, organizationId: orgId },
    select: { id: true, siteUrl: true, username: true, status: true, appPasswordEnc: true },
  });
  return r ?? null;
}

/* ---------------------------------------------------------------- pure guards */

/** 404 / 409 checks and decryption. Pure: the row and the decrypt function are injected. */
export function resolveConnectionAuth(row: ConnectionRow | null, decryptFn: (enc: string) => string): WpAuth {
  if (!row) throw new WbError("ไม่พบการเชื่อมต่อ", 404);
  if (row.status === "REVOKED" || !row.appPasswordEnc) throw new WbError("การเชื่อมต่อนี้ถูกยกเลิกแล้ว", 409);
  let appPassword: string;
  try {
    appPassword = decryptFn(row.appPasswordEnc);
  } catch {
    throw new WbError("อ่านรหัสที่บันทึกไว้ไม่ได้ กรุณาเปลี่ยนรหัสใหม่", 409);
  }
  if (!appPassword) throw new WbError("การเชื่อมต่อนี้ยังไม่มีรหัส", 409);
  return { siteUrl: row.siteUrl, username: row.username, appPassword };
}

const trimSlash = (u: string) => u.replace(/\/+$/, "");

function hasTraversal(path: string): boolean {
  return path.includes("..") || path.includes("://") || path.includes("\\") || /%2e|%2f|%5c/i.test(path);
}

/**
 * Turns an absolute bridge URL into the path under /wp-json for wbWpFetch.
 * Throws WbError(400) unless the URL starts with `<siteUrl>/wp-json/marsos-bridge/v1/`.
 */
export function bridgePathFromUrl(siteUrl: string, url: string): string {
  const base = trimSlash(siteUrl);
  const prefix = `${base}${BRIDGE_ROUTE}`;
  if (typeof url !== "string" || !url.startsWith(prefix) || hasTraversal(url.slice(base.length))) {
    throw new WbError("ปฏิเสธคำขอที่ไม่ได้ไปที่ MarsOS Bridge ของเว็บนี้", 400);
  }
  return url.slice(`${base}/wp-json`.length);
}

/**
 * The two core REST calls an asset upload needs: `POST <site>/wp-json/wp/v2/media` (the file) and
 * `POST <site>/wp-json/wp/v2/media/<id>` (alt text). Returns the path under /wp-json, or null for anything else
 * (other methods, other paths, query strings, other hosts).
 */
export function mediaPathFromUrl(siteUrl: string, url: string, method: string | undefined): string | null {
  if (typeof url !== "string" || (method || "GET").toUpperCase() !== "POST") return null;
  const prefix = `${trimSlash(siteUrl)}${MEDIA_ROUTE}`;
  if (!url.startsWith(prefix)) return null;
  const rest = url.slice(prefix.length);
  if (!/^(\/[0-9]{1,12})?$/.test(rest)) return null;
  return `/wp/v2/media${rest}`;
}

/**
 * The fetch the bridge client uses: only URLs under the connection's own bridge route, plus the two media
 * upload calls above, are let through, and every one goes through `wbWpFetch` (which adds the Authorization
 * header itself).
 */
export function makeBridgeFetch(siteUrl: string, auth: { username: string; appPassword: string }, fetchImpl: WpFetchFn = wbWpFetch): FetchLike {
  return async (url: string, init?: BridgeRequestInit): Promise<Response> => {
    const path = mediaPathFromUrl(siteUrl, url, init?.method) ?? bridgePathFromUrl(siteUrl, url);
    const headers = new Headers(init?.headers);
    headers.delete("Authorization");
    return fetchImpl(
      { siteUrl, username: auth.username, appPassword: auth.appPassword },
      path,
      { method: init?.method, headers, body: init?.body, cache: init?.cache, timeoutMs: init?.timeoutMs },
    );
  };
}

/** `/wp-json/wp/v2/users/me` itself, its sub-paths (application passwords) and a query string; nothing else. */
export function assertCorePath(path: string): string {
  const ok =
    typeof path === "string" &&
    path.startsWith(CORE_USERS_ME) &&
    /^(\/[A-Za-z0-9_\-./]*)?(\?[A-Za-z0-9_\-=&%.,]*)?$/.test(path.slice(CORE_USERS_ME.length)) &&
    !hasTraversal(path);
  if (!ok) throw new WbError("เส้นทาง WordPress ไม่ได้รับอนุญาต", 400);
  return path.slice("/wp-json".length);
}

export interface CoreFetchInit {
  method?: "GET" | "DELETE";
  timeoutMs?: number;
}

/** Pure core of `wpCoreFetch`: guard, call, capped read, JSON parse. */
export async function coreFetchWith(
  auth: WpAuth,
  path: string,
  init: CoreFetchInit | undefined,
  fetchImpl: WpFetchFn = wbWpFetch,
): Promise<{ status: number; body: unknown }> {
  const method = init?.method ?? "GET";
  if (method !== "GET" && method !== "DELETE") throw new WbError("เมธอดไม่ได้รับอนุญาต", 400);
  const rel = assertCorePath(path);
  const res = await fetchImpl(auth, rel, { method, timeoutMs: init?.timeoutMs });
  const text = await readCapped(res, CORE_BODY_CAP_BYTES);
  let body: unknown = null;
  try {
    body = text.length > 0 ? (JSON.parse(text) as unknown) : null;
  } catch {
    body = null;
  }
  return { status: res.status, body };
}

/* ---------------------------------------------------------------- public API */

async function authFor(orgId: string, connectionId: string): Promise<{ auth: WpAuth; info: BridgeConnInfo }> {
  const row = await loadConnectionRow(orgId, connectionId);
  const auth = resolveConnectionAuth(row, decrypt);
  await assertWpUrlAllowed(auth.siteUrl);
  return { auth, info: { id: row!.id, siteUrl: row!.siteUrl, status: row!.status } };
}

/** Runs `fn` with a bridge client for the connection. Re-checks the site address on every call. */
export async function withBridgeClient<T>(
  orgId: string,
  connectionId: string,
  fn: (client: BridgeClient, conn: BridgeConnInfo) => Promise<T>,
  opts?: { maxRateLimitRetries?: number; maxRetries?: number; timeoutMs?: number },
): Promise<T> {
  const { auth, info } = await authFor(orgId, connectionId);
  const client = createBridgeClient({
    baseUrl: auth.siteUrl,
    username: auth.username,
    appPassword: auth.appPassword,
    fetchImpl: makeBridgeFetch(auth.siteUrl, auth),
    ...(opts?.maxRateLimitRetries !== undefined ? { maxRateLimitRetries: opts.maxRateLimitRetries } : {}),
    ...(opts?.maxRetries !== undefined ? { maxRetries: opts.maxRetries } : {}),
    ...(opts?.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
  });
  return fn(client, info);
}

/** WordPress core REST, restricted to `/wp-json/wp/v2/users/me...` (handover: introspect / revoke the Application Password). */
export async function wpCoreFetch(
  orgId: string,
  connectionId: string,
  path: string,
  init?: CoreFetchInit,
): Promise<{ status: number; body: unknown }> {
  assertCorePath(path); // refuse before touching the DB
  const { auth } = await authFor(orgId, connectionId);
  return coreFetchWith(auth, path, init);
}

/**
 * Handover: deletes the (already deactivated) bridge plugin files through WordPress core REST. The path is fixed
 * here, a caller cannot name another plugin. Core answers 400 while the plugin is still active.
 */
export async function wpDeleteBridgePlugin(orgId: string, connectionId: string): Promise<{ status: number }> {
  const { auth } = await authFor(orgId, connectionId);
  const res = await wbWpFetch(auth, `/wp/v2/plugins/${BRIDGE_PLUGIN_SLUG}`, { method: "DELETE" });
  await readCapped(res, CORE_BODY_CAP_BYTES).catch(() => "");
  return { status: res.status };
}

/**
 * Visual QA: GET of one pushed page of the connection's own site, without credentials. Refuses a URL on another
 * origin; the body is capped at 3 MB.
 */
export async function wpPublicPageFetch(orgId: string, connectionId: string, pageUrl: string): Promise<{ status: number; html: string }> {
  const row = await loadConnectionRow(orgId, connectionId);
  if (!row) throw new WbError("ไม่พบการเชื่อมต่อ", 404);
  await assertWpUrlAllowed(row.siteUrl);
  const res = await wbSitePageFetch(row.siteUrl, pageUrl);
  return { status: res.status, html: await readCapped(res, 3 * 1024 * 1024) };
}

/* ---------------------------------------------------------------- error summary */

export interface ScrubbedBridgeError {
  code: string;
  message: string;
  status: number | null;
  retryAfterMs: number | null;
  network: boolean;
}

function messageFor(code: string, status: number | null, network: boolean): string {
  if (code === "E_RATE_LIMIT" || status === 429) return "เว็บจำกัดจำนวนคำขอชั่วคราว ระบบจะลองใหม่อีกครั้ง";
  if (code === "E_BLOCKED") return "คำขอถูกปฏิเสธเพราะที่อยู่เว็บไม่ผ่านกฎความปลอดภัย";
  if (code === "E_RESPONSE_TOO_LARGE") return "เว็บตอบกลับด้วยข้อมูลใหญ่เกินกำหนด";
  if (network || code === "E_NETWORK") return "เชื่อมต่อเว็บไม่ได้หรือเว็บตอบช้าเกินไป";
  if (code === "E_DRIFT" || code === "E_ROLLBACK_DRIFT") return "มีการแก้ไขหน้าในเว็บหลังการ push ครั้งก่อน ต้องยืนยันก่อนเขียนทับ";
  if (code === "E_JOB_ACTIVE") return "มีงาน import หรือ rollback อื่นกำลังทำงานอยู่ในเว็บนี้";
  if (code === "E_PREVIEW_PUBLIC") return "โหมดพรีวิวต้องใช้เว็บที่ปิดไม่ให้ search engine จัดทำดัชนี";
  if (code === "E_CAP_ELEMENTOR") return "เว็บยังไม่มี Elementor หรือเวอร์ชันต่ำเกินไป";
  if (code === "E_PACKAGE_LIMITS" || code === "E_PACKAGE_INCOMPLETE" || code.startsWith("E_PART")) return "แพ็กเกจที่ส่งไม่ผ่านการตรวจของ Bridge";
  if (code === "E_SCHEMA" || code === "E_VALIDATION") return "ข้อมูลที่ส่งไปไม่ถูกต้องตามที่ Bridge กำหนด";
  if (code === "E_BAD_RESPONSE") return "Bridge ตอบกลับในรูปแบบที่ไม่คาดคิด";
  if (code === "E_ABORTED") return "การ push ถูกยกเลิก";
  if (code.startsWith("E_JOB")) return "งาน import อยู่ในสถานะที่ทำรายการนี้ไม่ได้";
  if (status === 401 || status === 403) return "เว็บไม่ยอมรับสิทธิ์ที่บันทึกไว้ กรุณาตรวจการเชื่อมต่อ";
  if (status === 404) return "ไม่พบ MarsOS Bridge บนเว็บนี้ (ปลั๊กอินอาจถูกปิดหรือถอดออก)";
  if (status !== null && status >= 500) return "เว็บเกิดข้อผิดพลาดภายใน";
  return "การเรียก Bridge ไม่สำเร็จ";
}

const SAFE_CODE = /^[A-Za-z0-9_]{1,64}$/;

/** A summary that is safe to store and to show: generic Thai text, a safe code, never `details` or header values. */
export function scrubBridgeError(e: unknown): ScrubbedBridgeError {
  if (e instanceof BridgeError) {
    const status = e.status > 0 ? e.status : null;
    const code = SAFE_CODE.test(e.code) ? e.code : "E_UNKNOWN";
    const retryAfterMs = typeof e.retryAfterMs === "number" && Number.isFinite(e.retryAfterMs) ? Math.max(0, Math.round(e.retryAfterMs)) : null;
    return { code, message: messageFor(code, status, e.network), status, retryAfterMs, network: e.network };
  }
  if (e instanceof WbError) {
    const network = e.status === 502 || e.status === 504;
    const code = network ? "E_NETWORK" : e.status === 404 ? "E_NOT_FOUND" : e.status === 409 ? "E_CONNECTION" : "E_BLOCKED";
    const message =
      e.status === 404 ? "ไม่พบการเชื่อมต่อ"
      : e.status === 409 ? "การเชื่อมต่อนี้ใช้งานไม่ได้ (ถูกยกเลิกหรือไม่มีรหัส)"
      : messageFor(code, null, network);
    return { code, message, status: e.status, retryAfterMs: null, network };
  }
  return { code: "E_UNKNOWN", message: "เกิดข้อผิดพลาดที่ไม่ทราบสาเหตุ", status: null, retryAfterMs: null, network: false };
}
