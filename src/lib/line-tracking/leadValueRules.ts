// When an amount read from a slip or a sales document may replace the value of a lead.
// Every read amount is still kept in the lead's history; these rules only protect the
// number that reports and ad platforms use.
import type { LeadStatus } from "@/lib/line-tracking/enums";

export type SlipValueInput = {
  status: LeadStatus | string;
  value: number;
  /** Amount of the slip read before this one. */
  slipAmount: number | null;
  /** The project's default value for a new lead. */
  defaultValue: number;
  /** The current value was read from a quotation, invoice or receipt. */
  valueFromDocument: boolean;
};

/**
 * True when the amount of a new payment slip becomes the value of the lead.
 *
 * Open lead: yes, unless a person typed the value. The project's default, an earlier slip
 * and a sales document are automatic values, so real payment replaces them.
 *
 * WON: the value may already have gone to the ad platforms, so only a placeholder is
 * replaced, or a smaller slip (a deposit followed by the balance).
 *
 * PAID: the sale is finished. A later slip is another payment and only fills an empty value.
 */
export function slipSetsValue(lead: SlipValueInput, amount: number): boolean {
  if (lead.value === 0) return true;
  if (lead.status === "PAID") return false;
  const fromSlip = lead.value === lead.slipAmount;
  if (lead.status === "WON") return lead.value === lead.defaultValue || (fromSlip && amount > lead.value);
  return lead.value === lead.defaultValue || fromSlip || lead.valueFromDocument;
}

/**
 * True when the amount of a sales document may become the value of the lead. In a project
 * where the document itself records the purchase, it still sets the value of a WON lead,
 * because the same document then moves that lead to PAID.
 */
export function documentMaySetValue(status: LeadStatus | string, documentIsPurchase: boolean): boolean {
  return status !== "PAID" && (status !== "WON" || documentIsPurchase);
}

/**
 * Extra text for the note about a slip or document that reaches an already closed lead with
 * another amount. It may be a further sale, and only a person can tell, so the note names
 * the button. Empty when there is nothing to point out.
 */
export function repeatSaleHint(status: string, leadValue: number, amount: number | null | undefined): string {
  if (status !== "WON" && status !== "PAID") return "";
  if (!amount || amount <= 0 || amount === leadValue) return "";
  return " · ถ้าเป็นการซื้อครั้งใหม่ ให้กด “บันทึกการขายซ้ำ” ที่ Lead นี้";
}
