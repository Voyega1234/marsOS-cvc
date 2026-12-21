import { NextResponse } from "next/server";
import { isCtx, requireSd, serverError } from "@/lib/seeding/server";
import { loadImage } from "@/lib/seeding/image";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    const img = await loadImage(ctx.orgId, params.id);
    const download = new URL(req.url).searchParams.get("download") === "1";
    return new NextResponse(new Uint8Array(img.data), {
      headers: {
        "Content-Type": img.mimeType,
        "Content-Length": String(img.data.byteLength),
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": download ? `attachment; filename="seeding-${params.id}.jpg"` : "inline",
      },
    });
  } catch (e) {
    return serverError(e);
  }
}
