import { AD_CONNECTION_TYPES, CONNECTION_TYPES } from "./enums";

const AD_OR_ANALYTICS: readonly string[] = ["GA4", ...AD_CONNECTION_TYPES];

/**
 * How far a project is through its own setup. A project needs LINE, every connector it has
 * started to set up (any status but NOT_CONNECTED), and at least one ad or analytics
 * platform. Counting all connector types would leave every project short of 100%.
 * Rows that are not connectors (logo, chat insights, Overview view) are never counted.
 */
export function setupProgress(connections: { type: string; status: string }[]) {
  const connectors = connections.filter((c) => (CONNECTION_TYPES as readonly string[]).includes(c.type));
  const needed = new Set<string>(["LINE"]);
  for (const c of connectors) if (c.status !== "NOT_CONNECTED") needed.add(c.type);
  const hasPlatform = Array.from(needed).some((type) => AD_OR_ANALYTICS.includes(type));
  // No platform started yet: one is still owed, without saying which.
  const total = needed.size + (hasPlatform ? 0 : 1);
  const done = connectors.filter((c) => needed.has(c.type) && c.status === "CONNECTED").length;
  return { done, total, percent: Math.round((done / total) * 100) };
}
