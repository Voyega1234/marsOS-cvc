import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { importDesignThumbnails } from "@/lib/website-builder/design-thumbnails-server";
import { readLimitedText } from "@/lib/website-builder/read-limited-text";
import { DESIGN_THUMBNAIL_LIMITS, type DesignThumbnailItem } from "@/lib/website-builder/design-library-types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const TOO_LARGE = () => NextResponse.json({ error: "ชุดข้อมูลใหญ่เกินกำหนด ลดจำนวนไฟล์ต่อชุด" }, { status: 413 });

export async function POST(req: NextRequest) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const text = await readLimitedText(req, DESIGN_THUMBNAIL_LIMITS.maxBatchBytes);
    if (text === null) return TOO_LARGE();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: "รูปแบบข้อมูลไม่ถูกต้อง" }, { status: 400 });
    }
    const items = (body as { items?: unknown } | null)?.items;
    if (!Array.isArray(items)) return NextResponse.json({ error: "ต้องส่ง items เป็นรายการ" }, { status: 400 });
    if (items.length > DESIGN_THUMBNAIL_LIMITS.maxItemsPerBatch) return TOO_LARGE();
    return NextResponse.json(await importDesignThumbnails(ctx.orgId, ctx.userId, items as DesignThumbnailItem[]));
  } catch (e) {
    return serverError(e);
  }
}
