// How the sales of one lead are told apart. The lead row describes its latest sale
// (purchaseId, purchasedAt, value). A further sale to the same person gets the same order
// id with a number at the end, so nothing changes for the first sale: every id already sent
// to an ad platform stays exactly as it was, and a retry of it is still recognised.

const SALE_SUFFIX = /_s(\d+)$/;

/** Order id of a lead's first sale. */
export function firstSaleId(leadId: string): string {
  return `ord_${leadId.slice(-8)}`;
}

/** 1 for the first sale, 2 for the second, and so on. */
export function saleNumber(purchaseId: string | null | undefined): number {
  const n = Number(SALE_SUFFIX.exec(purchaseId ?? "")?.[1] ?? 1);
  return Number.isSafeInteger(n) && n > 1 ? n : 1;
}

/** Order id of the sale that follows `purchaseId`. */
export function nextSaleId(purchaseId: string | null | undefined, leadId: string): string {
  const current = purchaseId || firstSaleId(leadId);
  return `${current.replace(SALE_SUFFIX, "")}_s${saleNumber(current) + 1}`;
}

/** Order id of the first sale in the same series. */
export function baseSaleId(purchaseId: string): string {
  return purchaseId.replace(SALE_SUFFIX, "");
}

/** What a sender adds to an event id. Empty for the first sale. */
export function saleSuffix(lead: { purchaseId: string | null }): string {
  const n = saleNumber(lead.purchaseId);
  return n > 1 ? `.s${n}` : "";
}

/** The purchase statuses: a lead there has bought. */
export type ValueStatus = "WON" | "PAID";

/**
 * Which status sends the amount of a sale. WON and PAID are two steps of one sale, so only
 * one of them may carry the money. Without a choice by staff it is PAID, the event the ad
 * platforms and GA4 count as revenue, except in a project that never uses PAID.
 */
export function valueStatusFor(choice: string | null | undefined, projectUsesPaid: boolean): ValueStatus {
  if (choice === "WON" || choice === "PAID") return choice;
  return projectUsesPaid ? "PAID" : "WON";
}

export type SaleEvent = { platform: string; eventName: string; status: string; eventValue: number };

/**
 * Value for a purchase event on one platform, so that the money of a sale goes out once.
 * `otherEventName` is the name of the other purchase status there, null when that status
 * sends nothing to the platform. `saleEvents` are the events of the same sale.
 */
export function purchaseEventValue(input: {
  status: ValueStatus;
  valueStatus: ValueStatus;
  value: number;
  platform: string;
  otherEventName: string | null;
  saleEvents: readonly SaleEvent[];
}): number {
  const { status, valueStatus, value, platform, otherEventName, saleEvents } = input;
  if (otherEventName === null) return value;
  const other = saleEvents.filter(
    (e) => e.platform === platform && e.eventName === otherEventName && e.eventValue > 0
  );
  if (status === "WON") {
    // PAID follows and brings the money, or the lead was already there and stepped back.
    return valueStatus === "PAID" || other.some((e) => e.status !== "SKIPPED") ? 0 : value;
  }
  // PAID is the end of the sale: it takes the money unless WON already delivered it. A WON
  // event still waiting gives its amount up (see queueEvents).
  return other.some((e) => e.status === "SENT") ? 0 : value;
}
