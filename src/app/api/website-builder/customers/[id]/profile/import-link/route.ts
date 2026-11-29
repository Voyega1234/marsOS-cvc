import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { getCustomer } from "@/lib/website-builder/customers-server";
import { readLimitedText } from "@/lib/website-builder/read-limited-text";
import { fetchLinkSources } from "@/lib/website-builder/profile-import/fetch-sources";
import { buildImportedItem } from "@/lib/website-builder/profile-import/build-item";
import { IMPORT_LIMITS, type ImportLinkResponse } from "@/lib/website-builder/profile-import/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    if (!(await getCustomer(ctx.orgId, params.id))) return NextResponse.json({ error: "ไม่พบลูกค้า" }, { status: 404 });
    const text = await readLimitedText(req, IMPORT_LIMITS.maxLinkBodyBytes);
    if (text === null) return NextResponse.json({ error: "ข้อมูลที่ส่งมาใหญ่เกินกำหนด" }, { status: 413 });
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: "รูปแบบข้อมูลไม่ถูกต้อง" }, { status: 400 });
    }
    const b = body as { urls?: unknown; includeSitePages?: unknown } | null;
    if (!b || !Array.isArray(b.urls) || b.urls.some((u) => typeof u !== "string")) {
      return NextResponse.json({ error: "ต้องส่ง urls เป็นรายการลิงก์" }, { status: 400 });
    }
    const { extractions, failures } = await fetchLinkSources(b.urls as string[], { includeSitePages: b.includeSitePages === true });
    const res: ImportLinkResponse = { items: extractions.map(buildImportedItem), failures };
    return NextResponse.json(res);
  } catch (e) {
    return serverError(e);
  }
}
