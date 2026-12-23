/**
 * ปุ่ม "เชื่อม Asana" — OAuth ของ Asana (authorization code + PKCE) ให้แต่ละคนใช้บัญชี Asana ของตัวเอง
 * งานที่สร้าง/แก้จาก MarsOS จึงขึ้นชื่อคนที่ทำ ไม่ใช่เจ้าของ token กลาง
 *
 * กฎ (เซิร์ฟเวอร์เท่านั้น):
 * - ห้าม log / ส่ง token ออกทาง API — เก็บใน BlmAsanaUserToken แบบเข้ารหัส (encrypt จาก @/lib/crypto)
 * - ไม่ได้ตั้ง ASANA_OAUTH_CLIENT_ID / ASANA_OAUTH_CLIENT_SECRET = ปิดฟีเจอร์ (ทุกงานใช้ token กลางเหมือนเดิม)
 * - ตารางยังไม่ถูกสร้าง (scripts/sql/add-blm-asana-user-token.sql) = ทำเหมือนไม่มีใครเชื่อม
 */
import crypto from "crypto";
import { prisma } from "@/lib/prisma";
import { decrypt, encrypt } from "@/lib/crypto";

const AUTHORIZE_URL = "https://app.asana.com/-/oauth_authorize";
const TOKEN_URL = "https://app.asana.com/-/oauth_token";
const REVOKE_URL = "https://app.asana.com/-/oauth_revoke";

/** สิทธิ์ที่ขอ — แอป Asana ต้องตั้งเป็น "Specific scopes" ให้ตรงกัน (แอปแบบ Full permissions ขอ scope เฉพาะไม่ได้) */
export const DEFAULT_SCOPES = "tasks:read tasks:write stories:write attachments:write projects:read users:read";

export const CALLBACK_PATH = "/api/backlink-management/asana/oauth/callback";
export const STATE_COOKIE = "blm_asana_oauth";
export const STATE_COOKIE_PATH = "/api/backlink-management/asana/oauth";
export const STATE_MAX_AGE_SEC = 600;

/** ต่ออายุ access token เมื่อเหลือน้อยกว่านี้ */
const REFRESH_MARGIN_MS = 60_000;

export interface OAuthConfig { clientId: string; clientSecret: string; scopes: string }

export function oauthConfig(): OAuthConfig | null {
  const clientId = (process.env.ASANA_OAUTH_CLIENT_ID ?? "").trim();
  const clientSecret = (process.env.ASANA_OAUTH_CLIENT_SECRET ?? "").trim();
  if (!clientId || !clientSecret) return null;
  const scopes = (process.env.ASANA_OAUTH_SCOPES ?? "").trim().replace(/\s+/g, " ") || DEFAULT_SCOPES;
  return { clientId, clientSecret, scopes };
}

/** redirect_uri ต้องตรงกับที่ลงทะเบียนในแอป Asana ทุกตัวอักษร — ตั้ง ASANA_OAUTH_REDIRECT_URI ได้ถ้า origin ของ request ไม่ใช่โดเมนที่ลงทะเบียน */
export function redirectUriFor(origin: string): string {
  const fixed = (process.env.ASANA_OAUTH_REDIRECT_URI ?? "").trim();
  if (fixed) return fixed;
  return `${origin.replace(/\/+$/, "")}${CALLBACK_PATH}`;
}

function b64url(buf: Buffer): string {
  return buf.toString("base64url");
}

export function randomToken(bytes = 32): string {
  return b64url(crypto.randomBytes(bytes));
}

/** PKCE S256: verifier 43 ตัวอักษร, challenge = base64url(sha256(verifier)) */
export function pkceChallenge(verifier: string): string {
  return b64url(crypto.createHash("sha256").update(verifier).digest());
}

export function buildAuthorizeUrl(p: {
  clientId: string; redirectUri: string; state: string; codeChallenge: string; scopes: string;
}): string {
  const qs = new URLSearchParams({
    client_id: p.clientId,
    redirect_uri: p.redirectUri,
    response_type: "code",
    state: p.state,
    code_challenge_method: "S256",
    code_challenge: p.codeChallenge,
    scope: p.scopes,
  });
  return `${AUTHORIZE_URL}?${qs.toString()}`;
}

// ── cookie ของขั้นตอนเชื่อม: เข้ารหัสแบบมีลายเซ็น (AES-256-GCM) — แก้ค่าในคุกกี้แล้วเปิดไม่ได้ ──

export interface OAuthState {
  s: string; // state ที่ส่งไป Asana
  v: string; // PKCE verifier
  u: string; // userId ที่เริ่มเชื่อม
  o: string; // organizationId
  r: string; // redirect_uri ที่ใช้ตอนขอสิทธิ์ (ต้องส่งค่าเดิมตอนแลก code)
  t: number; // เวลาเริ่ม (ms)
}

function stateKey(): Buffer {
  const raw = process.env.WP_ENCRYPTION_KEY ?? "";
  if (!raw) throw new Error("WP_ENCRYPTION_KEY is not set");
  return crypto.createHash("sha256").update(`blm-asana-oauth-state:${raw}`).digest();
}

export function sealState(st: OAuthState): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", stateKey(), iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(st), "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ct].map(b64url).join(".");
}

export function openState(sealed: string | undefined | null): OAuthState | null {
  if (!sealed) return null;
  try {
    const [ivS, tagS, ctS] = sealed.split(".");
    if (!ivS || !tagS || !ctS) return null;
    const decipher = crypto.createDecipheriv("aes-256-gcm", stateKey(), Buffer.from(ivS, "base64url"));
    decipher.setAuthTag(Buffer.from(tagS, "base64url"));
    const json = Buffer.concat([decipher.update(Buffer.from(ctS, "base64url")), decipher.final()]).toString("utf8");
    const o = JSON.parse(json) as Partial<OAuthState>;
    if (typeof o.s !== "string" || typeof o.v !== "string" || typeof o.u !== "string" || typeof o.o !== "string"
      || typeof o.r !== "string" || typeof o.t !== "number") return null;
    return o as OAuthState;
  } catch {
    return null;
  }
}

/** state จาก query ตรงกับในคุกกี้ (เทียบแบบเวลาคงที่) */
export function sameState(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

/** ตรวจคุกกี้ของขั้นตอนเชื่อมกับผู้ใช้ที่ล็อกอินอยู่ — คืนเหตุผลถ้าไม่ผ่าน */
export function checkState(
  st: OAuthState | null, queryState: string, viewer: { userId: string; orgId: string }, now = Date.now(),
): "ok" | "missing" | "expired" | "mismatch" {
  if (!st) return "missing";
  if (now - st.t > STATE_MAX_AGE_SEC * 1000 || now < st.t - 60_000) return "expired";
  if (st.u !== viewer.userId || st.o !== viewer.orgId) return "mismatch";
  if (!sameState(st.s, queryState)) return "mismatch";
  return "ok";
}

// ── token endpoint ──

export class OAuthError extends Error {
  /** invalid_grant = refresh token ใช้ไม่ได้แล้ว (ถูกถอนสิทธิ์/หมดอายุ) ต้องเชื่อมใหม่ */
  constructor(public code: string, message: string, public status = 0) {
    super(message);
    this.name = "OAuthError";
  }
}

export interface TokenSet {
  accessToken: string;
  refreshToken: string; // "" = Asana ไม่ส่งตัวใหม่มา (ใช้ตัวเดิม)
  expiresInSec: number;
  user: { gid: string; name: string; email: string } | null;
}

async function postForm(url: string, form: Record<string, string>): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const res = await fetch(url, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams(form).toString(),
      cache: "no-store",
    });
    const text = await res.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* ไม่ใช่ JSON */ }
    if (!res.ok) {
      // ข้อความจาก Asana เท่านั้น — ห้ามใส่ค่าที่ส่งไป (มี secret / token)
      const code = typeof json?.error === "string" ? json.error : "http_error";
      const desc = typeof json?.error_description === "string" ? json.error_description : `Asana ตอบกลับสถานะ ${res.status}`;
      throw new OAuthError(code, desc.slice(0, 200), res.status);
    }
    return json;
  } catch (e) {
    if (e instanceof OAuthError) throw e;
    if ((e as { name?: string })?.name === "AbortError") throw new OAuthError("timeout", "Asana ตอบช้าเกินกำหนด");
    throw new OAuthError("network", "เชื่อมต่อ Asana ไม่ได้");
  } finally {
    clearTimeout(timer);
  }
}

export function parseTokenResponse(json: any): TokenSet {
  const accessToken = typeof json?.access_token === "string" ? json.access_token : "";
  if (!accessToken) throw new OAuthError("bad_response", "Asana ไม่ส่ง access token กลับมา");
  const exp = Number(json?.expires_in);
  const d = json?.data;
  return {
    accessToken,
    refreshToken: typeof json?.refresh_token === "string" ? json.refresh_token : "",
    expiresInSec: Number.isFinite(exp) && exp > 0 ? exp : 3600,
    user: d && (d.gid || d.id)
      ? { gid: String(d.gid ?? d.id), name: String(d.name ?? ""), email: String(d.email ?? "") }
      : null,
  };
}

export async function exchangeCode(cfg: OAuthConfig, code: string, verifier: string, redirectUri: string): Promise<TokenSet> {
  return parseTokenResponse(await postForm(TOKEN_URL, {
    grant_type: "authorization_code",
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: redirectUri,
    code,
    code_verifier: verifier,
  }));
}

async function refreshTokens(cfg: OAuthConfig, refreshToken: string): Promise<TokenSet> {
  return parseTokenResponse(await postForm(TOKEN_URL, {
    grant_type: "refresh_token",
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    refresh_token: refreshToken,
  }));
}

/** ถอนสิทธิ์ใน Asana (ตอนกดยกเลิกการเชื่อม) — best effort */
export async function revokeToken(cfg: OAuthConfig, refreshToken: string): Promise<void> {
  await postForm(REVOKE_URL, { client_id: cfg.clientId, client_secret: cfg.clientSecret, token: refreshToken });
}

// ── ที่เก็บ token ของผู้ใช้ ──

function isMissingStorage(e: unknown): boolean {
  const code = typeof e === "object" && e !== null ? (e as { code?: unknown }).code : undefined;
  return code === "P2021" || code === "P2022";
}

function expiryOf(t: TokenSet, now = Date.now()): Date {
  return new Date(now + t.expiresInSec * 1000);
}

/** บันทึกผลการเชื่อม (หลังแลก code สำเร็จ) — หนึ่งคนหนึ่งแถว */
export async function saveUserTokens(orgId: string, userId: string, t: TokenSet): Promise<void> {
  if (!t.refreshToken) throw new OAuthError("bad_response", "Asana ไม่ส่ง refresh token กลับมา");
  const data = {
    organizationId: orgId,
    asanaUserGid: t.user?.gid ?? "",
    asanaName: (t.user?.name ?? "").slice(0, 200),
    asanaEmail: (t.user?.email ?? "").slice(0, 200),
    accessTokenEnc: encrypt(t.accessToken),
    refreshTokenEnc: encrypt(t.refreshToken),
    expiresAt: expiryOf(t),
    needsReconnect: false,
    lastError: "",
  };
  await prisma.blmAsanaUserToken.upsert({ where: { userId }, create: { userId, ...data }, update: data });
}

export interface UserAsanaStatus {
  available: boolean; // ตารางมีแล้ว
  connected: boolean;
  needsReconnect: boolean;
  name: string;
  email: string;
}

export async function getUserAsanaStatus(orgId: string, userId: string): Promise<UserAsanaStatus> {
  try {
    const row = await prisma.blmAsanaUserToken.findUnique({
      where: { userId },
      select: { organizationId: true, asanaName: true, asanaEmail: true, needsReconnect: true },
    });
    if (!row || row.organizationId !== orgId) {
      return { available: true, connected: false, needsReconnect: false, name: "", email: "" };
    }
    return { available: true, connected: true, needsReconnect: row.needsReconnect, name: row.asanaName, email: row.asanaEmail };
  } catch (e) {
    if (isMissingStorage(e)) return { available: false, connected: false, needsReconnect: false, name: "", email: "" };
    throw e;
  }
}

/** ยกเลิกการเชื่อม: ถอนสิทธิ์ใน Asana (best effort) แล้วลบแถว */
export async function disconnectUser(orgId: string, userId: string): Promise<void> {
  let row: { refreshTokenEnc: string } | null = null;
  try {
    row = await prisma.blmAsanaUserToken.findFirst({ where: { userId, organizationId: orgId }, select: { refreshTokenEnc: true } });
  } catch (e) {
    if (isMissingStorage(e)) return;
    throw e;
  }
  if (!row) return;
  const cfg = oauthConfig();
  if (cfg && row.refreshTokenEnc) {
    try { await revokeToken(cfg, decrypt(row.refreshTokenEnc)); } catch { /* ถอนใน Asana ไม่ได้ ก็ยังลบฝั่งเรา */ }
  }
  await prisma.blmAsanaUserToken.deleteMany({ where: { userId, organizationId: orgId } });
}

/**
 * access token ของผู้ใช้ — null = ไม่ได้เชื่อม / ต้องเชื่อมใหม่ / ปิดฟีเจอร์ / ต่ออายุไม่สำเร็จ (ผู้เรียกใช้ token กลางแทน)
 * ไม่ throw
 */
export async function getUserAsanaToken(orgId: string, userId: string | null | undefined): Promise<string | null> {
  if (!userId) return null;
  const cfg = oauthConfig();
  if (!cfg) return null;
  try {
    const row = await prisma.blmAsanaUserToken.findUnique({ where: { userId } });
    if (!row || row.organizationId !== orgId || row.needsReconnect) return null;
    const now = Date.now();
    if (row.expiresAt && row.expiresAt.getTime() - now > REFRESH_MARGIN_MS && row.accessTokenEnc) {
      return decrypt(row.accessTokenEnc);
    }
    if (!row.refreshTokenEnc) return null;
    try {
      const t = await refreshTokens(cfg, decrypt(row.refreshTokenEnc));
      await prisma.blmAsanaUserToken.updateMany({
        where: { id: row.id, updatedAt: row.updatedAt },
        data: {
          accessTokenEnc: encrypt(t.accessToken),
          ...(t.refreshToken ? { refreshTokenEnc: encrypt(t.refreshToken) } : {}),
          expiresAt: expiryOf(t, now),
          lastError: "",
        },
      });
      return t.accessToken;
    } catch (e) {
      // อีกคำสั่งอาจต่ออายุไปพร้อมกันแล้ว (refresh token ตัวเก่าใช้ไม่ได้) — อ่านใหม่ก่อนตัดสินว่าต้องเชื่อมใหม่
      const again = await prisma.blmAsanaUserToken.findUnique({ where: { userId } });
      if (again && again.organizationId === orgId && !again.needsReconnect && again.accessTokenEnc
        && again.expiresAt && again.expiresAt.getTime() - Date.now() > REFRESH_MARGIN_MS) {
        return decrypt(again.accessTokenEnc);
      }
      // invalid_grant เท่านั้น = ผู้ใช้ต้องเชื่อมใหม่; client id/secret ผิดหรือถูกเปลี่ยน (invalid_client/unauthorized_client)
      // เป็นปัญหาฝั่งระบบ ห้ามทำให้ทุกคนต้องเชื่อมใหม่ — จดไว้ใน lastError แล้วใช้ token กลางไปก่อน
      const dead = e instanceof OAuthError && e.code === "invalid_grant";
      await prisma.blmAsanaUserToken.updateMany({
        // มีคำสั่งอื่นต่ออายุสำเร็จระหว่างนี้ (updatedAt เปลี่ยน) = ไม่ทับ
        where: { id: row.id, updatedAt: row.updatedAt },
        data: {
          lastError: e instanceof Error ? e.message.slice(0, 200) : "ต่ออายุไม่สำเร็จ",
          ...(dead ? { needsReconnect: true } : {}),
        },
      }).catch(() => {});
      return null;
    }
  } catch {
    return null; // ตารางยังไม่มี / ถอดรหัสไม่ได้ / ฐานข้อมูลมีปัญหา = ใช้ token กลาง
  }
}
