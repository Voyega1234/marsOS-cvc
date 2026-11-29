import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { pageErrorBody, readPageBody } from "@/lib/website-builder/pages-server";
import { stitchPreview } from "@/lib/website-builder/interchange-server";
import type { StitchPreviewInput } from "@/lib/website-builder/interchange-types";

export const dynamic = "force-dynamic";

/** Body: { html, designMd? }. Writes nothing. 413 above 2 MB of HTML. Returns { preview }. */
export async function POST(req: NextRequest, { params }: { params: { pageId: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readPageBody(req);
    const preview = await stitchPreview(ctx.orgId, params.pageId, body as unknown as StitchPreviewInput);
    return NextResponse.json({ preview });
  } catch (e) {
    const p = pageErrorBody(e);
    return p ? NextResponse.json(p.body, { status: p.status }) : serverError(e);
  }
}
