import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { deletePage, getPage, pageErrorBody, readPageBody, updatePageMeta } from "@/lib/website-builder/pages-server";
import type { UpdatePageMetaInput } from "@/lib/website-builder/pages-types";

export const dynamic = "force-dynamic";

function fail(e: unknown) {
  const p = pageErrorBody(e);
  return p ? NextResponse.json(p.body, { status: p.status }) : serverError(e);
}

export async function GET(_req: NextRequest, { params }: { params: { pageId: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const found = await getPage(ctx.orgId, params.pageId);
    if (!found) return NextResponse.json({ error: "ไม่พบหน้า" }, { status: 404 });
    return NextResponse.json(found);
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(req: NextRequest, { params }: { params: { pageId: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readPageBody(req);
    const page = await updatePageMeta(ctx.orgId, params.pageId, body as UpdatePageMetaInput);
    return NextResponse.json({ page });
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { pageId: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    await deletePage(ctx.orgId, params.pageId);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
