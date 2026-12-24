// Earlier sales of a lead that bought more than once. The lead row holds the latest sale;
// when a further sale is recorded the one before it moves here. Kept as rows of the lead
// change log (field "sale") so no new table is needed. The change-log page leaves them out.
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { baseSaleId, saleNumber } from "@/lib/line-tracking/saleId";
import { PURCHASED } from "@/lib/line-tracking/funnelStages";

export const ARCHIVED_SALE_FIELD = "sale";

export type ArchivedSale = { leadId: string; purchaseId: string; value: number; soldAt: Date };

type SaleRow = { leadId: string; oldValue: string | null; newValue: string | null; createdAt: Date };

function toSale(row: SaleRow): ArchivedSale {
  const value = Number(row.newValue ?? 0);
  return {
    leadId: row.leadId,
    purchaseId: row.oldValue ?? "",
    value: Number.isFinite(value) ? value : 0,
    soldAt: row.createdAt,
  };
}

/** The row that keeps one finished sale. `createdAt` is the day of that sale. */
export function archivedSaleData(
  projectId: string,
  sale: ArchivedSale,
  actor: string
): Prisma.LtLeadChangeUncheckedCreateInput {
  return {
    projectId,
    leadId: sale.leadId,
    field: ARCHIVED_SALE_FIELD,
    oldValue: sale.purchaseId,
    newValue: String(sale.value),
    actorType: "staff",
    actor,
    createdAt: sale.soldAt,
  };
}

/** Earlier sales of a project, by the day of the sale. Both ends are optional. */
export async function listArchivedSales(
  projectId: string,
  soldAt?: Prisma.DateTimeFilter
): Promise<ArchivedSale[]> {
  const rows = await prisma.ltLeadChange.findMany({
    where: { projectId, field: ARCHIVED_SALE_FIELD, ...(soldAt ? { createdAt: soldAt } : {}) },
    select: { leadId: true, oldValue: true, newValue: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  return rows.map(toSale);
}

/** One closed sale. `soldAt` is the day of the sale, not the day the lead came in. */
export type Sale = { channelGroup: string | null; clickId: string | null; value: number; soldAt: Date };

/**
 * Every closed sale by the day of the sale: the latest sale of each lead that is closed now,
 * and the earlier sales of customers who bought again. This is the one source of revenue for
 * the dashboard, the reports and the Looker feed. A closed lead without a sale date (closed
 * before the date was kept) counts on the day the lead came in.
 */
export async function listSales(projectId: string, soldAt?: Prisma.DateTimeFilter): Promise<Sale[]> {
  const [leads, archived] = await Promise.all([
    prisma.lead.findMany({
      where: {
        projectId,
        status: { in: [...PURCHASED] },
        ...(soldAt ? { OR: [{ purchasedAt: soldAt }, { purchasedAt: null, createdAt: soldAt }] } : {}),
      },
      select: { channelGroup: true, clickId: true, value: true, purchasedAt: true, createdAt: true },
    }),
    listArchivedSales(projectId, soldAt),
  ]);
  const sales: Sale[] = leads.map((l) => ({
    channelGroup: l.channelGroup,
    clickId: l.clickId,
    value: l.value ?? 0,
    soldAt: l.purchasedAt ?? l.createdAt,
  }));
  if (archived.length === 0) return sales;

  // The change log has no relation to the lead, so the channel and the click come from a second read.
  const owners = await prisma.lead.findMany({
    where: { projectId, id: { in: Array.from(new Set(archived.map((s) => s.leadId))) } },
    select: { id: true, channelGroup: true, clickId: true },
  });
  const ownerOf = new Map(owners.map((l) => [l.id, l]));
  for (const s of archived) {
    // A deleted lead takes its earlier sales with it, as it does for its latest sale.
    const owner = ownerOf.get(s.leadId);
    if (!owner) continue;
    sales.push({ channelGroup: owner.channelGroup, clickId: owner.clickId, value: s.value, soldAt: s.soldAt });
  }
  return sales;
}

/** Total value of a list of sales. */
export function sumSales(sales: readonly { value: number }[]): number {
  return sales.reduce((n, s) => n + s.value, 0);
}

/**
 * The order id an event belongs to. An event of an earlier sale that is sent again after a
 * further sale was recorded must keep the earlier order id, or the platform counts it twice.
 */
export async function saleIdForEvent(
  lead: { id: string; purchaseId: string | null; purchasedAt: Date | null },
  eventCreatedAt: Date
): Promise<string | null> {
  if (!lead.purchaseId || !lead.purchasedAt || saleNumber(lead.purchaseId) === 1) return lead.purchaseId;
  if (eventCreatedAt >= lead.purchasedAt) return lead.purchaseId;
  const earlier = await prisma.ltLeadChange.findFirst({
    where: { leadId: lead.id, field: ARCHIVED_SALE_FIELD, createdAt: { lte: eventCreatedAt } },
    orderBy: { createdAt: "desc" },
    select: { oldValue: true },
  });
  return earlier?.oldValue || baseSaleId(lead.purchaseId);
}
