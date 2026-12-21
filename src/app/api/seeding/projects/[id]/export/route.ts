import { isCtx, requireSd, serverError } from "@/lib/seeding/server";
import { postsToCsv } from "@/lib/seeding/csv";
import { loadPostsForExport } from "@/lib/seeding/projects";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    const raw = new URL(req.url).searchParams.get("scope");
    const scope = raw === "all" || raw === "answerable" ? raw : "selected";
    const posts = await loadPostsForExport(ctx.orgId, params.id, scope);
    const stamp = new Date().toISOString().slice(0, 10);
    return new Response(postsToCsv(posts), {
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
