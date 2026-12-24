import { prisma } from "@/lib/prisma";
import type { SheetConfig } from "@/lib/line-tracking/connectors";
import { isRealMode } from "@/lib/line-tracking/connectors";
import { recordLeadChanges } from "@/lib/line-tracking/leadChangeLog";
import { getEffectiveConfig } from "./connectionStore";
import { getGoogleAccessToken, SHEETS_SCOPE } from "./googleAuth";
import { changeLeadStatus } from "./leadService";
import { decideSheetRow, readSheetStatusRows } from "./sheetPullPlan";
import type { Lead } from "@prisma/client";

// Column order pushed to / read from the sheet (header row).
export const SHEET_COLUMNS = [
  "lead_id",
  "created_at",
  "project_name",
  "line_display_name",
  "source",
  "campaign",
  "adset",
  "content",
  "keyword",
  "status",
  "value",
  "currency",
  "sales_owner",
  "purchase_id",
  "conversion_state",
  "last_sync_at",
] as const;

function leadToRow(lead: Lead, projectName: string): string[] {
  const now = new Date().toISOString();
  return [
    lead.id,
    lead.createdAt.toISOString(),
    projectName,
    lead.displayName ?? "",
    lead.source ?? "",
    lead.campaign ?? "",
    lead.adset ?? "",
    lead.content ?? "",
    lead.keyword ?? "",
    lead.status,
    String(lead.value),
    lead.currency,
    lead.salesOwner ?? "",
    lead.purchaseId ?? "",
    lead.conversionState,
    now,
  ];
}

export interface SheetSyncResult {
  ok: boolean;
  mock: boolean;
  direction: "PUSH" | "PULL";
  details: string;
  error?: string;
  updated?: number;
  /** Pull only: rows left alone because they would lower the lead. */
  skippedBackward?: number;
  notFound?: number;
  invalid?: number;
}

/** A hung Google call must not hold the request (or the push lock) open. */
const GOOGLE_TIMEOUT_MS = 15_000;

function tabRange(config: SheetConfig, range = "A:P"): string {
  const tab = config.tabName || "Leads";
  return `${encodeURIComponent(tab)}!${range}`;
}

async function sheetsGet(config: SheetConfig, token: string): Promise<string[][]> {
  const url =
    `https://sheets.googleapis.com/v4/spreadsheets/${config.sheetId}` +
    `/values/${tabRange(config)}`;
  const res = await fetch(url, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Sheets GET ${res.status}: ${await res.text()}`);
  const json = (await res.json()) as { values?: string[][] };
  return json.values ?? [];
}

async function sheetsAppend(config: SheetConfig, token: string, rows: string[][]) {
  const url =
    `https://sheets.googleapis.com/v4/spreadsheets/${config.sheetId}` +
    `/values/${tabRange(config)}:append?valueInputOption=RAW`;
  const res = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ values: rows }),
    signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Sheets append ${res.status}: ${await res.text()}`);
}

async function log(
  projectId: string,
  r: SheetSyncResult
) {
  await prisma.sheetSyncLog.create({
    data: {
      projectId,
      direction: r.direction,
      status: r.ok ? "SUCCESS" : "FAILED",
      details: r.details,
      errorMessage: r.error,
    },
  });
}

/** PUSH: append new leads to the sheet (skip lead_ids already present). */
export async function pushLeads(projectId: string): Promise<SheetSyncResult> {
  const config = await getEffectiveConfig<SheetConfig>(projectId, "GOOGLE_SHEET");
  const project = await prisma.ltProject.findUniqueOrThrow({ where: { id: projectId } });

  const real = isRealMode("GOOGLE_SHEET", config as Record<string, unknown>);

  if (!real) {
    const count = await prisma.lead.count({ where: { projectId } });
    const result: SheetSyncResult = {
      ok: true,
      mock: true,
      direction: "PUSH",
      details: `โหมด Mock: จะส่ง ${count} Lead เข้าชีท (ยังไม่มี credentials)`,
      updated: count,
    };
    await log(projectId, result);
    return result;
  }

  try {
    const token = await getGoogleAccessToken(config.serviceAccountJson!, SHEETS_SCOPE);
    // One push per project at a time: two that both read the sheet before either wrote
    // would append the same leads (and the header) twice. The lock is transaction scoped
    // because pooled connections make session locks unsafe. Only `tx` may query inside.
    const { added, existing } = await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sheet-push:${projectId}`}))`;
        const leads = await tx.lead.findMany({ where: { projectId }, orderBy: { createdAt: "asc" } });
        const sheet = await sheetsGet(config, token);
        const existingIds = new Set(sheet.slice(1).map((row) => row[0]));
        const newRows = leads
          .filter((l) => !existingIds.has(l.id))
          .map((l) => leadToRow(l, project.name));
        // Header and rows go in one append, so a failure cannot leave the header alone.
        const payload = sheet.length === 0 ? [[...SHEET_COLUMNS], ...newRows] : newRows;
        if (payload.length > 0) await sheetsAppend(config, token, payload);
        return { added: newRows.length, existing: leads.length - newRows.length };
      },
      // Long enough to wait for one running push and then do our own Google calls.
      { maxWait: 10_000, timeout: 90_000 },
    );

    const result: SheetSyncResult = {
      ok: true,
      mock: false,
      direction: "PUSH",
      details: `เพิ่ม ${added} Lead ใหม่เข้าชีท (ข้าม ${existing} ที่มีอยู่แล้ว)`,
      updated: added,
    };
    await log(projectId, result);
    return result;
  } catch (err) {
    const result: SheetSyncResult = {
      ok: false,
      mock: false,
      direction: "PUSH",
      details: "ส่ง Lead เข้าชีทไม่สำเร็จ",
      error: err instanceof Error ? err.message : String(err),
    };
    await log(projectId, result);
    return result;
  }
}

/** PULL: read the status column and move leads forward to match. Never backwards. */
export async function pullStatuses(projectId: string): Promise<SheetSyncResult> {
  const config = await getEffectiveConfig<SheetConfig>(projectId, "GOOGLE_SHEET");
  const real = isRealMode("GOOGLE_SHEET", config as Record<string, unknown>);

  if (!real) {
    const result: SheetSyncResult = {
      ok: true,
      mock: true,
      direction: "PULL",
      details: "โหมด Mock: ยังไม่ได้ตั้งค่าชีท — ไม่มีอะไรให้นำเข้า",
      updated: 0,
      skippedBackward: 0,
      notFound: 0,
      invalid: 0,
    };
    await log(projectId, result);
    return result;
  }

  try {
    const token = await getGoogleAccessToken(config.serviceAccountJson!, SHEETS_SCOPE);
    const rows = await sheetsGet(config, token);
    if (rows.length === 0) {
      const result: SheetSyncResult = {
        ok: true, mock: false, direction: "PULL", details: "ชีทว่าง — ไม่มีอะไรให้นำเข้า",
        updated: 0, skippedBackward: 0, notFound: 0, invalid: 0,
      };
      await log(projectId, result);
      return result;
    }
    const sheet = readSheetStatusRows(rows);
    let updated = 0;
    let skippedBackward = 0;
    let notFound = 0;

    for (const row of sheet.rows) {
      // Scoped to this project: a lead id pasted from another project's sheet is not ours.
      const lead = await prisma.lead.findFirst({ where: { id: row.leadId, projectId } });
      if (!lead) {
        notFound++;
        continue;
      }
      const decision = decideSheetRow(lead.status, row.status);
      if (decision === "backward") skippedBackward++;
      if (decision !== "update") continue;
      // changeLeadStatus writes history + runs conversion rules.
      const after = await changeLeadStatus(lead.id, row.status, {
        changedBy: "Sheet import",
        note: "Status imported from Google Sheet",
      });
      if (after.status === lead.status) continue;
      await recordLeadChanges(projectId, lead.id, { type: "staff", name: "Sheet import" }, [
        { field: "status", oldValue: lead.status, newValue: after.status },
      ]);
      updated++;
    }

    const result: SheetSyncResult = {
      ok: true,
      mock: false,
      direction: "PULL",
      details:
        `อัปเดตสถานะ ${updated} Lead · ข้ามเพราะจะถอยสถานะ ${skippedBackward}` +
        ` · ไม่พบ Lead ${notFound} · แถวไม่ถูกต้อง ${sheet.invalid}`,
      updated,
      skippedBackward,
      notFound,
      invalid: sheet.invalid,
    };
    await log(projectId, result);
    return result;
  } catch (err) {
    const result: SheetSyncResult = {
      ok: false,
      mock: false,
      direction: "PULL",
      details: "ดึงสถานะจากชีทไม่สำเร็จ",
      error: err instanceof Error ? err.message : String(err),
    };
    await log(projectId, result);
    return result;
  }
}

export function listSyncLogs(projectId: string) {
  return prisma.sheetSyncLog.findMany({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
}
