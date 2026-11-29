/** Public client preview: the home page of a secret review link. No session; the token is the only key. */
import { publicHeaders, notFoundResponse, renderPublicPage } from "@/lib/website-builder/reviews-public";
import { recordPreviewView, resolvePreviewToken } from "@/lib/website-builder/reviews-server";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: { token: string } }): Promise<Response> {
  try {
    const resolved = await resolvePreviewToken(params.token);
    if (!resolved) return notFoundResponse();
    const html = await renderPublicPage(params.token, resolved, null);
    if (html === null) return notFoundResponse();
    await recordPreviewView(resolved.preview.id);
    return new Response(html, { status: 200, headers: publicHeaders("text/html; charset=utf-8") });
  } catch (e) {
    console.error("[wb-public]", e instanceof Error ? e.message : "unknown error");
    return notFoundResponse();
  }
}
