/**
 * Local SEO — the cost ledger. Every paid call goes through recordUsage, which writes
 *   1. ls_usage  — the module's own ledger: budget check and the Settings cost panel read it
 *   2. AIJob     — so the spend shows on the AI Cost page under "Local SEO"
 * The monthly budget is for the whole organisation and follows the Bangkok calendar month.
 */
import { prisma } from "@/lib/prisma";
import { logAIJob } from "@/lib/logAIJob";
import { getSettings } from "./settings";
import { bkkDayKey, bkkDayStart, bkkMonthKey, bkkMonthStart } from "./schedule";
import { roundUsd } from "./util";
import type { BudgetDTO, UsageKind } from "./types";

const JOB_TYPE: Record<UsageKind, string> = {
  maps_queue: "LOCAL_SEO_SCAN",
  maps_live: "LOCAL_SEO_SCAN",
  place_search: "LOCAL_SEO_PLACE_SEARCH",
  reviews: "LOCAL_SEO_REVIEWS",
  ai: "LOCAL_SEO_ANALYSIS",
};

export interface UsageInput {
  orgId: string;
  kind: UsageKind;
  /** Number of paid calls (points, searches, review tasks, AI calls). */
  calls: number;
  costUsd: number;
  userId: string;
  locationId?: string | null;
  scanId?: string | null;
  note?: string | null;
  /** AI only. */
  model?: string | null;
  tokens?: number | null;
  /** Set when the call failed; a failed call can still have a cost. */
  error?: string | null;
}

/** Writes one ledger row and one AI Cost row. Never throws: a logging failure must not break a scan that already paid. */
export async function recordUsage(u: UsageInput): Promise<void> {
  const costUsd = roundUsd(Math.max(0, u.costUsd));
  const calls = Math.max(0, Math.round(u.calls));
  if (!calls && !costUsd) return;
  const isAi = u.kind === "ai";
  try {
    await prisma.lsUsage.create({
      data: {
        organizationId: u.orgId,
        kind: u.kind,
        provider: isAi ? "openrouter" : "dataforseo",
        calls,
        costUsd,
        locationId: u.locationId ?? null,
        scanId: u.scanId ?? null,
        userId: u.userId,
        note: u.note?.slice(0, 300) ?? null,
      },
    });
  } catch (e) {
    console.error("[local-seo] could not write ls_usage:", e);
  }
  await logAIJob({
    organizationId: u.orgId,
    projectId: null,
    jobType: JOB_TYPE[u.kind],
    modelProvider: isAi ? "openrouter" : "dataforseo",
    modelName: isAi ? u.model || "unknown" : u.kind === "reviews" ? "google-reviews" : "google-maps",
    status: u.error ? "FAILED" : "SUCCESS",
    tokenUsed: isAi ? u.tokens ?? undefined : undefined,
    estimatedCost: isAi ? costUsd : undefined,
    externalCost: isAi ? 0 : costUsd,
    externalCalls: isAi ? 0 : calls,
    externalApi: isAi ? undefined : "dataforseo",
    errorMessage: u.error ?? undefined,
    createdById: u.userId,
    inputSummary: u.note ?? undefined,
  });
}

/** Spend of the current Bangkok month. */
export async function monthUsedUsd(orgId: string, now: Date = new Date()): Promise<number> {
  const agg = await prisma.lsUsage.aggregate({
    where: { organizationId: orgId, createdAt: { gte: bkkMonthStart(now) } },
    _sum: { costUsd: true },
  });
  return roundUsd(agg._sum.costUsd ?? 0);
}

export function toBudget(budgetUsd: number, usedUsd: number): BudgetDTO {
  return {
    budgetUsd,
    usedUsd,
    remainingUsd: roundUsd(Math.max(0, budgetUsd - usedUsd)),
    usedShare: budgetUsd > 0 ? usedUsd / budgetUsd : 0,
  };
}

export async function budgetState(orgId: string, now: Date = new Date()): Promise<BudgetDTO> {
  const [settings, used] = await Promise.all([getSettings(orgId), monthUsedUsd(orgId, now)]);
  return toBudget(settings.monthlyBudgetUsd, used);
}

export interface UsageBuckets {
  month: { costUsd: number; calls: number };
  byKind: Array<{ kind: UsageKind; calls: number; costUsd: number }>;
  months: Array<{ key: string; costUsd: number; calls: number }>;
  daily: Array<{ key: string; costUsd: number; calls: number }>;
}

/** Pure: groups ledger rows into the Settings cost panel's figures. `days` = length of the daily table. */
export function bucketUsage(
  rows: Array<{ kind: string; calls: number; costUsd: number; createdAt: Date }>,
  now: Date,
  days: number,
): UsageBuckets {
  const monthKey = bkkMonthKey(now);
  const months = Array.from({ length: 6 }, (_, i) => ({ key: bkkMonthKey(bkkMonthStart(now, i - 5)), costUsd: 0, calls: 0 }));
  const daily = Array.from({ length: days }, (_, i) => ({ key: bkkDayKey(bkkDayStart(now, i - (days - 1))), costUsd: 0, calls: 0 }));
  const monthIdx = new Map(months.map((m, i) => [m.key, i]));
  const dayIdx = new Map(daily.map((d, i) => [d.key, i]));
  const kinds = new Map<string, { calls: number; costUsd: number }>();
  const month = { costUsd: 0, calls: 0 };
  for (const r of rows) {
    const mk = bkkMonthKey(r.createdAt);
    const mi = monthIdx.get(mk);
    if (mi != null) {
      months[mi].costUsd += r.costUsd;
      months[mi].calls += r.calls;
    }
    const di = dayIdx.get(bkkDayKey(r.createdAt));
    if (di != null) {
      daily[di].costUsd += r.costUsd;
      daily[di].calls += r.calls;
    }
    if (mk === monthKey) {
      month.costUsd += r.costUsd;
      month.calls += r.calls;
      const k = kinds.get(r.kind) ?? { calls: 0, costUsd: 0 };
      k.calls += r.calls;
      k.costUsd += r.costUsd;
      kinds.set(r.kind, k);
    }
  }
  const round = <T extends { costUsd: number }>(x: T): T => ({ ...x, costUsd: roundUsd(x.costUsd) });
  return {
    month: round(month),
    byKind: Array.from(kinds.entries())
      .map(([kind, v]) => round({ kind: kind as UsageKind, ...v }))
      .sort((a, b) => b.costUsd - a.costUsd),
    months: months.map(round),
    daily: daily.map(round),
  };
}

/** Ledger rows of the last six Bangkok months (enough for every figure on the Settings cost panel). */
export async function loadUsage(orgId: string, days: number, now: Date = new Date()): Promise<UsageBuckets> {
  const d = Math.min(90, Math.max(7, Math.round(days) || 30));
  const since = new Date(Math.min(bkkMonthStart(now, -5).getTime(), bkkDayStart(now, -(d - 1)).getTime()));
  const rows = await prisma.lsUsage.findMany({
    where: { organizationId: orgId, createdAt: { gte: since } },
    select: { kind: true, calls: true, costUsd: true, createdAt: true },
  });
  return bucketUsage(rows, now, d);
}
