/** สถานะการเชื่อม Asana ของผู้ใช้ที่ล็อกอินอยู่ — GET ดูสถานะ (ไม่มี token), DELETE ยกเลิกการเชื่อม */
import { NextRequest, NextResponse } from "next/server";
import { requireStaff, isCtx, serverError } from "@/lib/backlink-management/server";
import { isSameOriginRequest } from "@/lib/backlink-management/attachments";
import { disconnectUser, getUserAsanaStatus, oauthConfig } from "@/lib/backlink-management/asana-oauth";

export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await requireStaff();
  if (!isCtx(ctx)) return ctx;
  try {
    const status = await getUserAsanaStatus(ctx.orgId, ctx.userId);
    return NextResponse.json({ configured: !!oauthConfig(), ...status }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(req: NextRequest) {
  const ctx = await requireStaff();
  if (!isCtx(ctx)) return ctx;
  try {
    if (!isSameOriginRequest({
      secFetchSite: req.headers.get("sec-fetch-site"),
      origin: req.headers.get("origin"),
      host: req.headers.get("host"),
    })) {
      return NextResponse.json({ error: "คำขอไม่ได้มาจากหน้า MarsOS" }, { status: 403 });
    }
    await disconnectUser(ctx.orgId, ctx.userId);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return serverError(e);
  }
}
