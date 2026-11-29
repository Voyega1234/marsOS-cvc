import { NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { loadEditorContext } from "@/lib/website-builder/render-server";

export const dynamic = "force-dynamic";

/** Everything the editor needs next to the document: { context: EditorRenderContext }. */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ context: await loadEditorContext(ctx.orgId, params.id) });
  } catch (e) {
    return serverError(e);
  }
}
