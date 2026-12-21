/**
 * Seeding: shared server helpers for the API routes.
 * Every route starts with requireSd(): signed in, has an organisation, and not a CLIENT.
 */
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { canUseSeeding } from "./access";
import { STORAGE_MISSING_MESSAGE, SdError, isMissingStorage } from "./util";

export { STORAGE_MISSING_MESSAGE, SdError, isMissingStorage, readBody, str, strOrNull } from "./util";

export interface SdCtx {
  orgId: string;
  userId: string;
  role: string;
}

export async function requireSd(): Promise<SdCtx | NextResponse> {
  const session = await getSession();
  const u = session?.user;
  if (!u?.organizationId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canUseSeeding(u.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  return { orgId: u.organizationId, userId: u.id, role: u.role };
}

export function isCtx(x: SdCtx | NextResponse): x is SdCtx {
  return !(x instanceof NextResponse);
}

/** Turns a thrown error into a JSON response. Missing tables give 503 with a flag the page shows as a setup note. */
export function serverError(e: unknown): NextResponse {
  if (e instanceof SdError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
  if (isMissingStorage(e)) return NextResponse.json({ error: STORAGE_MISSING_MESSAGE, storageMissing: true }, { status: 503 });
  console.error("[seeding]", e instanceof Error ? e.message : e);
  return NextResponse.json({ error: "เกิดข้อผิดพลาดภายในระบบ" }, { status: 500 });
}
