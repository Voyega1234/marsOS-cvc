import { NextResponse } from "next/server";
import { hasDfsCreds } from "@/lib/dfsClient";
import { LS_COST } from "@/lib/local-seo/config";
import { searchPlaces } from "@/lib/local-seo/dfs-maps";
import { isCtx, LsError, readBody, requireLs, serverError, str } from "@/lib/local-seo/server";
import { budgetState, recordUsage } from "@/lib/local-seo/usage";
import type { PlaceCandidateDTO, PlaceSearchResponse } from "@/lib/local-seo/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const ctx = await requireLs();
  if (!isCtx(ctx)) return ctx;
  try {
    const query = str((await readBody(req)).query, 500);
    if (query.length < 2 || query.length > 120) throw new LsError("พิมพ์ชื่อร้าน 2–120 ตัวอักษร", 400, "bad_query");
    if (!hasDfsCreds()) throw new LsError("เซิร์ฟเวอร์นี้ยังไม่ได้ตั้งค่า DataForSEO", 503, "provider_missing");
    const budget = await budgetState(ctx.orgId);
    if (budget.remainingUsd < LS_COST.placeSearch) throw new LsError("งบ Local SEO ของเดือนนี้เต็มแล้ว", 402, "budget_exceeded");

    let found: Awaited<ReturnType<typeof searchPlaces>>;
    try {
      found = await searchPlaces(query, "th");
    } catch (e) {
      const billed = (e as { billedCost?: unknown } | null)?.billedCost;
      const costUsd = typeof billed === "number" && Number.isFinite(billed) ? billed : 0;
      await recordUsage({
        orgId: ctx.orgId,
        kind: "place_search",
        calls: costUsd > 0 ? 1 : 0,
        costUsd,
        userId: ctx.userId,
        note: "place search",
        error: e instanceof Error ? e.message : "place search failed",
      });
      console.error("[local-seo] place search failed:", e instanceof Error ? e.message : e);
      return NextResponse.json({ error: "ค้นหาร้านไม่สำเร็จ ลองใหม่อีกครั้ง", code: "provider_error" }, { status: 502 });
    }

    await recordUsage({ orgId: ctx.orgId, kind: "place_search", calls: 1, costUsd: found.costUsd, userId: ctx.userId, note: "place search" });

    const candidates: PlaceCandidateDTO[] = [];
    const seen = new Set<string>();
    for (const i of found.items) {
      if (!i.placeId || seen.has(i.placeId)) continue;
      if (i.lat == null || i.lng == null || !Number.isFinite(i.lat) || !Number.isFinite(i.lng)) continue;
      seen.add(i.placeId);
      candidates.push({
        placeId: i.placeId,
        cid: i.cid,
        title: i.title,
        address: i.address,
        lat: i.lat,
        lng: i.lng,
        category: i.category,
        rating: i.rating,
        votesCount: i.votesCount,
        phone: i.phone,
        domain: i.domain,
        url: i.url,
      });
      if (candidates.length >= 10) break;
    }
    const out: PlaceSearchResponse = { candidates, costUsd: found.costUsd };
    return NextResponse.json(out);
  } catch (e) {
    return serverError(e);
  }
}
