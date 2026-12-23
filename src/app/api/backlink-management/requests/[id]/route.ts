import { NextRequest, NextResponse } from "next/server";
import { markSheetDirty } from "@/lib/backlink-management/sheet-sync";
import { prisma } from "@/lib/prisma";
import { requireStaff, isCtx, serverError, addEvent, parseDateOnly } from "@/lib/backlink-management/server";
import { deleteRequestTask, pushRequestChange } from "@/lib/backlink-management/asana-sync";
import { currentPeriod, isValidPeriod, round2 } from "@/lib/backlink-management/budget";
import { enrichOne } from "@/lib/backlink-management/requests-server";
import { approveBudgetCheck } from "@/lib/backlink-management/budget-merge";
import { inSheetRequestIds, readTrackerSheet } from "@/lib/backlink-management/budget-read-server";
import { listAllProjects } from "@/lib/backlink-management/projects";
import { isHttpUrl, resolveAction } from "@/lib/backlink-management/workflow";
import { ensureHttpUrl } from "@/lib/backlink-management/domain";
import { LINK_TYPES, isApprover, statusLabel } from "@/lib/backlink-management/types";
import { deleteRequestAttachments, pushDescription } from "@/lib/backlink-management/attachments-server";
import { cleanVendorDomain } from "@/lib/backlink-management/quota-request";
import { googleSheetsPort } from "@/lib/backlink-management/quota-sheets-port";
import {
  QuotaError, applyRequestQuotaRelease, planRequestQuotaRelease, publishRequestQuota, type QuotaDeps,
} from "@/lib/backlink-management/quota-server";
import { readConfirmOverwrite } from "@/lib/backlink-management/quota-write";
import { quotaFail } from "@/lib/backlink-management/quota-route";
import {
  EXPENSE_DONE_STATUSES, appendRequestToExpenseLog, clearRequestFromExpenseLog, updateExpenseLogCost,
} from "@/lib/backlink-management/expense-log-write-server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

class BudgetBlock extends Error {
  constructor(public payload: { error: string; budget: unknown }) { super(payload.error); }
}

/** ตัวต่อชีทโควต้า — สร้างตอนต้องเรียกชีทจริงเท่านั้น */
const quotaDepsOf = (confirmOverwrite: unknown) => (): QuotaDeps => ({
  port: googleSheetsPort(), confirmOverwrite: readConfirmOverwrite(confirmOverwrite),
});

const thb = (n: number) => n.toLocaleString("th-TH", { style: "currency", currency: "THB" });

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireStaff();
  if (!isCtx(ctx)) return ctx;
  try {
    const row = await enrichOne(ctx.orgId, params.id);
    if (!row) return NextResponse.json({ error: "ไม่พบคำขอ" }, { status: 404 });
    const events = await prisma.blmRequestEvent.findMany({
      where: { organizationId: ctx.orgId, requestId: row.id },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    const ids = Array.from(new Set(events.map((e) => e.actorId).filter((x): x is string => !!x)));
    const users = ids.length
      ? await prisma.user.findMany({ where: { organizationId: ctx.orgId, id: { in: ids } }, select: { id: true, name: true, email: true } })
      : [];
    const um = new Map(users.map((u) => [u.id, u.name ?? u.email]));
    return NextResponse.json({
      request: row,
      events: events.map((e) => ({ ...e, actorName: e.actorId ? um.get(e.actorId) ?? "" : "" })),
    });
  } catch (e) {
    return serverError(e);
  }
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireStaff();
  if (!isCtx(ctx)) return ctx;
  try {
    const cur = await prisma.blmRequest.findFirst({ where: { id: params.id, organizationId: ctx.orgId } });
    if (!cur) return NextResponse.json({ error: "ไม่พบคำขอ" }, { status: 404 });
    const b = await req.json().catch(() => ({}));
    const approver = isApprover(ctx.role);

    // ───────── เปลี่ยนสถานะ ─────────
    if (typeof b.action === "string") {
      const reason = typeof b.reason === "string" ? b.reason.trim() : "";
      // URL ที่พิมพ์โดยไม่มี https:// เติมให้ก่อนตรวจ; ที่ไม่ใช่ที่อยู่เว็บคงค่าเดิมไว้ให้ resolveAction ปฏิเสธ
      const liveUrl = typeof b.liveUrl === "string" ? ensureHttpUrl(b.liveUrl) || b.liveUrl.trim() : "";
      const res = resolveAction(b.action, cur, ctx.role, { reason, liveUrl });
      if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 });
      const to = res.toStatus;
      const data: Record<string, unknown> = { status: to };
      let amount: number | null = null;
      let eventNote = "";
      let publishComment = "";

      if (b.action === "approve") {
        data.approvedById = ctx.userId;
        data.approvedAt = new Date();
        amount = cur.quotedPrice;
      } else if (b.action === "reject") {
        data.rejectReason = reason;
        eventNote = reason;
      } else if (b.action === "publish") {
        data.liveUrl = liveUrl || cur.liveUrl;
        data.publishedAt = new Date();
        publishComment = typeof b.comment === "string" ? b.comment.trim().slice(0, 2000) : "";
        if (b.actualPrice !== undefined && b.actualPrice !== null && b.actualPrice !== "") {
          const ap = Number(b.actualPrice);
          if (!Number.isFinite(ap) || ap < 0) return NextResponse.json({ error: "ราคาจริงไม่ถูกต้อง" }, { status: 400 });
          data.actualPrice = round2(ap);
        }
        amount = (data.actualPrice as number | undefined) ?? cur.actualPrice ?? cur.quotedPrice;
      } else if (b.action === "resubmit") {
        data.rejectReason = "";
        data.approvedById = null;
        data.approvedAt = null;
      }

      // ด่านเช็คงบตอนอนุมัติ = ยอดคงเหลือทั้งโปรเจกต์ ชุดเดียวกับแท็บ Budget (เจ้าของสั่ง 2026-12-09)
      // อ่านชีทก่อนเปิดธุรกรรม (เรียก Google ใน Serializable transaction ไม่ได้) · อ่านชีทไม่ได้ = ใช้ตัวเลขใน MarsOS ทั้งหมด
      const approveCtx = b.action === "approve"
        ? await (async () => {
            const projects = await listAllProjects(ctx.orgId);
            const [tracker, inSheetIds] = await Promise.all([readTrackerSheet(ctx.orgId, projects), inSheetRequestIds(ctx.orgId)]);
            const project = projects.find((p) => p.id === cur.projectId) ?? { id: cur.projectId, name: "", clientName: "" };
            return { project, sheet: tracker.sheet, inSheetIds };
          })()
        : null;

      try {
        await prisma.$transaction(
          async (tx) => {
            const fresh = await tx.blmRequest.findFirst({ where: { id: cur.id, organizationId: ctx.orgId } });
            if (!fresh || fresh.status !== cur.status) throw new Error("สถานะของคำขอเพิ่งถูกเปลี่ยนโดยผู้อื่น กรุณารีเฟรชแล้วลองใหม่");
            if (b.action === "approve" && approveCtx) {
              const [budgets, requests] = await Promise.all([
                tx.blmBudget.findMany({
                  where: { organizationId: ctx.orgId, projectId: fresh.projectId },
                  select: { id: true, projectId: true, period: true, approvedAmount: true, note: true },
                }),
                tx.blmRequest.findMany({
                  where: { organizationId: ctx.orgId, projectId: fresh.projectId },
                  select: { id: true, projectId: true, status: true, quotedPrice: true, actualPrice: true, liveUrl: true, publishedAt: true, budgetPeriod: true },
                }),
              ]);
              const check = approveBudgetCheck({
                project: approveCtx.project,
                budgets,
                requests: requests.map((r) => ({
                  id: r.id, projectId: r.projectId, status: r.status, quotedPrice: r.quotedPrice, actualPrice: r.actualPrice,
                  liveUrl: r.liveUrl ?? "", publishedPeriod: r.publishedAt ? currentPeriod(r.publishedAt) : "", budgetPeriod: r.budgetPeriod,
                })),
                candidate: { id: fresh.id, quotedPrice: fresh.quotedPrice },
                sheet: approveCtx.sheet,
                inSheetIds: approveCtx.inSheetIds,
              });
              if (check.overBudget) {
                if (!(b.force === true && ctx.role === "ADMIN")) {
                  const src = check.sheetRead ? "" : " (อ่านชีท Budget Tracker ไม่ได้ ตัวเลขนี้มาจาก MarsOS อย่างเดียว)";
                  const msg = check.hasBudget
                    ? `อนุมัติไม่ได้: งบทั้งโปรเจกต์ไม่พอ — งบที่อนุมัติ ${thb(check.approved)}, ใช้จริง ${thb(check.actual)}, กันงบรวมคำขอนี้ ${thb(check.reserved)}, หลังอนุมัติจะเกินงบ ${thb(-check.remaining)}${src}`
                    : `อนุมัติไม่ได้: โปรเจกต์นี้ยังไม่ได้ตั้งงบ — หลังอนุมัติจะเกินงบ ${thb(-check.remaining)}${src}`;
                  throw new BudgetBlock({ error: msg, budget: { ...check, hasBudgetRow: check.hasBudget, period: "all" } });
                }
                eventNote = "อนุมัติเกินงบโดยผู้ดูแล";
              }
            }
          await tx.blmRequest.update({ where: { id: cur.id }, data });
          },
          { isolationLevel: "Serializable" },
        );
      } catch (e) {
        if (e instanceof BudgetBlock) return NextResponse.json(e.payload, { status: 409 });
        if (e instanceof Error && /เพิ่งถูกเปลี่ยน/.test(e.message)) return NextResponse.json({ error: e.message }, { status: 409 });
        throw e;
      }

      if (b.action === "publish" && publishComment) {
        eventNote = eventNote ? `${eventNote}\nComment: ${publishComment}` : `Comment: ${publishComment}`;
      }
      await addEvent({
        organizationId: ctx.orgId, requestId: cur.id, type: "STATUS",
        fromStatus: cur.status, toStatus: to, amount, note: eventNote, actorId: ctx.userId,
      });
      const asanaLines = [`MarsOS: สถานะเปลี่ยนเป็น ${statusLabel(to)} โดย ${ctx.userName}`];
      const savedLiveUrl = b.action === "publish" && typeof data.liveUrl === "string" ? data.liveUrl : "";
      if (b.action === "publish") {
        if (savedLiveUrl) asanaLines.push(`ลิงก์: ${savedLiveUrl}`);
        if (publishComment) asanaLines.push(`Comment: ${publishComment}`);
      }
      const pushed = await pushRequestChange(ctx.orgId, cur.id, asanaLines.join("\n"), { actorId: ctx.userId });
      const warnings: string[] = [];
      // Mark complete ต้องไปถึง Asana (ปิดงาน + คอมเมนต์ลิงก์) — ไปไม่ถึงต้องบอกผู้ใช้ ไม่เงียบ
      if (b.action === "publish" && !pushed.ok && (cur.asanaTaskGid || pushed.reason !== "no_task")) {
        warnings.push(`บันทึกสถานะแล้ว แต่อัปเดตงานใน Asana ไม่สำเร็จ (${pushed.message}) — ปิดงานและวางลิงก์ใน Asana เอง`);
      }
      // ช่องโควต้าของคำขอนี้ → ใส่ลิงก์ที่ขึ้นจริงลงชีท (ไม่ throw; พังก็แค่เตือน ไม่กระทบสถานะ/Asana)
      if (b.action === "publish" && savedLiveUrl) {
        const w = await publishRequestQuota(ctx, cur.id, savedLiveUrl, quotaDepsOf(b.confirmOverwrite));
        if (w) warnings.push(w);
      }
      // ปิดงาน → เพิ่มแถวใน Expense Log ของชีท Budget Tracker (แท็บ Budget กับหน้า Report อ่านยอดใช้จริงจากชีทนี้)
      // ไม่ throw; ลงไม่ได้ = เตือน แล้วกด "ลงชีท" ในแท็บ Budget ซ้ำได้
      if (b.action === "publish") {
        const log = await appendRequestToExpenseLog({ orgId: ctx.orgId, requestId: cur.id });
        if (log.warning) warnings.push(log.warning);
      }
      const warning = warnings.join(" · ");
      await markSheetDirty(ctx.orgId);
      return NextResponse.json({ request: await enrichOne(ctx.orgId, cur.id), ...(warning ? { warning } : {}) });
    }

    // ───────── แก้ไขข้อมูล ─────────
    const data: Record<string, unknown> = {};
    const locked = cur.status !== "REQUESTED" && !approver;
    const lockedMsg = "คำขอผ่านขั้นรออนุมัติแล้ว ราคา เดือนตัดงบ และเว็บ แก้ได้เฉพาะ ADMIN / SEO Manager";
    const txt = (k: string, max: number) => { if (typeof b[k] === "string") data[k] = (b[k] as string).trim().slice(0, max); };
    txt("anchorText", 300); txt("keyword", 300); txt("notes", 3000);

    if (b.linkType !== undefined) {
      if (!LINK_TYPES.includes(b.linkType)) return NextResponse.json({ error: "ประเภทลิงก์ไม่ถูกต้อง" }, { status: 400 });
      data.linkType = b.linkType;
    }
    if (b.targetUrl !== undefined) {
      const keepEmpty = !String(b.targetUrl ?? "").trim() && !cur.targetUrl.trim();
      if (!keepEmpty && !isHttpUrl(b.targetUrl)) return NextResponse.json({ error: "URL หน้าลูกค้าไม่ถูกต้อง" }, { status: 400 });
      data.targetUrl = String(b.targetUrl).trim();
    }
    if (b.liveUrl !== undefined) {
      const typed = String(b.liveUrl ?? "").trim();
      const v = ensureHttpUrl(typed) || typed;
      if (v && !isHttpUrl(v)) return NextResponse.json({ error: "URL ที่ลิงก์อยู่ไม่ถูกต้อง" }, { status: 400 });
      data.liveUrl = v;
    }
    if (b.dueDate !== undefined) {
      if (!b.dueDate) data.dueDate = null;
      else {
        const d = parseDateOnly(b.dueDate);
        if (!d) return NextResponse.json({ error: "วันที่กำหนดส่งไม่ถูกต้อง" }, { status: 400 });
        data.dueDate = d;
      }
    }
    let assigneeChanged = false;
    if (b.assigneeId !== undefined) {
      const id = b.assigneeId ? String(b.assigneeId) : null;
      if (id) {
        const u = await prisma.user.findFirst({ where: { id, organizationId: ctx.orgId }, select: { id: true } });
        if (!u) return NextResponse.json({ error: "ไม่พบผู้รับผิดชอบ" }, { status: 400 });
      }
      if (id !== cur.assigneeId) { data.assigneeId = id; assigneeChanged = true; }
    }
    if (b.vendorSiteId !== undefined) {
      if (locked) return NextResponse.json({ error: lockedMsg }, { status: 403 });
      if (b.vendorSiteId) {
        const v = await prisma.blmVendorSite.findFirst({ where: { id: String(b.vendorSiteId), organizationId: ctx.orgId } });
        if (!v) return NextResponse.json({ error: "ไม่พบเว็บในคลัง" }, { status: 400 });
        data.vendorSiteId = v.id; data.vendorDomain = v.domain;
      } else {
        // No library site: a quota site name may come with it; otherwise the site is cleared as before.
        data.vendorSiteId = null;
        data.vendorDomain = b.vendorDomain !== undefined ? cleanVendorDomain(b.vendorDomain) : "";
      }
    }
    if (b.budgetPeriod !== undefined) {
      if (locked) return NextResponse.json({ error: lockedMsg }, { status: 403 });
      if (!isValidPeriod(b.budgetPeriod)) return NextResponse.json({ error: "เดือนที่ตัดงบไม่ถูกต้อง" }, { status: 400 });
      data.budgetPeriod = b.budgetPeriod;
    }
    const priceEvents: { note: string; amount: number }[] = [];
    if (b.quotedPrice !== undefined) {
      if (locked) return NextResponse.json({ error: lockedMsg }, { status: 403 });
      const n = Number(b.quotedPrice);
      if (!Number.isFinite(n) || n < 0) return NextResponse.json({ error: "ราคาไม่ถูกต้อง" }, { status: 400 });
      if (round2(n) !== cur.quotedPrice) { data.quotedPrice = round2(n); priceEvents.push({ note: `ราคาที่ขอ ${cur.quotedPrice} → ${round2(n)}`, amount: round2(n) }); }
    }
    if (b.actualPrice !== undefined) {
      if (b.actualPrice === null || b.actualPrice === "") { if (cur.actualPrice !== null) { data.actualPrice = null; priceEvents.push({ note: "ล้างราคาจริง", amount: 0 }); } }
      else {
        const n = Number(b.actualPrice);
        if (!Number.isFinite(n) || n < 0) return NextResponse.json({ error: "ราคาจริงไม่ถูกต้อง" }, { status: 400 });
        if (round2(n) !== cur.actualPrice) { data.actualPrice = round2(n); priceEvents.push({ note: `ราคาจริง ${cur.actualPrice ?? "-"} → ${round2(n)}`, amount: round2(n) }); }
      }
    }
    if (Object.keys(data).length === 0) return NextResponse.json({ request: await enrichOne(ctx.orgId, cur.id) });

    await prisma.blmRequest.update({ where: { id: cur.id }, data });
    for (const p of priceEvents) await addEvent({ organizationId: ctx.orgId, requestId: cur.id, type: "PRICE", amount: p.amount, note: p.note, actorId: ctx.userId });
    if (assigneeChanged) {
      const u = data.assigneeId ? await prisma.user.findFirst({ where: { id: String(data.assigneeId), organizationId: ctx.orgId }, select: { name: true, email: true } }) : null;
      await addEvent({ organizationId: ctx.orgId, requestId: cur.id, type: "ASSIGN", note: u ? `มอบหมายให้ ${u.name ?? u.email}` : "ยกเลิกผู้รับผิดชอบ", actorId: ctx.userId });
    }
    if ("dueDate" in data || assigneeChanged) await pushRequestChange(ctx.orgId, cur.id, "", { actorId: ctx.userId });
    const warnings: string[] = [];
    // หมายเหตุเปลี่ยน → เขียนช่อง "หมายเหตุจาก MarsOS" ใน description ของงาน Asana ใหม่ (ไม่ throw)
    if (typeof data.notes === "string" && data.notes !== cur.notes && cur.asanaTaskGid) {
      const d = await pushDescription(ctx.orgId, cur.id, ctx.userId);
      if (!d.ok) warnings.push(`บันทึกหมายเหตุแล้ว แต่อัปเดต description ของงาน Asana ไม่สำเร็จ: ${d.message}`);
    }
    // แก้ราคาของคำขอที่ปิดงานแล้ว → แก้ช่อง Cost ของแถวที่ MarsOS เขียนใน Expense Log (เฉพาะเมื่อชีทยังเป็นราคาเดิม)
    if (EXPENSE_DONE_STATUSES.includes(cur.status)) {
      const oldCost = cur.actualPrice ?? cur.quotedPrice;
      const newQuoted = typeof data.quotedPrice === "number" ? data.quotedPrice : cur.quotedPrice;
      const newActual = "actualPrice" in data ? (data.actualPrice as number | null) : cur.actualPrice;
      const newCost = newActual ?? newQuoted;
      if (newCost !== oldCost) {
        const w = (await updateExpenseLogCost({ orgId: ctx.orgId, requestId: cur.id, oldCost, newCost })).warning;
        if (w) warnings.push(w);
      }
    }
    const warning = warnings.join(" · ");
    await markSheetDirty(ctx.orgId);
    return NextResponse.json({ request: await enrichOne(ctx.orgId, cur.id), ...(warning ? { warning } : {}) });
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireStaff();
  if (!isCtx(ctx)) return ctx;
  try {
    const cur = await prisma.blmRequest.findFirst({ where: { id: params.id, organizationId: ctx.orgId } });
    if (!cur) return NextResponse.json({ error: "ไม่พบคำขอ" }, { status: 404 });
    // ผู้อนุมัติ (ADMIN / SEO_MANAGER) ลบได้ทุกสถานะ เช่นคำขอทดสอบที่ปิดงานไปแล้ว ; ผู้ขอลบได้เฉพาะคำขอที่ยังไม่เริ่มงาน
    if (!isApprover(ctx.role) && !["REQUESTED", "REJECTED", "CANCELLED"].includes(cur.status)) {
      return NextResponse.json({ error: "ลบได้เฉพาะคำขอที่รออนุมัติ ไม่อนุมัติ หรือยกเลิกแล้ว — คำขอสถานะอื่นให้ผู้อนุมัติลบ" }, { status: 400 });
    }
    if (!isApprover(ctx.role) && cur.requestedById !== ctx.userId) {
      return NextResponse.json({ error: "ลบได้เฉพาะผู้ขอหรือผู้อนุมัติ" }, { status: 403 });
    }
    const body = await req.json().catch(() => ({}));
    const getDeps = quotaDepsOf(body && typeof body === "object" ? (body as Record<string, unknown>).confirmOverwrite : undefined);

    // 1) วางแผนปล่อยช่องโควต้า (อ่านอย่างเดียว) — ต้องยืนยันเขียนทับ/อ่านชีทไม่ได้ = ตอบกลับเลย ยังไม่มีอะไรเปลี่ยน
    let release;
    try {
      release = await planRequestQuotaRelease(ctx, cur.id, getDeps);
    } catch (e) {
      return e instanceof QuotaError ? quotaFail(e) : serverError(e);
    }

    const warnings: string[] = [];
    // 2) ลบงานใน Asana — ชั่วคราว (เครือข่าย/timeout/429/5xx) = หยุด ให้ลองใหม่ ; ถาวร = ไปต่อแล้วเตือน
    if (cur.asanaTaskGid) {
      const r = await deleteRequestTask(ctx.orgId, cur.id);
      if (!r.ok) {
        if (r.transient) {
          return NextResponse.json({ error: `ลบงานใน Asana ไม่สำเร็จ (${r.message}) — ลองลบอีกครั้ง` }, { status: 502 });
        }
        warnings.push(`ลบงานใน Asana ไม่ได้ (${r.message}) — ลบงานใน Asana เอง${cur.asanaTaskUrl ? `: ${cur.asanaTaskUrl}` : ""}`);
      }
    }

    // 3) ปล่อยช่องโควต้า — พัง = คำขอยังอยู่ ลบซ้ำได้ (ข้อ 2 ถือว่างานที่หายไปแล้วคือสำเร็จ)
    //    วางแผนใหม่จากชีทล่าสุดก่อนเขียน: ระหว่างลบงานใน Asana อาจมีคนแก้ชีท แผนจากข้อ 1 จึงใช้เขียนไม่ได้
    try {
      if (cur.asanaTaskGid) {
        release = await planRequestQuotaRelease(ctx, cur.id, getDeps);
      }
      const w = await applyRequestQuotaRelease(ctx, release, getDeps);
      if (w) warnings.push(w);
    } catch (e) {
      return e instanceof QuotaError ? quotaFail(e) : serverError(e);
    }

    // 4) คำขอที่ปิดงานแล้ว: ล้างแถวที่ MarsOS เขียนไว้ใน Expense Log — ไม่ throw; แถวที่ถูกแก้หรือคนพิมพ์เองไม่แตะ แค่เตือน
    if (EXPENSE_DONE_STATUSES.includes(cur.status)) {
      const log = await clearRequestFromExpenseLog({ orgId: ctx.orgId, request: cur });
      if (log.warning) warnings.push(log.warning);
    }

    await prisma.blmRequest.delete({ where: { id: cur.id } });
    await deleteRequestAttachments(ctx.orgId, cur.id); // ไม่ throw — ตารางไฟล์แนบอาจยังไม่มี
    await markSheetDirty(ctx.orgId);
    const warning = warnings.join(" · ");
    return NextResponse.json({ ok: true, ...(warning ? { warning } : {}) });
  } catch (e) {
    return serverError(e);
  }
}
