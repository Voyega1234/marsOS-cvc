import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { pageErrorBody } from "@/lib/website-builder/pages-server";
import { canvasCsp, renderCanvasHtml } from "@/lib/website-builder/render-server";

export const dynamic = "force-dynamic";

/** The canvas document of one page. ?mode=edit embeds the edit bridge (allowed by hash in the CSP); anything else is view. */
export async function GET(req: NextRequest, { params }: { params: { pageId: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const mode = req.nextUrl.searchParams.get("mode") === "edit" ? "edit" : "view";
    const html = await renderCanvasHtml(ctx.orgId, params.pageId, mode);
    return new NextResponse(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": canvasCsp(mode),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex, nofollow",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (e) {
    const p = pageErrorBody(e);
    return p ? NextResponse.json(p.body, { status: p.status }) : serverError(e);
  }
}
