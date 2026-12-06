import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { addFileSource, addScreenshotSource, listSources } from "@/lib/website-builder/sources-server";
import { SOURCE_LIMITS } from "@/lib/website-builder/sources/types";

export const dynamic = "force-dynamic";

const MAX_JSON_BYTES = 4.2 * 1024 * 1024;

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await listSources(ctx.orgId, params.id));
  } catch (e) {
    return serverError(e);
  }
}

/** multipart/form-data with a `file` field, or JSON { kind: "screenshot", name, images, width, height }. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const type = (req.headers.get("content-type") ?? "").toLowerCase();
    const declared = Number(req.headers.get("content-length"));
    if (type.includes("multipart/form-data")) {
      if (Number.isFinite(declared) && declared > SOURCE_LIMITS.fileBytes + 64 * 1024) {
        return NextResponse.json({ error: "ไฟล์ใหญ่เกิน 4 MB" }, { status: 413 });
      }
      const form = await req.formData().catch(() => null);
      const file = form?.get("file");
      if (!form || !(file instanceof File)) return NextResponse.json({ error: "ไม่พบไฟล์ที่อัปโหลด" }, { status: 400 });
      const source = await addFileSource(ctx.orgId, ctx.userId, params.id, { bytes: new Uint8Array(await file.arrayBuffer()), fileName: file.name });
      return NextResponse.json({ source }, { status: 201 });
    }
    if (type.includes("application/json")) {
      if (Number.isFinite(declared) && declared > MAX_JSON_BYTES) {
        return NextResponse.json({ error: "ข้อมูลใหญ่เกินกำหนด" }, { status: 413 });
      }
      const b = await req.json().catch(() => null);
      if (!b || typeof b !== "object" || b.kind !== "screenshot") return NextResponse.json({ error: "รูปแบบข้อมูลไม่ถูกต้อง" }, { status: 400 });
      const source = await addScreenshotSource(ctx.orgId, ctx.userId, params.id, { name: b.name, images: b.images, width: b.width, height: b.height });
      return NextResponse.json({ source }, { status: 201 });
    }
    return NextResponse.json({ error: "รูปแบบข้อมูลไม่ถูกต้อง" }, { status: 400 });
  } catch (e) {
    return serverError(e);
  }
}
