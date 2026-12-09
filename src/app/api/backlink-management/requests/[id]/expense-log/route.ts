import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireStaff, isCtx, serverError } from "@/lib/backlink-management/server";
import { isApprover } from "@/lib/backlink-management/types";
import { markSheetDirty } from "@/lib/backlink-management/sheet-sync";
import { EXPENSE_DONE_STATUSES, appendRequestToExpenseLog } from "@/lib/backlink-management/expense-log-write-server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * ลงแถวของคำขอที่ปิดงานแล้วใน Expense Log ของชีท Budget Tracker อีกครั้ง
 * (ใช้เมื่อตอนปิดงานลงชีทไม่สำเร็จ — แท็บ Budget แสดงรายการ "ยังไม่ลงชีท")
 * เรียกซ้ำได้: มีแถวอยู่แล้ว = ไม่เขียนเพิ่ม
 */
export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireStaff();
  if (!isCtx(ctx)) return ctx;
  if (!isApprover(ctx.role)) return NextResponse.json({ error: "เฉพาะ ADMIN หรือ SEO Manager เท่านั้นที่ลงชีทได้" }, { status: 403 });
  try {
    const cur = await prisma.blmRequest.findFirst({ where: { id: params.id, organizationId: ctx.orgId }, select: { id: true, status: true } });
    if (!cur) return NextResponse.json({ error: "ไม่พบคำขอ" }, { status: 404 });
    if (!EXPENSE_DONE_STATUSES.includes(cur.status)) return NextResponse.json({ error: "ลงชีทได้เฉพาะคำขอที่ปิดงานแล้ว" }, { status: 400 });
    const result = await appendRequestToExpenseLog({ orgId: ctx.orgId, requestId: cur.id });
    if (result.action === "append" || result.action === "exists") await markSheetDirty(ctx.orgId);
    return NextResponse.json({ result });
  } catch (e) {
    return serverError(e);
  }
}
