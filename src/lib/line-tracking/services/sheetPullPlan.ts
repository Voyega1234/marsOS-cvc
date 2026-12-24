// The pure part of pulling statuses from a project's Google Sheet: read the rows and decide
// whether each one may be applied. sheetService.ts does the I/O.
import { LEAD_STATUS, type LeadStatus } from "@/lib/line-tracking/enums";
import { isSheetMoveAllowed } from "@/lib/line-tracking/statusRank";

export type SheetStatusRow = { leadId: string; status: LeadStatus };

const isLeadStatus = (v: string): v is LeadStatus => (LEAD_STATUS as readonly string[]).includes(v);

/**
 * The first row is the header. Throws (Thai, shown to staff) when a needed column is
 * missing. `invalid` counts rows that have something in them but no usable id or status.
 */
export function readSheetStatusRows(rows: string[][]): { rows: SheetStatusRow[]; invalid: number } {
  const header = (rows[0] ?? []).map((c) => (c ?? "").trim());
  const idIdx = header.indexOf("lead_id");
  const statusIdx = header.indexOf("status");
  const missing = [idIdx < 0 && "lead_id", statusIdx < 0 && "status"].filter(Boolean);
  if (missing.length) {
    throw new Error(`ชีทไม่มีหัวคอลัมน์ ${missing.join(" และ ")} ในแถวแรก — ไม่ได้อัปเดตสถานะใด ๆ`);
  }
  const out: SheetStatusRow[] = [];
  let invalid = 0;
  for (const row of rows.slice(1)) {
    const leadId = (row[idIdx] ?? "").trim();
    const status = (row[statusIdx] ?? "").toUpperCase().trim();
    if (!leadId && !status) continue;
    if (!leadId || !isLeadStatus(status)) invalid++;
    else out.push({ leadId, status });
  }
  return { rows: out, invalid };
}

export type SheetRowDecision = "update" | "same" | "backward";

export function decideSheetRow(current: string, next: LeadStatus): SheetRowDecision {
  if (current === next) return "same";
  // A stored status this code does not know is left alone.
  if (!isLeadStatus(current)) return "backward";
  return isSheetMoveAllowed(current, next) ? "update" : "backward";
}
