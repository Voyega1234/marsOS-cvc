// Which funnel stages a lead has reached. Shared by the dashboard funnel, the channel
// table and the Looker feed so the three can never disagree.

// Funnel stages are CUMULATIVE — a lead sitting in WON has already passed
// contacted/qualified/quoted, so each stage is the set of statuses at or beyond it.
export const PURCHASED: readonly string[] = ["WON", "PAID"];
export const REACHED_BOOKED: readonly string[] = ["BOOKED", ...PURCHASED];
export const REACHED_QUOTED: readonly string[] = ["QUOTED", ...REACHED_BOOKED];
export const REACHED_QUALIFIED: readonly string[] = ["QUALIFIED", ...REACHED_QUOTED];
export const REACHED_CONTACTED: readonly string[] = ["CONTACTED", ...REACHED_QUALIFIED];

export type StagesReached = {
  contacted: boolean;
  qualified: boolean;
  quoted: boolean;
  booked: boolean;
  purchased: boolean;
};

/**
 * `history` (every status the lead was ever moved to) counts only for a lead that is LOST
 * now: it did get that far before it was lost. For any other lead a step back, say WON to
 * CONTACTED, is staff correcting a mistake, so the current status alone decides.
 * A LOST lead is never a purchase, whatever its history says.
 */
export function stagesReached(status: string, history: readonly string[] = []): StagesReached {
  const statuses = status === "LOST" ? [status, ...history] : [status];
  const reached = (stage: readonly string[]) => statuses.some((s) => stage.includes(s));
  return {
    contacted: reached(REACHED_CONTACTED),
    qualified: reached(REACHED_QUALIFIED),
    quoted: reached(REACHED_QUOTED),
    booked: reached(REACHED_BOOKED),
    purchased: PURCHASED.includes(status),
  };
}

/**
 * `part` as a percentage of `whole`, or null when it would mislead: nothing to divide by,
 * or more than 100% (people can add LINE without ever going through the website).
 */
export function conversionPercent(part: number, whole: number): number | null {
  if (!(whole > 0) || part > whole) return null;
  return (part / whole) * 100;
}
