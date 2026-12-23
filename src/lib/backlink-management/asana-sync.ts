/** ซิงก์ Asana อัตโนมัติ (เซิร์ฟเวอร์เท่านั้น) — ทุกฟังก์ชันไม่ throw ออกไปหาผู้เรียก */
import { prisma } from "@/lib/prisma";
import {
  AsanaError, addComment, createTask, deleteTask, getTask, listProjectTasks, resolveToken, updateTask, type AsanaTask,
} from "./asana";
import { asActor, isPermissionError, resolveAuth } from "./asana-actor";
import { decideAsanaApply } from "./asana-apply";
import { requestNotesBlock } from "./asana-notes";
import { findProject, isMissingTable } from "./projects";
import { addEvent } from "./server";
import { markSheetDirty } from "./sheet-sync";
import { statusLabel } from "./types";

const COMPLETED_STATUSES = ["PUBLISHED", "VERIFIED", "CANCELLED", "REJECTED"];

function shortErr(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return m.slice(0, 200);
}

function fmtDue(d: Date | null | undefined): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

export function buildTaskPayload(
  request: {
    id: string; targetUrl: string; anchorText: string; keyword: string; linkType: string;
    quotedPrice: number; budgetPeriod: string; status: string; notes?: string | null;
  },
  project: { name: string },
  vendorDomain: string,
  appUrl: string,
): { name: string; notes: string } {
  const name = `[Backlink] ${project.name} → ${vendorDomain || "ยังไม่เลือกเว็บ"}`;
  const details = [
    `หน้าลูกค้าที่ต้องการลิงก์: ${request.targetUrl}`,
    `Anchor: ${request.anchorText || "-"}`,
    `Keyword: ${request.keyword || "-"}`,
    `ประเภทลิงก์: ${request.linkType}`,
    `ราคาที่ขอ: ${request.quotedPrice.toLocaleString("th-TH")} บาท`,
    `ตัดงบเดือน: ${request.budgetPeriod}`,
    `สถานะ: ${statusLabel(request.status)}`,
    `MarsOS id: ${request.id}`,
    appUrl ? `เปิดใน MarsOS: ${appUrl}` : "",
  ].filter(Boolean).join("\n");
  // หมายเหตุของคำขอเป็นช่วงของเรา (มีหัว/ท้าย) เพื่อให้แก้หมายเหตุภายหลังแล้วเขียนทับช่วงเดิมได้
  const block = requestNotesBlock(request.notes ?? "");
  return { name, notes: block ? `${details}\n\n${block}` : details };
}

async function getConfig(orgId: string) {
  return prisma.blmAsanaConfig.findUnique({ where: { organizationId: orgId } });
}

/**
 * สร้างงาน Asana ของคำขอ (ถ้ายังไม่มี) — สร้างด้วยบัญชี Asana ของผู้สร้างคำขอถ้าเชื่อมไว้ (Asana ขึ้นชื่อคนนั้นเป็นคน assign)
 * actorId: คนที่กดในระบบ — ไม่ส่ง (รอบอัตโนมัติ) = ใช้ token กลาง ไม่สวมบัญชีของใครตอนไม่มีคนกด
 */
export async function ensureAsanaTask(orgId: string, requestId: string, actorId?: string | null): Promise<void> {
  try {
    const config = await getConfig(orgId);
    if (!config) return;
    const req = await prisma.blmRequest.findFirst({ where: { id: requestId, organizationId: orgId } });
    if (!req || req.asanaTaskGid) return;
    const auth = await resolveAuth(orgId, actorId ?? null, config);
    if (!auth) return;
    // โปรเจกต์ Asana ที่เลือกเฉพาะคำขอนี้ (ตารางอาจยังไม่ถูกสร้าง = ใช้ค่าเริ่มต้น)
    let target: { projectGid: string } | null = null;
    try {
      target = await prisma.blmRequestAsana.findUnique({ where: { requestId: req.id }, select: { projectGid: true } });
    } catch (e) {
      if (!isMissingTable(e)) throw e;
    }
    const projectGid = target?.projectGid || config.projectGid;
    if (!projectGid) return;
    try {
      const project = await findProject(orgId, req.projectId);
      let assigneeEmail: string | null = null;
      if (req.assigneeId) {
        const u = await prisma.user.findFirst({ where: { id: req.assigneeId, organizationId: orgId }, select: { email: true } });
        assigneeEmail = u?.email ?? null;
      }
      const { name, notes } = buildTaskPayload(req, { name: project?.name ?? "-" }, req.vendorDomain, "");
      const t = await asActor(auth, (token) => createTask(token, {
        projectGid, name, notes, assigneeEmail, dueOn: fmtDue(req.dueDate),
      }));
      await prisma.blmRequest.update({
        where: { id: req.id },
        data: { asanaTaskGid: t.gid, asanaTaskUrl: t.permalink_url, asanaSyncedAt: new Date(), asanaSyncError: "" },
      });
      await addEvent({
        organizationId: orgId, requestId: req.id, type: "ASANA", source: "system",
        note: t.assigneeDropped ? "สร้างงานใน Asana แล้ว (ไม่สามารถกำหนดผู้รับผิดชอบใน Asana ได้)" : "สร้างงานใน Asana แล้ว",
      });
    } catch (e) {
      await prisma.blmRequest.update({ where: { id: req.id }, data: { asanaSyncError: shortErr(e) } }).catch(() => {});
    }
  } catch {
    /* ไม่ throw */
  }
}

/** ผลของการส่งการเปลี่ยนแปลงไป Asana — ผู้เรียกที่ไม่สนใจผลไม่ต้องอ่านค่า */
export type PushChangeResult =
  | { ok: true }
  | { ok: false; reason: "no_token" | "no_task" | "task_gone" | "error"; message: string };

/**
 * ส่งการเปลี่ยนแปลงของคำขอไป Asana — opts.actorId = คนที่ทำ (ใช้บัญชี Asana ของคนนั้นถ้าเชื่อมไว้)
 * ไม่มี actorId (งานระบบ: ตรวจลิงก์, นำเข้าชีท) = token กลาง
 */
export async function pushRequestChange(
  orgId: string, requestId: string, note: string, opts?: { actorId?: string | null },
): Promise<PushChangeResult> {
  try {
    const config = await getConfig(orgId);
    const req = await prisma.blmRequest.findFirst({ where: { id: requestId, organizationId: orgId } });
    if (!req || !req.asanaTaskGid) return { ok: false, reason: "no_task", message: "คำขอนี้ไม่มีงานใน Asana" };
    const auth = await resolveAuth(orgId, opts?.actorId, config);
    if (!auth) return { ok: false, reason: "no_token", message: "ยังไม่ได้เชื่อมต่อ Asana" };
    const taskGid = req.asanaTaskGid;
    try {
      // อ่านด้วย token กลาง — token ผู้ใช้ที่มองไม่เห็นงานจะได้ 404 แล้วถูกเข้าใจว่างานถูกลบ
      const remote = await getTask(auth.read, taskGid);
      if (!remote) {
        await prisma.blmRequest.update({
          where: { id: req.id },
          data: { asanaTaskGid: null, asanaTaskUrl: "", asanaSyncError: "งานถูกลบใน Asana" },
        });
        await markSheetDirty(orgId);
        return { ok: false, reason: "task_gone", message: "งานถูกลบใน Asana" };
      }
      const fields: Record<string, unknown> = {};
      const due = fmtDue(req.dueDate);
      if ((remote.due_on ?? null) !== due) fields.due_on = due;
      if (req.assigneeId) {
        const u = await prisma.user.findFirst({ where: { id: req.assigneeId, organizationId: orgId }, select: { email: true } });
        if (u?.email && (remote.assignee?.email ?? "").toLowerCase() !== u.email.toLowerCase()) fields.assignee = u.email;
      }
      const shouldComplete = COMPLETED_STATUSES.includes(req.status);
      // งานถูกกดเสร็จใน Asana ขณะคำขอยังเปิดอยู่ และคำขอนี้ไม่เคยถูกปิดจากระบบเรา = มีคนกดเสร็จเอง
      // → ไม่เปิดงานกลับ แล้วรับสถานะเสร็จเข้าระบบแทน (คำขอที่เคยถูกปฏิเสธ/ยกเลิกแล้วส่งใหม่ ยังเปิดงานกลับเหมือนเดิม)
      let humanCompleted = false;
      if (remote.completed && (req.status === "APPROVED" || req.status === "IN_PROGRESS")) {
        const closedByUs = await prisma.blmRequestEvent.findFirst({
          where: { organizationId: orgId, requestId: req.id, type: "STATUS", toStatus: { in: ["REJECTED", "CANCELLED"] } },
          select: { id: true },
        });
        humanCompleted = !closedByUs;
      }
      if (!!remote.completed !== shouldComplete && !humanCompleted) fields.completed = shouldComplete;
      if (Object.keys(fields).length > 0) {
        const lastToken = auth.write[auth.write.length - 1];
        await asActor(auth, async (token) => {
          try {
            await updateTask(token, taskGid, fields);
          } catch (e) {
            // ไม่มีสิทธิ์ = ให้ asActor ลอง token ถัดไปด้วยข้อมูลครบชุดก่อน (token กลางอาจตั้งผู้รับผิดชอบได้)
            // ตัดผู้รับผิดชอบทิ้งเฉพาะกับ token สุดท้าย
            if (!fields.assignee) throw e;
            if (isPermissionError(e) && (token !== lastToken || !/assignee/i.test((e as Error).message))) throw e;
            // ผู้รับผิดชอบไม่อยู่ใน workspace — ลองใหม่โดยไม่ใส่
            const rest = { ...fields };
            delete rest.assignee;
            if (Object.keys(rest).length > 0) await updateTask(token, taskGid, rest);
          }
        });
      }
      // จดสถานะเสร็จ/เปิดงานทันทีที่ Asana รับแล้ว — คอมเมนต์ที่ส่งไม่ผ่านต้องไม่ทำให้สถานะในระบบค้างผิด
      if ("completed" in fields) {
        await prisma.blmRequest.update({ where: { id: req.id }, data: { asanaCompleted: shouldComplete, asanaSyncedAt: new Date() } });
        await markSheetDirty(orgId);
      }
      if (note) await asActor(auth, (token) => addComment(token, taskGid, note));
      await prisma.blmRequest.update({ where: { id: req.id }, data: { asanaSyncedAt: new Date(), asanaSyncError: "" } });
      if (humanCompleted) await applyAsanaTask(orgId, remote);
      return { ok: true };
    } catch (e) {
      await prisma.blmRequest.update({ where: { id: req.id }, data: { asanaSyncError: shortErr(e) } }).catch(() => {});
      return { ok: false, reason: "error", message: shortErr(e) };
    }
  } catch (e) {
    return { ok: false, reason: "error", message: shortErr(e) }; /* ไม่ throw */
  }
}

/** Deletes the request's Asana task. ok when there is no task, or the task is already gone. transient = worth retrying (network / timeout, 429, 5xx). */
export async function deleteRequestTask(
  orgId: string,
  requestId: string,
): Promise<{ ok: true } | { ok: false; transient: boolean; message: string }> {
  try {
    const config = await getConfig(orgId);
    const token = resolveToken(config);
    if (!config || !token) return { ok: false, transient: false, message: "ยังไม่ได้เชื่อมต่อ Asana" };
    const req = await prisma.blmRequest.findFirst({ where: { id: requestId, organizationId: orgId } });
    if (!req || !req.asanaTaskGid) return { ok: true };
    try {
      await deleteTask(token, req.asanaTaskGid); // 404 = งานหายไปแล้ว นับว่าสำเร็จ
      return { ok: true };
    } catch (e) {
      const transient = e instanceof AsanaError && (e.status === 0 || e.status === 429 || e.status >= 500);
      return { ok: false, transient, message: shortErr(e) };
    }
  } catch (e) {
    return { ok: false, transient: false, message: shortErr(e) };
  }
}

export async function applyAsanaTask(
  orgId: string,
  task: AsanaTask | { gid: string; deleted: true },
): Promise<void> {
  const req = await prisma.blmRequest.findFirst({ where: { organizationId: orgId, asanaTaskGid: task.gid } });
  if (!req) return;

  if ("deleted" in task) {
    await prisma.blmRequest.update({
      where: { id: req.id },
      data: { asanaTaskGid: null, asanaTaskUrl: "", asanaSyncError: "งานถูกลบใน Asana" },
    });
    await markSheetDirty(orgId);
    await addEvent({ organizationId: orgId, requestId: req.id, type: "ASANA", source: "asana", note: "งานถูกลบใน Asana" });
    return;
  }

  const data: Record<string, unknown> = {};
  const notes: string[] = [];

  const decision = decideAsanaApply({
    status: req.status, liveUrl: req.liveUrl, asanaCompleted: req.asanaCompleted, taskCompleted: !!task.completed,
  });
  const completed = decision.asanaCompleted;
  if (completed !== req.asanaCompleted) {
    data.asanaCompleted = completed;
    notes.push(completed ? "งานใน Asana เสร็จแล้ว" : "งานใน Asana ถูกเปิดใหม่");
  }

  if (task.due_on !== undefined) {
    const newDue = task.due_on ? new Date(`${task.due_on}T12:00:00.000Z`) : null;
    if (fmtDue(newDue) !== fmtDue(req.dueDate)) {
      data.dueDate = newDue;
      notes.push(`กำหนดส่งเปลี่ยนเป็น ${task.due_on ?? "ไม่มี"}`);
    }
  }

  const email = task.assignee?.email?.toLowerCase();
  if (email) {
    const u = await prisma.user.findFirst({
      where: { organizationId: orgId, email: { equals: email, mode: "insensitive" } },
      select: { id: true, name: true },
    });
    if (u && u.id !== req.assigneeId) {
      data.assigneeId = u.id;
      notes.push(`ผู้รับผิดชอบเปลี่ยนเป็น ${u.name ?? email}`);
    }
  }

  let statusChange: { from: string; to: string } | null = null;
  if (decision.nextStatus) {
    data.status = decision.nextStatus;
    data.publishedAt = new Date();
    statusChange = { from: req.status, to: "PUBLISHED" };
  }
  if (task.permalink_url && task.permalink_url !== req.asanaTaskUrl) data.asanaTaskUrl = task.permalink_url;
  if (req.asanaSyncError) data.asanaSyncError = "";

  if (Object.keys(data).length === 0) return;
  // เปลี่ยนเฉพาะ asanaSyncError (รีเซ็ต) = ไม่มีผลกับข้อมูลในชีท
  const sheetRelevant = Object.keys(data).some((k) => k !== "asanaSyncError");
  data.asanaSyncedAt = new Date();
  if (statusChange) {
    // เปลี่ยนสถานะเฉพาะเมื่อสถานะยังเป็นค่าที่อ่านมา — กันเขียนทับการเปลี่ยนสถานะที่เกิดพร้อมกันในระบบ
    const r = await prisma.blmRequest.updateMany({ where: { id: req.id, organizationId: orgId, status: req.status }, data });
    if (r.count !== 1) return;
  } else {
    await prisma.blmRequest.update({ where: { id: req.id }, data });
  }
  if (sheetRelevant) await markSheetDirty(orgId);

  if (statusChange) {
    await addEvent({
      organizationId: orgId, requestId: req.id, type: "STATUS", source: "asana",
      fromStatus: statusChange.from, toStatus: statusChange.to,
      note: decision.note,
    });
  }
  const other = notes.filter((n) => !(statusChange && n === "งานใน Asana เสร็จแล้ว"));
  if (other.length) {
    await addEvent({ organizationId: orgId, requestId: req.id, type: "ASANA", source: "asana", note: other.join(" · ") });
  }
}

export async function refreshFromAsana(orgId: string, opts: { minIntervalMs?: number; budgetMs?: number } = {}): Promise<void> {
  const minIntervalMs = opts.minIntervalMs ?? 60_000;
  try {
    const config = await getConfig(orgId);
    const token = resolveToken(config);
    if (!config || !token) return;
    const now = new Date();
    const claim = await prisma.blmAsanaConfig.updateMany({
      where: {
        organizationId: orgId,
        OR: [{ lastSyncAt: null }, { lastSyncAt: { lt: new Date(now.getTime() - minIntervalMs) } }],
      },
      data: { lastSyncAt: now },
    });
    if (claim.count === 0) return;

    let lastError = "";
    // หยุดเริ่มงานใหม่เมื่อใกล้ครบเวลา (ผู้เรียกรอแค่ ~5 วินาที แล้ว serverless อาจถูกพักกลางคัน)
    const stopAt = Date.now() + (opts.budgetMs ?? 4000);
    try {
      const since = config.lastSyncAt
        ? new Date(config.lastSyncAt.getTime() - 10 * 60_000)
        : new Date(now.getTime() - 30 * 86_400_000);
      const tasks = config.projectGid ? await listProjectTasks(token, config.projectGid, since.toISOString()) : [];
      if (tasks.length) {
        const tracked = await prisma.blmRequest.findMany({
          where: { organizationId: orgId, asanaTaskGid: { in: tasks.map((t) => t.gid) } },
          select: { asanaTaskGid: true },
        });
        const set = new Set(tracked.map((r) => r.asanaTaskGid));
        for (const t of tasks) {
          if (set.has(t.gid)) await applyAsanaTask(orgId, t).catch((e) => { lastError = shortErr(e); });
        }
      }
      // เฉพาะคำขอที่สร้างเกิน 2 นาที — คำขอใหม่กำลังสร้างงานอยู่ใน POST เอง (กันงานซ้ำใน Asana)
      const missing = await prisma.blmRequest.findMany({
        where: {
          organizationId: orgId, asanaTaskGid: null, status: { in: ["REQUESTED", "APPROVED", "IN_PROGRESS"] },
          createdAt: { lt: new Date(now.getTime() - 120_000) },
        },
        orderBy: { createdAt: "asc" },
        take: 10,
        select: { id: true },
      });
      for (const m of missing) {
        if (Date.now() >= stopAt) break;
        await ensureAsanaTask(orgId, m.id);
      }
      await pollOtherProjects(orgId, token, stopAt);
    } catch (e) {
      lastError = shortErr(e);
      // ดึงรายการงานไม่สำเร็จ — คืนเวลาซิงก์เดิม เพื่อให้รอบถัดไปดึงช่วงเวลาเดิมซ้ำ ไม่ข้ามการเปลี่ยนแปลง
      await prisma.blmAsanaConfig
        .updateMany({ where: { organizationId: orgId, lastSyncAt: now }, data: { lastSyncAt: config.lastSyncAt } })
        .catch(() => {});
    }
    await prisma.blmAsanaConfig.update({ where: { organizationId: orgId }, data: { lastError } }).catch(() => {});
  } catch {
    /* ไม่ throw */
  }
}

/** ดึงสถานะงานของคำขอที่อยู่ในโปรเจกต์ Asana อื่น (ไม่ใช่โปรเจกต์เริ่มต้น) ทีละไม่กี่งานต่อรอบ */
async function pollOtherProjects(orgId: string, token: string, stopAt: number): Promise<void> {
  try {
    // เลือกคำขอที่ยังเปิดอยู่ก่อน — แถวของคำขอที่ปิดแล้วจะไม่มาแย่งคิวจนงานที่เปิดอยู่ไม่ถูกตรวจ
    const active = await prisma.blmRequest.findMany({
      where: { organizationId: orgId, asanaTaskGid: { not: null }, status: { in: ["REQUESTED", "APPROVED", "IN_PROGRESS"] } },
      select: { id: true, asanaTaskGid: true },
    });
    if (!active.length) return;
    const gidOf = new Map(active.map((r) => [r.id, r.asanaTaskGid]));
    const rows = await prisma.blmRequestAsana.findMany({
      where: { organizationId: orgId, requestId: { in: active.map((r) => r.id) } },
      orderBy: [{ lastCheckedAt: { sort: "asc", nulls: "first" } }],
      take: 8,
    });
    for (const row of rows) {
      if (Date.now() >= stopAt) break;
      const gid = gidOf.get(row.requestId);
      if (!gid) continue;
      try {
        const task = await getTask(token, gid);
        if (task) await applyAsanaTask(orgId, task);
      } catch {
        /* งานเดียวพลาดต้องไม่หยุดงานอื่น */
      }
      await prisma.blmRequestAsana.update({ where: { id: row.id }, data: { lastCheckedAt: new Date() } }).catch(() => {});
    }
  } catch (e) {
    if (!isMissingTable(e)) { /* ไม่ throw */ }
  }
}
