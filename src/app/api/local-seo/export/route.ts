import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { isCtx, LsError, requireLs, serverError } from "@/lib/local-seo/server";
import { buildScanExport, type ExportCell } from "@/lib/local-seo/queries";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** A text cell that starts with = + - @ would run as a formula when the CSV is opened in a spreadsheet. */
function csvCell(v: ExportCell): string {
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function GET(req: NextRequest) {
  const ctx = await requireLs();
  if (!isCtx(ctx)) return ctx;
  try {
    const scanId = req.nextUrl.searchParams.get("scanId")?.trim() ?? "";
    const format = req.nextUrl.searchParams.get("format");
    if (!scanId) throw new LsError("ไม่พบการสแกนนี้", 400, "bad_scan");
    if (format !== "csv" && format !== "xlsx") throw new LsError("รูปแบบไฟล์ไม่ถูกต้อง", 400, "bad_format");
    const { headers, rows } = await buildScanExport(ctx.orgId, scanId);
    const short = scanId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 8) || "scan";

    if (format === "csv") {
      const text = [headers, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");
      return new Response("﻿" + text, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="local-seo-scan-${short}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Local SEO", { views: [{ state: "frozen", ySplit: 1 }] });
    ws.addRow(headers).font = { bold: true };
    for (const r of rows) ws.addRow(r);
    ws.columns.forEach((c, i) => {
      c.width = i === 0 || i >= 8 ? 28 : 12;
    });
    const buffer = await wb.xlsx.writeBuffer();
    return new Response(buffer as ArrayBuffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="local-seo-scan-${short}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return serverError(e);
  }
}
