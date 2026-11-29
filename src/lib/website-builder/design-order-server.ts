/**
 * Design Library order: sets the source date and the Trending / Popular ranks of library rows (from order.csv),
 * matched by Refero style_id. Imports nothing from @/lib/auth, so scripts and tests need no session.
 * Every query filters by organizationId.
 *
 * Each item is handled on its own: a bad item is reported and never fails the batch. A field an item leaves out
 * stays as it is.
 */
import { prisma } from "@/lib/prisma";
import { STYLE_ID_RE } from "./design-library-server";
import {
  DESIGN_ORDER_RANK_MAX,
  normalizeDesignOrderDate,
  type DesignOrderItem,
  type DesignOrderItemResult,
  type DesignOrderResult,
} from "./design-library-types";
import { WbError } from "./util";

interface Valid {
  styleId: string;
  createdAt?: Date;
  trendingRank?: number;
  popularRank?: number;
}

function failed(styleId: string, reason: string): DesignOrderItemResult {
  return { styleId, outcome: "failed", reason };
}

function validRank(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= DESIGN_ORDER_RANK_MAX;
}

/** The checked item, or a short Thai reason. */
function validate(raw: unknown): { ok: Valid } | { error: string } {
  if (!raw || typeof raw !== "object") return { error: "รูปแบบรายการไม่ถูกต้อง" };
  const it = raw as DesignOrderItem;
  if (typeof it.styleId !== "string" || !STYLE_ID_RE.test(it.styleId)) return { error: "style_id ไม่ถูกต้อง" };
  const out: Valid = { styleId: it.styleId };
  if (it.createdAt !== undefined && it.createdAt !== null) {
    const iso = typeof it.createdAt === "string" ? normalizeDesignOrderDate(it.createdAt) : null;
    if (!iso) return { error: "created_at ไม่ถูกต้อง (ต้องเป็นวันที่แบบ ISO ตั้งแต่ปี 2000 และไม่เกินพรุ่งนี้)" };
    out.createdAt = new Date(iso);
  }
  if (it.trendingRank !== undefined && it.trendingRank !== null) {
    if (!validRank(it.trendingRank)) return { error: `trending_rank ต้องเป็นจำนวนเต็ม 1 ถึง ${DESIGN_ORDER_RANK_MAX}` };
    out.trendingRank = it.trendingRank;
  }
  if (it.popularRank !== undefined && it.popularRank !== null) {
    if (!validRank(it.popularRank)) return { error: `popular_rank ต้องเป็นจำนวนเต็ม 1 ถึง ${DESIGN_ORDER_RANK_MAX}` };
    out.popularRank = it.popularRank;
  }
  if (out.createdAt === undefined && out.trendingRank === undefined && out.popularRank === undefined) {
    return { error: "ไม่มีค่าที่จะตั้ง (created_at, trending_rank, popular_rank)" };
  }
  return { ok: out };
}

/** Sets the date and ranks of each refero row named by `styleId`. One failed item never fails the batch. */
export async function importDesignOrder(orgId: string, items: DesignOrderItem[]): Promise<DesignOrderResult> {
  if (!Array.isArray(items)) throw new WbError("รูปแบบข้อมูลไม่ถูกต้อง", 400);
  const outcomes = new Map<number, DesignOrderItemResult>();
  const valid: { index: number; item: Valid }[] = [];
  const seen = new Set<string>();

  items.forEach((raw, index) => {
    const label = typeof (raw as DesignOrderItem | null)?.styleId === "string" ? (raw as DesignOrderItem).styleId.slice(0, 80) : "";
    const checked = validate(raw);
    if ("error" in checked) {
      outcomes.set(index, failed(label, checked.error));
      return;
    }
    if (seen.has(checked.ok.styleId)) {
      outcomes.set(index, failed(label, "style_id ซ้ำในชุดเดียวกัน (ใช้รายการแรก)"));
      return;
    }
    seen.add(checked.ok.styleId);
    valid.push({ index, item: checked.ok });
  });

  if (valid.length > 0) {
    const rows = await prisma.wbDesignLibrary.findMany({
      where: { organizationId: orgId, source: "refero", externalId: { in: valid.map((v) => v.item.styleId) } },
      select: { id: true, externalId: true, sourceCreatedAt: true, sourceTrendingRank: true, sourcePopularRank: true },
    });
    const byId = new Map(rows.map((r) => [r.externalId, r]));
    const updates: ReturnType<typeof prisma.wbDesignLibrary.updateMany>[] = [];
    const updated: number[] = [];
    for (const { index, item } of valid) {
      const row = byId.get(item.styleId);
      if (!row) {
        outcomes.set(index, failed(item.styleId, "ไม่พบรายการที่ตรงกับ style_id นี้"));
        continue;
      }
      const data: { sourceCreatedAt?: Date; sourceTrendingRank?: number; sourcePopularRank?: number } = {};
      if (item.createdAt && row.sourceCreatedAt?.getTime() !== item.createdAt.getTime()) data.sourceCreatedAt = item.createdAt;
      if (item.trendingRank !== undefined && row.sourceTrendingRank !== item.trendingRank) data.sourceTrendingRank = item.trendingRank;
      if (item.popularRank !== undefined && row.sourcePopularRank !== item.popularRank) data.sourcePopularRank = item.popularRank;
      if (Object.keys(data).length === 0) {
        outcomes.set(index, { styleId: item.styleId, outcome: "unchanged" });
        continue;
      }
      updates.push(prisma.wbDesignLibrary.updateMany({ where: { id: row.id, organizationId: orgId }, data }));
      updated.push(index);
    }
    if (updates.length > 0) {
      try {
        await prisma.$transaction(updates);
        for (const index of updated) outcomes.set(index, { styleId: valid.find((v) => v.index === index)!.item.styleId, outcome: "set" });
      } catch (e) {
        console.error("[website-builder] design order update failed:", (e as { code?: unknown } | null)?.code ?? "error");
        for (const index of updated) {
          outcomes.set(index, failed(valid.find((v) => v.index === index)!.item.styleId, "บันทึกลำดับไม่สำเร็จ"));
        }
      }
    }
  }

  const result: DesignOrderResult = { set: 0, unchanged: 0, failed: 0, results: [] };
  for (let i = 0; i < items.length; i++) {
    const out = outcomes.get(i) as DesignOrderItemResult;
    result[out.outcome]++;
    result.results.push(out);
  }
  return result;
}
