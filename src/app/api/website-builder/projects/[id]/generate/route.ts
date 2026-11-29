import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { pageErrorBody, readPageBody } from "@/lib/website-builder/pages-server";
import { generateProjectSite, planGeneration } from "@/lib/website-builder/generate-server";
import { LAYOUT_FAMILIES, type LayoutFamily } from "@/lib/website-builder/generate";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function fail(e: unknown) {
  const p = pageErrorBody(e);
  return p ? NextResponse.json(p.body, { status: p.status }) : serverError(e);
}

const bad = (msg: string) => NextResponse.json({ error: msg }, { status: 400 });

/** What the dialog shows before the user confirms. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ plan: await planGeneration(ctx.orgId, params.id) });
  } catch (e) {
    return fail(e);
  }
}

/** { layout?, mode: "append" | "replace", confirm?: "REPLACE", imageAssetIds?: string[] }. Replace needs confirm === "REPLACE". */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readPageBody(req, { allowEmpty: true });
    const mode = body.mode;
    if (mode !== undefined && mode !== "append" && mode !== "replace") return bad("โหมดการสร้างหน้าไม่ถูกต้อง");
    if (mode === "replace" && body.confirm !== "REPLACE") return bad("การแทนที่ทุกหน้าต้องพิมพ์ REPLACE เพื่อยืนยัน");
    let layout: LayoutFamily | undefined;
    if (body.layout !== undefined && body.layout !== null && body.layout !== "") {
      if (typeof body.layout !== "string" || !(LAYOUT_FAMILIES as readonly string[]).includes(body.layout)) return bad("รูปแบบเลย์เอาต์ไม่ถูกต้อง");
      layout = body.layout as LayoutFamily;
    }
    let imageAssetIds: string[] | undefined;
    if (body.imageAssetIds !== undefined) {
      if (!Array.isArray(body.imageAssetIds) || body.imageAssetIds.some((x) => typeof x !== "string")) return bad("รายการรูปไม่ถูกต้อง");
      imageAssetIds = body.imageAssetIds as string[];
    }
    const out = await generateProjectSite(ctx.orgId, ctx.userId, params.id, { layout, mode, imageAssetIds });
    return NextResponse.json(out, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
