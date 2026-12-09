import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { createAsset, listProjectAssets } from "@/lib/website-builder/assets-server";
import { MAX_ASSET_BYTES } from "@/lib/website-builder/assets";

export const dynamic = "force-dynamic";

const field = (form: FormData, key: string): string | null => {
  const v = form.get(key);
  return typeof v === "string" && v.trim() ? v.trim().slice(0, 64) : null;
};

/** ?projectId= lists the images and logos saved for that project. */
export async function GET(req: NextRequest) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const projectId = (req.nextUrl.searchParams.get("projectId") ?? "").trim().slice(0, 64);
    if (!projectId) return NextResponse.json({ error: "กรุณาระบุโปรเจกต์" }, { status: 400 });
    return NextResponse.json({ assets: await listProjectAssets(ctx.orgId, projectId) });
  } catch (e) {
    return serverError(e);
  }
}

/** multipart/form-data: file + kind (IMAGE | LOGO) + optional projectId / customerId / libraryId / alt. */
export async function POST(req: NextRequest) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const declared = Number(req.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > MAX_ASSET_BYTES + 64 * 1024) {
      return NextResponse.json({ error: "ไฟล์ใหญ่เกิน 4 MB" }, { status: 413 });
    }
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!form || !(file instanceof File)) return NextResponse.json({ error: "ไม่พบไฟล์ที่อัปโหลด" }, { status: 400 });
    const asset = await createAsset(ctx.orgId, ctx.userId, {
      bytes: new Uint8Array(await file.arrayBuffer()),
      name: file.name,
      mimeType: file.type,
      kind: field(form, "kind") ?? "IMAGE",
      projectId: field(form, "projectId"),
      customerId: field(form, "customerId"),
      libraryId: field(form, "libraryId"),
      alt: typeof form.get("alt") === "string" ? (form.get("alt") as string) : null,
    });
    return NextResponse.json({ asset }, { status: 201 });
  } catch (e) {
    return serverError(e);
  }
}
