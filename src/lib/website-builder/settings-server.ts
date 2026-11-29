/** Module settings: one typed object stored as rows in wb_settings. Every function takes the organization id first. */
import { prisma } from "@/lib/prisma";
import { DEFAULT_SETTINGS, PROJECT_LANGUAGES, statusOf, type WbSettings } from "./types";
import { WbError } from "./util";

const KEYS = ["defaultLanguage", "previewLinkDays", "maxHomepageVariants", "autosaveSeconds"] as const;

function int(raw: string | undefined, min: number, max: number, fallback: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

export async function getSettings(orgId: string): Promise<WbSettings> {
  const rows = await prisma.wbSetting.findMany({ where: { organizationId: orgId, key: { in: [...KEYS] } } });
  const m = new Map(rows.map((r) => [r.key, r.value]));
  return {
    defaultLanguage: statusOf(PROJECT_LANGUAGES, m.get("defaultLanguage") ?? "", DEFAULT_SETTINGS.defaultLanguage),
    previewLinkDays: int(m.get("previewLinkDays"), 1, 90, DEFAULT_SETTINGS.previewLinkDays),
    maxHomepageVariants: int(m.get("maxHomepageVariants"), 1, 3, DEFAULT_SETTINGS.maxHomepageVariants),
    autosaveSeconds: int(m.get("autosaveSeconds"), 5, 120, DEFAULT_SETTINGS.autosaveSeconds),
  };
}

/** Admin only. `value` has been through readSettingsInput already. */
export async function putSettings(orgId: string, isAdmin: boolean, value: WbSettings): Promise<WbSettings> {
  if (!isAdmin) throw new WbError("เฉพาะผู้ดูแลระบบเท่านั้นที่แก้ตั้งค่าได้", 403);
  await prisma.$transaction(
    KEYS.map((key) =>
      prisma.wbSetting.upsert({
        where: { organizationId_key: { organizationId: orgId, key } },
        create: { organizationId: orgId, key, value: String(value[key]) },
        update: { value: String(value[key]) },
      }),
    ),
  );
  return getSettings(orgId);
}
