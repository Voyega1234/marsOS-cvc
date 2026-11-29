import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { createPage, createPagesBulk, listPages, pageErrorBody, readPageBody } from "@/lib/website-builder/pages-server";
import type { CreatePageInput } from "@/lib/website-builder/pages-types";

export const dynamic = "force-dynamic";

function fail(e: unknown) {
  const p = pageErrorBody(e);
  return p ? NextResponse.json(p.body, { status: p.status }) : serverError(e);
}

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ pages: await listPages(ctx.orgId, params.id) });
  } catch (e) {
    return fail(e);
  }
}

/** One page: { title, slug, pageType?, isHome?, doc?, seo? }. Several: { pages: [...], mode: "append" | "replace" }. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readPageBody(req);
    if (Array.isArray(body.pages)) {
      const mode = body.mode === "replace" ? "replace" : "append";
      const pages = await createPagesBulk(ctx.orgId, ctx.userId, params.id, body.pages as CreatePageInput[], { mode });
      return NextResponse.json({ pages }, { status: 201 });
    }
    const page = await createPage(ctx.orgId, ctx.userId, params.id, body as unknown as CreatePageInput);
    return NextResponse.json({ page }, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
