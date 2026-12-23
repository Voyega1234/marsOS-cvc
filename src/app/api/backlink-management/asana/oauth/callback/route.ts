/**
 * Asana ส่งผู้ใช้กลับมาที่นี่หลังกดอนุญาต — ตรวจ state กับคุกกี้ + ผู้ใช้ที่ล็อกอินอยู่ แล้วแลก code เป็น token (PKCE)
 * token เก็บแบบเข้ารหัสใน BlmAsanaUserToken — ไม่ log token / code และไม่ส่งกลับไปที่เบราว์เซอร์
 */
import { NextRequest, NextResponse } from "next/server";
import { requireStaff, isCtx } from "@/lib/backlink-management/server";
import {
  OAuthError, STATE_COOKIE, STATE_COOKIE_PATH, checkState, exchangeCode, oauthConfig, openState, saveUserTokens,
} from "@/lib/backlink-management/asana-oauth";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

function finish(req: NextRequest, query: string) {
  const res = NextResponse.redirect(new URL(`/backlink-management?${query}`, req.nextUrl.origin), 302);
  // ใช้ครั้งเดียว — ล้างคุกกี้ทุกกรณี
  res.cookies.set(STATE_COOKIE, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: STATE_COOKIE_PATH, maxAge: 0 });
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("Referrer-Policy", "no-referrer");
  return res;
}
const fail = (req: NextRequest, reason: string) => finish(req, `asana=error&reason=${encodeURIComponent(reason)}`);

export async function GET(req: NextRequest) {
  const ctx = await requireStaff();
  if (!isCtx(ctx)) return ctx;
  const q = req.nextUrl.searchParams;
  const st = openState(req.cookies.get(STATE_COOKIE)?.value);
  const check = checkState(st, q.get("state") ?? "", { userId: ctx.userId, orgId: ctx.orgId });
  if (check !== "ok" || !st) return fail(req, `state_${check}`);
  // ผู้ใช้กดไม่อนุญาต (access_denied) หรือ Asana แจ้ง error มา
  if (q.get("error")) return fail(req, q.get("error") === "access_denied" ? "denied" : "asana_error");
  const code = q.get("code") ?? "";
  if (!code || code.length > 2048) return fail(req, "no_code");
  const cfg = oauthConfig();
  if (!cfg) return fail(req, "not_configured");
  try {
    const tokens = await exchangeCode(cfg, code, st.v, st.r);
    await saveUserTokens(ctx.orgId, ctx.userId, tokens);
    return finish(req, "asana=connected");
  } catch (e) {
    const reason = e instanceof OAuthError ? (e.code === "invalid_grant" ? "expired_code" : e.code === "timeout" || e.code === "network" ? "network" : "exchange_failed") : "save_failed";
    console.error("[blm-asana-oauth] callback failed:", e instanceof OAuthError ? `${e.code} ${e.status}` : (e as Error)?.name ?? "error");
    return fail(req, reason);
  }
}
