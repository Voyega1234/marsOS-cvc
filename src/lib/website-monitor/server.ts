/** Server-side helpers shared by every Website Monitor API route. */
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { canUseWebsiteMonitor } from "./access";
import { WmError, isMissingStorage, STORAGE_MISSING_MESSAGE } from "./util";

export { WmError, isMissingStorage, STORAGE_MISSING_MESSAGE, readBody, str, strOrNull } from "./util";

export interface WmCtx {
  orgId: string;
  userId: string;
  role: string;
}

/** Session of a team member who may use the module, or the response to send back. */
export async function requireWm(): Promise<WmCtx | NextResponse> {
  const session = await getSession();
  const u = session?.user;
  if (!u?.organizationId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canUseWebsiteMonitor(u.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  return {
    orgId: u.organizationId,
    userId: u.id,
    role: u.role,
  };
}

export function isCtx(x: WmCtx | NextResponse): x is WmCtx {
  return !(x instanceof NextResponse);
}

/** One place that turns a thrown error into a response. Never leaks a stack or a secret. */
export function serverError(e: unknown): NextResponse {
  if (e instanceof WmError) return NextResponse.json({ error: e.message }, { status: e.status });
  if (isMissingStorage(e)) {
    return NextResponse.json({ error: STORAGE_MISSING_MESSAGE, storageMissing: true }, { status: 503 });
  }
  console.error("[website-monitor]", e instanceof Error ? e.message : e);
  return NextResponse.json({ error: "เกิดข้อผิดพลาดภายในระบบ" }, { status: 500 });
}
