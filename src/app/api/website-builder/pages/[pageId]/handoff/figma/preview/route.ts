import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { pageErrorBody, readPageBody } from "@/lib/website-builder/pages-server";
import { figmaPreview } from "@/lib/website-builder/interchange-server";
import type { FigmaPreviewDto } from "@/lib/website-builder/interchange-types";

export const dynamic = "force-dynamic";

/** Body: { editsFile }. Writes nothing. Returns { preview }. */
export async function POST(req: NextRequest, { params }: { params: { pageId: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readPageBody(req);
    const preview: FigmaPreviewDto = await figmaPreview(ctx.orgId, params.pageId, body.editsFile);
    return NextResponse.json({ preview });
  } catch (e) {
    const p = pageErrorBody(e);
    return p ? NextResponse.json(p.body, { status: p.status }) : serverError(e);
  }
}
