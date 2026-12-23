/**
 * ปุ่ม "เชื่อม Asana" — เริ่ม OAuth (Authorization Code + PKCE) ของผู้ใช้ที่ล็อกอินอยู่
 * เก็บ state + PKCE verifier ในคุกกี้ที่เข้ารหัส (httpOnly, อายุ 10 นาที, เฉพาะ path ของ OAuth) แล้วส่งไปหน้าอนุญาตของ Asana
 */
import { NextRequest, NextResponse } from "next/server";
import { requireStaff, isCtx } from "@/lib/backlink-management/server";
import {
  STATE_COOKIE, STATE_COOKIE_PATH, STATE_MAX_AGE_SEC, buildAuthorizeUrl, oauthConfig, pkceChallenge, randomToken,
  redirectUriFor, sealState,
} from "@/lib/backlink-management/asana-oauth";

export const dynamic = "force-dynamic";

function back(req: NextRequest, reason: string) {
  return NextResponse.redirect(new URL(`/backlink-management?asana=error&reason=${encodeURIComponent(reason)}`, req.nextUrl.origin), 302);
}

export async function GET(req: NextRequest) {
  const ctx = await requireStaff();
  if (!isCtx(ctx)) return ctx;
  const cfg = oauthConfig();
  if (!cfg) return back(req, "not_configured");
  try {
    const state = randomToken(24);
    const verifier = randomToken(32);
    const redirectUri = redirectUriFor(req.nextUrl.origin);
    const sealed = sealState({ s: state, v: verifier, u: ctx.userId, o: ctx.orgId, r: redirectUri, t: Date.now() });
    const res = NextResponse.redirect(buildAuthorizeUrl({
      clientId: cfg.clientId, redirectUri, state, codeChallenge: pkceChallenge(verifier), scopes: cfg.scopes,
    }), 302);
    res.cookies.set(STATE_COOKIE, sealed, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: STATE_COOKIE_PATH,
      maxAge: STATE_MAX_AGE_SEC,
    });
    res.headers.set("Cache-Control", "no-store");
    return res;
  } catch {
    return back(req, "start_failed");
  }
}
