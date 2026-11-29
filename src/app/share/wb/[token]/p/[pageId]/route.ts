/** Public client preview: one frozen page of a secret review link. */
import { publicHeaders, notFoundResponse, renderPublicPage } from "@/lib/website-builder/reviews-public";
import { resolvePreviewToken } from "@/lib/website-builder/reviews-server";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: { token: string; pageId: string } }): Promise<Response> {
  try {
    const resolved = await resolvePreviewToken(params.token);
    if (!resolved) return notFoundResponse();
    const html = await renderPublicPage(params.token, resolved, params.pageId);
    if (html === null) return notFoundResponse();
    return new Response(html, { status: 200, headers: publicHeaders("text/html; charset=utf-8") });
  } catch (e) {
    console.error("[wb-public]", e instanceof Error ? e.message : "unknown error");
    return notFoundResponse();
  }
}
