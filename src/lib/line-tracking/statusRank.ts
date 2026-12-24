// How far along the sales path each status is, and which moves a spreadsheet may make.
// A sheet is often stale, so it must never pull a lead backwards on its own.
import type { LeadStatus } from "@/lib/line-tracking/enums";

export const STATUS_RANK: Record<LeadStatus, number> = {
  LOST: -1, NEW: 0, CONTACTED: 1, QUALIFIED: 2, QUOTED: 3, BOOKED: 4, WON: 5, PAID: 6,
};

/**
 * Forward moves only. LOST only while nothing has been booked yet; a LOST lead may come
 * back to any status. WON and PAID are therefore never lowered.
 */
export function isSheetMoveAllowed(from: LeadStatus, to: LeadStatus): boolean {
  if (from === to) return false;
  if (from === "LOST") return true;
  if (to === "LOST") return STATUS_RANK[from] < STATUS_RANK.BOOKED;
  return STATUS_RANK[to] > STATUS_RANK[from];
}
