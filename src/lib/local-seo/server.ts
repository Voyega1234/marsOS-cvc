/**
 * Local SEO — shared server helpers for the API routes.
 * Every route starts with requireLs(): signed in, has an organisation, and not a CLIENT.
 */
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { canUseLocalSeo } from "./access";
import { LsError, STORAGE_MISSING_MESSAGE, isMissingStorage } from "./util";

export { LsError, STORAGE_MISSING_MESSAGE, isMissingStorage, readBody, str, strOrNull, numOrNull } from "./util";

export interface LsCtx {
  orgId: string;
  userId: string;
  role: string;
}

export async function requireLs(): Promise<LsCtx | NextResponse> {
  const session = await getSession();
  const u = session?.user;
  if (!u?.organizationId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canUseLocalSeo(u.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  return { orgId: u.organizationId, userId: u.id, role: u.role };
}

export function isCtx(x: LsCtx | NextResponse): x is LsCtx {
  return !(x instanceof NextResponse);
}

/** Turns a thrown error into a JSON response. Missing tables give 503 with a flag the page shows as a setup note. */
export function serverError(e: unknown): NextResponse {
  if (e instanceof LsError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
  if (isMissingStorage(e)) return NextResponse.json({ error: STORAGE_MISSING_MESSAGE, storageMissing: true }, { status: 503 });
  console.error("[local-seo]", e instanceof Error ? e.message : e);
  return NextResponse.json({ error: "เกิดข้อผิดพลาดภายในระบบ" }, { status: 500 });
}
