// Which status sends the amount of a sale (see saleId.ts). A row of lt_project_connection of
// type SALE_SETTINGS that stays NOT_CONNECTED, like PROJECT_LOGO: no new table or column. A
// project without the row decides by itself.
import { prisma } from "@/lib/prisma";
import { parseJson, stringifyJson } from "@/lib/line-tracking/json";
import { valueStatusFor, type ValueStatus } from "@/lib/line-tracking/saleId";

export const SALE_SETTINGS_TYPE = "SALE_SETTINGS";

export function parseValueStatusChoice(raw: unknown): ValueStatus | null {
  return raw === "WON" || raw === "PAID" ? raw : null;
}

/** The status staff picked, and the one in effect. */
export async function loadValueStatus(
  projectId: string
): Promise<{ choice: ValueStatus | null; effective: ValueStatus }> {
  const row = await prisma.projectConnection.findUnique({
    where: { projectId_type: { projectId, type: SALE_SETTINGS_TYPE } },
    select: { configJson: true },
  });
  const choice = parseValueStatusChoice(
    parseJson<{ valueStatus?: unknown }>(row?.configJson ?? "{}", {}).valueStatus
  );
  if (choice) return { choice, effective: choice };
  const paid = await prisma.lead.findFirst({ where: { projectId, status: "PAID" }, select: { id: true } });
  return { choice: null, effective: valueStatusFor(null, !!paid) };
}

/** Null goes back to deciding by itself. */
export async function saveValueStatusChoice(projectId: string, choice: ValueStatus | null): Promise<void> {
  const configJson = stringifyJson(choice ? { valueStatus: choice } : {});
  await prisma.projectConnection.upsert({
    where: { projectId_type: { projectId, type: SALE_SETTINGS_TYPE } },
    create: { projectId, type: SALE_SETTINGS_TYPE, status: "NOT_CONNECTED", configJson },
    update: { configJson },
  });
}
