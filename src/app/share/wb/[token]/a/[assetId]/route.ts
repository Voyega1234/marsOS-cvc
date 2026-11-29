/** Public client preview: image bytes of an asset listed in the link's snapshot. Raster images only (never SVG). */
import { notFoundResponse } from "@/lib/website-builder/reviews-public";
import { previewAllowsAsset, resolvePreviewToken } from "@/lib/website-builder/reviews-server";
import { readAsset } from "@/lib/website-builder/assets-server";

export const dynamic = "force-dynamic";

const SERVED = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"];

export async function GET(_req: Request, { params }: { params: { token: string; assetId: string } }): Promise<Response> {
  try {
    const resolved = await resolvePreviewToken(params.token);
    if (!resolved) return notFoundResponse();
    if (!previewAllowsAsset(resolved, params.assetId)) return notFoundResponse();
    const asset = await readAsset(resolved.preview.organizationId, params.assetId);
    if (!asset) return notFoundResponse();
    const mime = String(asset.mimeType || "").toLowerCase();
    if (SERVED.indexOf(mime) < 0) return notFoundResponse();
    return new Response(new Uint8Array(asset.data), {
      status: 200,
      headers: {
        "Content-Type": mime,
        "Content-Length": String(asset.data.length),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=300",
        "X-Robots-Tag": "noindex, nofollow, noimageindex",
        "Referrer-Policy": "no-referrer",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Content-Disposition": "inline",
      },
    });
  } catch (e) {
    console.error("[wb-public]", e instanceof Error ? e.message : "unknown error");
    return notFoundResponse();
  }
}
