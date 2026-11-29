import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { pageErrorBody } from "@/lib/website-builder/pages-server";
import { stitchExport } from "@/lib/website-builder/interchange-server";
import type { StitchExportDto } from "@/lib/website-builder/interchange-types";

export const dynamic = "force-dynamic";

/** No body. Returns { interchangeId, prompt, designMd, outline }. */
export async function POST(_req: NextRequest, { params }: { params: { pageId: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const result: StitchExportDto = await stitchExport(ctx.orgId, ctx.userId, params.pageId);
    return NextResponse.json(result);
  } catch (e) {
    const p = pageErrorBody(e);
    return p ? NextResponse.json(p.body, { status: p.status }) : serverError(e);
  }
}
