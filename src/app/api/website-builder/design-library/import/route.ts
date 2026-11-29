import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { importDesigns } from "@/lib/website-builder/design-library-server";
import { DESIGN_IMPORT_LIMITS, type DesignImportItem } from "@/lib/website-builder/design-library-types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const TOO_LARGE = () => NextResponse.json({ error: "ชุดข้อมูลใหญ่เกินกำหนด ลดจำนวนไฟล์ต่อชุด" }, { status: 413 });

/** Reads the raw body but gives up as soon as it passes `max` bytes. Returns null when too large. */
async function readLimitedText(req: NextRequest, max: number): Promise<string | null> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function POST(req: NextRequest) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const text = await readLimitedText(req, DESIGN_IMPORT_LIMITS.maxBatchBytes);
    if (text === null) return TOO_LARGE();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: "รูปแบบข้อมูลไม่ถูกต้อง" }, { status: 400 });
    }
    const items = (body as { items?: unknown } | null)?.items;
    if (!Array.isArray(items)) return NextResponse.json({ error: "ต้องส่ง items เป็นรายการ" }, { status: 400 });
    if (items.length > DESIGN_IMPORT_LIMITS.maxItemsPerBatch) return TOO_LARGE();
    return NextResponse.json(await importDesigns(ctx.orgId, ctx.userId, items as DesignImportItem[]));
  } catch (e) {
    return serverError(e);
  }
}
