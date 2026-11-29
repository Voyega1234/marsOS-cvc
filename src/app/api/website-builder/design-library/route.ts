import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { createManualDesign, listDesigns } from "@/lib/website-builder/design-library-server";
import type { DesignLibrarySort, DesignTheme } from "@/lib/website-builder/design-library-types";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const sp = req.nextUrl.searchParams;
    const result = await listDesigns(ctx.orgId, {
      q: sp.get("q") ?? undefined,
      sort: (sp.get("sort") ?? undefined) as DesignLibrarySort | undefined,
      page: Number(sp.get("page")) || 1,
      category: sp.get("category") ?? undefined,
      theme: (sp.get("theme") ?? undefined) as DesignTheme | undefined,
    });
    return NextResponse.json(result);
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const b = await req.json().catch(() => null);
    if (!b || typeof b !== "object") return NextResponse.json({ error: "รูปแบบข้อมูลไม่ถูกต้อง" }, { status: 400 });
    const created = await createManualDesign(ctx.orgId, ctx.userId, {
      name: b.name,
      category: b.category,
      description: b.description,
      sourceUrl: b.sourceUrl,
      usageRights: b.usageRights,
      usageNotes: b.usageNotes,
      designMd: b.designMd,
    });
    return NextResponse.json(created, { status: 201 });
  } catch (e) {
    return serverError(e);
  }
}
