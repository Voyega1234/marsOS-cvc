import { NextRequest, NextResponse } from "next/server";
import { markSheetDirty } from "@/lib/backlink-management/sheet-sync";
import { prisma } from "@/lib/prisma";
import { findProject, listAllProjects } from "@/lib/backlink-management/projects";
import { requireStaff, isCtx, serverError } from "@/lib/backlink-management/server";
import { currentPeriod, isValidPeriod, round2 } from "@/lib/backlink-management/budget";
import { mergeBudget } from "@/lib/backlink-management/budget-merge";
import { BUDGET_TRACKER_SHEET_ID } from "@/lib/backlink-management/budget-tracker";
import { inSheetRequestIds, readTrackerSheet } from "@/lib/backlink-management/budget-read-server";
import { spreadsheetUrl } from "@/lib/backlink-management/sheet-import-server";
import { isApprover } from "@/lib/backlink-management/types";
import { writeBudgetToTrackerSheet, type BudgetSheetResult } from "@/lib/backlink-management/budget-sheet-write-server";
import { sheetWriteEnabled } from "@/lib/backlink-management/expense-log-write-server";

// แท็บ Budget = ตัวเลขชุดเดียวกับหน้า Report (เจ้าของสั่ง 2026-12-09)
// อนุมัติ / ใช้จริง / คงเหลือ อ่านจากชีท Backlink Budget Tracker · รออนุมัติ / กันงบ มาจากคำขอใน MarsOS (ดู budget-merge.ts)
export const dynamic = "force-dynamic";
// GET อ่านชีท 1 รอบ · PUT เขียนงบลงชีทต่อจากการบันทึก (อ่าน 3 ครั้ง + เขียน 1 ครั้ง)
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const ctx = await requireStaff();
  if (!isCtx(ctx)) return ctx;
  try {
    const p = req.nextUrl.searchParams.get("period") ?? "";
    const period = p === "all" ? "all" : isValidPeriod(p) ? p : currentPeriod();
    const projects = await listAllProjects(ctx.orgId);
    const [budgets, requests, inSheetIds, tracker] = await Promise.all([
      prisma.blmBudget.findMany({
        where: { organizationId: ctx.orgId },
        select: { id: true, projectId: true, period: true, approvedAmount: true, note: true },
      }),
      prisma.blmRequest.findMany({
        where: { organizationId: ctx.orgId },
        select: { id: true, projectId: true, status: true, quotedPrice: true, actualPrice: true, liveUrl: true, publishedAt: true, budgetPeriod: true },
      }),
      inSheetRequestIds(ctx.orgId),
      readTrackerSheet(ctx.orgId, projects),
    ]);
    const merged = mergeBudget({
      projects,
      budgets,
      requests: requests.map((r) => ({
        id: r.id,
        projectId: r.projectId,
        status: r.status,
        quotedPrice: r.quotedPrice,
        actualPrice: r.actualPrice,
        liveUrl: r.liveUrl ?? "",
        publishedPeriod: r.publishedAt ? currentPeriod(r.publishedAt) : "",
        budgetPeriod: r.budgetPeriod,
      })),
      sheet: tracker.sheet,
      inSheetIds,
      period,
    });
    return NextResponse.json({
      period,
      ...merged,
      sheetUrl: spreadsheetUrl(BUDGET_TRACKER_SHEET_ID),
      sheetRead: !!tracker.sheet,
      sheetWrite: sheetWriteEnabled(),
      ...(tracker.warning ? { sheetWarning: tracker.warning } : {}),
    });
  } catch (e) {
    return serverError(e);
  }
}

/**
 * ตั้งงบของโปรเจกต์ — approvedAmount คืองบรวมทั้งโปรเจกต์ (ก้อนเดียวกับ Initial Budget ในชีท)
 * MarsOS เก็บงบเป็นรายเดือน จึงปรับแถวของเดือนที่เลือก (ไม่เลือกเดือน = เดือนปัจจุบัน) ให้ผลรวมทุกเดือนเท่ากับค่าที่ตั้ง
 * expectedSheet = ค่า Initial Budget ที่หน้าจอแสดงตอนกดแก้ — ชีทถูกแก้เฉพาะเมื่อยังเป็นค่านี้ (คนแก้ชีทระหว่างนั้น = ไม่เขียนทับ)
 */
export async function PUT(req: NextRequest) {
  const ctx = await requireStaff();
  if (!isCtx(ctx)) return ctx;
  if (!isApprover(ctx.role)) return NextResponse.json({ error: "เฉพาะ ADMIN หรือ SEO Manager เท่านั้นที่ตั้งงบได้" }, { status: 403 });
  try {
    const b = await req.json().catch(() => ({}));
    const allView = b.period === "all" || b.period === "" || b.period === undefined || b.period === null;
    if (!allView && !isValidPeriod(b.period)) return NextResponse.json({ error: "เดือนไม่ถูกต้อง" }, { status: 400 });
    const period: string = allView ? currentPeriod() : b.period;
    const amount = Number(b.approvedAmount);
    if (b.approvedAmount === null || b.approvedAmount === "" || !Number.isFinite(amount) || amount < 0) {
      return NextResponse.json({ error: "งบต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป" }, { status: 400 });
    }
    const total = round2(amount);
    const project = await findProject(ctx.orgId, String(b.projectId ?? ""));
    if (!project) return NextResponse.json({ error: "ไม่พบโปรเจกต์" }, { status: 400 });
    const expectedSheet = typeof b.expectedSheet === "number" && Number.isFinite(b.expectedSheet) && b.expectedSheet >= 0 ? round2(b.expectedSheet) : null;

    const existing = await prisma.blmBudget.findMany({
      where: { organizationId: ctx.orgId, projectId: project.id },
      select: { period: true, approvedAmount: true, note: true },
    });
    const marsosOld = round2(existing.reduce((a, x) => a + x.approvedAmount, 0));
    const others = existing.filter((x) => x.period !== period && x.approvedAmount > 0);
    const othersTotal = round2(others.reduce((a, x) => a + x.approvedAmount, 0));
    const monthAmount = round2(total - othersTotal);
    if (monthAmount < 0) {
      const months = others.map((x) => `${x.period} (${x.approvedAmount.toLocaleString("en-US")})`).sort().join(", ");
      return NextResponse.json({
        error: `ตั้งงบรวมต่ำกว่างบที่ตั้งไว้ในเดือนอื่นไม่ได้ — เดือนอื่นมีงบรวม ${othersTotal.toLocaleString("en-US")} บาท: ${months} · เลือกเดือนนั้นด้านบนแล้วลดงบของเดือนนั้นก่อน`,
      }, { status: 400 });
    }
    const current = existing.find((x) => x.period === period);
    const note = typeof b.note === "string" ? b.note.trim().slice(0, 500) : (current?.note ?? "");
    const row = await prisma.blmBudget.upsert({
      where: { organizationId_projectId_period: { organizationId: ctx.orgId, projectId: project.id, period } },
      create: { organizationId: ctx.orgId, projectId: project.id, period, approvedAmount: monthAmount, note, setById: ctx.userId },
      update: { approvedAmount: monthAmount, note, setById: ctx.userId },
    });
    await markSheetDirty(ctx.orgId);
    // หน้า Report และแท็บ Budget อ่านงบจากชีท Budget Tracker → เพิ่ม/เติม/แก้งบของโปรเจกต์นี้ลงชีทด้วย
    // (ชีทพลาด = แค่เตือน งบใน MarsOS บันทึกแล้ว · ตัวเขียนไม่ทับตัวเลขที่ต่างจาก oldTotal และไม่เขียน 0)
    let sheet: BudgetSheetResult | null = null;
    const sheetWrite = sheetWriteEnabled();
    if (sheetWrite) {
      sheet = await writeBudgetToTrackerSheet({
        orgId: ctx.orgId,
        project: { id: project.id, name: project.name, clientName: project.clientName },
        oldTotal: expectedSheet ?? marsosOld,
        newTotal: total,
      });
    }
    return NextResponse.json({ budget: row, total, period, sheet, sheetWrite });
  } catch (e) {
    return serverError(e);
  }
}
