/**
 * Local SEO — organisation settings, kept in AppSetting (key/value) so no extra table is needed.
 */
import { prisma } from "@/lib/prisma";
import { thbToUsd } from "@/lib/ai-cost-format";
import { DEFAULT_BUDGET_THB, DEFAULT_GRID_SIZE, DEFAULT_RADIUS_KM, GRID_SIZES, RADIUS_OPTIONS_KM } from "./config";
import type { LsSettingsDTO } from "./types";

const key = (orgId: string) => `local_seo_settings:${orgId}`;
export const CRON_HEARTBEAT_KEY = "local_seo_cron_heartbeat";

export function defaultSettings(): LsSettingsDTO {
  return {
    monthlyBudgetUsd: Math.round(thbToUsd(DEFAULT_BUDGET_THB) * 10000) / 10000,
    defaultGridSize: DEFAULT_GRID_SIZE,
    defaultRadiusKm: DEFAULT_RADIUS_KM,
    defaultMode: "queue",
  };
}

/** Keeps only valid values; anything else falls back to `base`. Pure. */
export function normalizeSettings(raw: unknown, base: LsSettingsDTO = defaultSettings()): LsSettingsDTO {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const budget = typeof r.monthlyBudgetUsd === "number" && Number.isFinite(r.monthlyBudgetUsd) ? r.monthlyBudgetUsd : base.monthlyBudgetUsd;
  const grid = (GRID_SIZES as readonly number[]).includes(r.defaultGridSize as number) ? (r.defaultGridSize as number) : base.defaultGridSize;
  const radius = (RADIUS_OPTIONS_KM as readonly number[]).includes(r.defaultRadiusKm as number) ? (r.defaultRadiusKm as number) : base.defaultRadiusKm;
  const mode = r.defaultMode === "live" || r.defaultMode === "queue" ? r.defaultMode : base.defaultMode;
  return {
    monthlyBudgetUsd: Math.min(10_000, Math.max(0, Math.round(budget * 10000) / 10000)),
    defaultGridSize: grid,
    defaultRadiusKm: radius,
    defaultMode: mode,
  };
}

export async function getSettings(orgId: string): Promise<LsSettingsDTO> {
  const row = await prisma.appSetting.findUnique({ where: { key: key(orgId) } });
  if (!row) return defaultSettings();
  try {
    return normalizeSettings(JSON.parse(row.value));
  } catch {
    return defaultSettings();
  }
}

export async function saveSettings(orgId: string, patch: unknown): Promise<LsSettingsDTO> {
  const next = normalizeSettings(patch, await getSettings(orgId));
  const value = JSON.stringify(next);
  await prisma.appSetting.upsert({ where: { key: key(orgId) }, create: { key: key(orgId), value }, update: { value } });
  return next;
}

export async function touchCronHeartbeat(now: Date): Promise<void> {
  const value = now.toISOString();
  await prisma.appSetting.upsert({ where: { key: CRON_HEARTBEAT_KEY }, create: { key: CRON_HEARTBEAT_KEY, value }, update: { value } });
}

export async function getCronInfo(): Promise<{ ready: boolean; lastTickAt: string | null }> {
  const row = await prisma.appSetting.findUnique({ where: { key: CRON_HEARTBEAT_KEY } });
  return { ready: !!process.env.CRON_SECRET, lastTickAt: row?.value ?? null };
}
