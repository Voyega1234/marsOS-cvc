import { NextResponse } from "next/server";
import { isCtx, isMissingStorage, requireSd, serverError } from "@/lib/seeding/server";
import { exportRows, postsToCsv } from "@/lib/seeding/csv";
import { loadDraftsForExport } from "@/lib/seeding/lemon8";
import { loadPostsForExport } from "@/lib/seeding/projects";
import type { DraftDTO } from "@/lib/seeding/types";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    const url = new URL(req.url);
    const raw = url.searchParams.get("scope");
    const scope = raw === "all" || raw === "answerable" ? raw : "selected";
    const posts = await loadPostsForExport(ctx.orgId, params.id, scope);
    // New Lemon8 posts follow the replies. Until the owner creates their table, the export carries the replies alone.
    const drafts: DraftDTO[] = await loadDraftsForExport(ctx.orgId, params.id, scope).catch((e) => {
      if (isMissingStorage(e)) return [];
      throw e;
    });
    if (url.searchParams.get("format") === "json") {
      return NextResponse.json({ rows: exportRows(posts, url.origin, drafts) }, { headers: { "Cache-Control": "no-store" } });
    }
    const stamp = new Date().toISOString().slice(0, 10);
    return new Response(postsToCsv(posts, url.origin, drafts), {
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
