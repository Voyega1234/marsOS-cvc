import { NextResponse } from "next/server";
import { isCtx, requireSd, serverError } from "@/lib/seeding/server";
import { exportRows, postsToCsv } from "@/lib/seeding/csv";
import { loadPostsForExport } from "@/lib/seeding/projects";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    const url = new URL(req.url);
    const raw = url.searchParams.get("scope");
    const scope = raw === "all" || raw === "answerable" ? raw : "selected";
    const posts = await loadPostsForExport(ctx.orgId, params.id, scope);
    if (url.searchParams.get("format") === "json") {
      return NextResponse.json({ rows: exportRows(posts, url.origin) }, { headers: { "Cache-Control": "no-store" } });
    }
    const stamp = new Date().toISOString().slice(0, 10);
    return new Response(postsToCsv(posts, url.origin), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="seeding-${scope}-${stamp}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return serverError(e);
  }
}
