/** Server-side helpers shared by every Website Builder API route and server page. */
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { canUseWebsiteBuilder, isWebsiteBuilderAdmin } from "./access";
import { WbError, isMissingStorage } from "./util";
import { STORAGE_MISSING_MESSAGE } from "./storage-message";

// Pure helpers live in util.ts (no auth import, so DB code and tests can use them without a session).
export { WbError, isMissingStorage, readJson, str, strOrNull } from "./util";

export interface WbCtx {
  orgId: string;
  userId: string;
  role: string;
  userName: string;
  isAdmin: boolean;
}

/** Session of a team member who may use the module, or null. For server pages. */
export async function getWbCtx(): Promise<WbCtx | null> {
  const session = await getSession();
  const u = session?.user;
  if (!u?.organizationId || !canUseWebsiteBuilder(u.role)) return null;
  return {
    orgId: u.organizationId,
    userId: u.id,
    role: u.role,
    userName: u.name || u.email || "",
    isAdmin: isWebsiteBuilderAdmin(u.role),
  };
}

/** Same check for API routes: returns the context, or the response to send back. */
export async function requireWb(): Promise<WbCtx | NextResponse> {
  const session = await getSession();
  const u = session?.user;
  if (!u?.organizationId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canUseWebsiteBuilder(u.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  return {
    orgId: u.organizationId,
    userId: u.id,
    role: u.role,
    userName: u.name || u.email || "",
    isAdmin: isWebsiteBuilderAdmin(u.role),
  };
}

export function isCtx(x: WbCtx | NextResponse): x is WbCtx {
  return !(x instanceof NextResponse);
}

export { STORAGE_MISSING_MESSAGE } from "./storage-message";

/** One place that turns a thrown error into a response. Never leaks a stack or a secret. */
export function serverError(e: unknown): NextResponse {
  if (e instanceof WbError) return NextResponse.json({ error: e.message }, { status: e.status });
  if (isMissingStorage(e)) {
    return NextResponse.json({ error: STORAGE_MISSING_MESSAGE, storageMissing: true }, { status: 503 });
  }
  console.error("[website-builder]", e instanceof Error ? e.message : e);
  return NextResponse.json({ error: "เกิดข้อผิดพลาดภายในระบบ" }, { status: 500 });
}
