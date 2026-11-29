import { NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { bridgePluginBundle } from "@/lib/website-builder/bundles/bridge-plugin.generated";
import { figmaPluginBundle } from "@/lib/website-builder/bundles/figma-plugin.generated";

export const dynamic = "force-dynamic";

interface Bundle {
  fileName: string;
  base64: string;
}

const BUNDLES: Record<string, Bundle> = {
  "bridge-plugin": bridgePluginBundle,
  "figma-plugin": figmaPluginBundle,
};

/** GET /api/website-builder/downloads/bridge-plugin | figma-plugin: the packed plugin zip (team login required). */
export async function GET(_req: Request, { params }: { params: { name: string } }) {
  try {
    const ctx = await requireWb();
    if (!isCtx(ctx)) return ctx;
    const bundle = Object.prototype.hasOwnProperty.call(BUNDLES, params.name) ? BUNDLES[params.name] : null;
    if (!bundle) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const bytes = Buffer.from(bundle.base64, "base64");
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${bundle.fileName}"`,
        "Content-Length": String(bytes.length),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    return serverError(e);
  }
}
