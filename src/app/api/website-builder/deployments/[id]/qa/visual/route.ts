import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { saveVisualReport } from "@/lib/website-builder/qa-server";
import { WbError } from "@/lib/website-builder/util";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 1024 * 1024;

/** Body: the QaVisualReport JSON written by scripts/wb-visual-qa.mjs (at most 1 MB). Response: { qa }. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const declared = Number(req.headers.get("content-length") || "0");
    if (declared > MAX_BODY_BYTES) throw new WbError("ไฟล์รายงานใหญ่เกิน 1 MB", 413);
    const text = await req.text();
    if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) throw new WbError("ไฟล์รายงานใหญ่เกิน 1 MB", 413);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new WbError("ไฟล์รายงานไม่ใช่ JSON ที่ถูกต้อง", 400);
    }
    return NextResponse.json(await saveVisualReport(ctx, params.id, raw));
  } catch (e) {
    return serverError(e);
  }
}
