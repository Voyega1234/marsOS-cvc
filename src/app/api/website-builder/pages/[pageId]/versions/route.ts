import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { listVersions, pageErrorBody, readPageBody, saveVersion } from "@/lib/website-builder/pages-server";
import type { SaveVersionInput } from "@/lib/website-builder/pages-types";

export const dynamic = "force-dynamic";

function fail(e: unknown) {
  const p = pageErrorBody(e);
  return p ? NextResponse.json(p.body, { status: p.status }) : serverError(e);
}

export async function GET(_req: NextRequest, { params }: { params: { pageId: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ versions: await listVersions(ctx.orgId, params.pageId) });
  } catch (e) {
    return fail(e);
  }
}

/** Body (optional): { label?, reason? }. */
export async function POST(req: NextRequest, { params }: { params: { pageId: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readPageBody(req, { allowEmpty: true });
    const version = await saveVersion(ctx.orgId, ctx.userId, params.pageId, body as SaveVersionInput);
    return NextResponse.json({ version }, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
