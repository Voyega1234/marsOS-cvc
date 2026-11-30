/**
 * Website Monitor: the people who look after a site (wm_people) and which monitor each one owns (wm_monitor_owners).
 * Both tables are created by hand later (scripts/sql/add-website-monitor-owner-tables.sql), so every read here
 * answers "nobody" and every write says so in Thai while they do not exist. Nothing else in the module depends on them.
 */
import { prisma } from "@/lib/prisma";
import { normalizeSlackMemberId, type SlackMention } from "./slack";
import type { OwnerDto, PersonDto } from "./types";
import { WmError, isMissingStorage, str } from "./util";

export const MAX_OWNERS_PER_MONITOR = 10;

const NOT_READY_MESSAGE = "ยังไม่ได้สร้างตารางผู้ดูแลในฐานข้อมูล (รัน scripts/sql/add-website-monitor-owner-tables.sql ก่อน)";

/** While the owner tables are not created yet, they are asked for at most once in ten minutes (keeps the error log quiet). */
let ownerTablesMissingUntil = 0;

function tablesKnownMissing(): boolean {
  return Date.now() < ownerTablesMissingUntil;
}

/** True (and remembers it) when the error means the owner tables do not exist; false for any other error. */
function noteMissing(e: unknown): boolean {
  if (!isMissingStorage(e)) return false;
  ownerTablesMissingUntil = Date.now() + 10 * 60_000;
  return true;
}

function notReady(): WmError {
  return new WmError(NOT_READY_MESSAGE, 503);
}

/** Owners (id + name) of each monitor. Empty map while the tables are missing. */
export async function loadOwnersByMonitor(monitorIds: string[]): Promise<Map<string, OwnerDto[]>> {
  const out = new Map<string, OwnerDto[]>();
  if (!monitorIds.length || tablesKnownMissing()) return out;
  try {
    const links = await prisma.wmMonitorOwner.findMany({ where: { monitorId: { in: monitorIds } }, select: { monitorId: true, personId: true } });
    if (!links.length) return out;
    const people = await prisma.wmPerson.findMany({
      where: { id: { in: Array.from(new Set(links.map((l) => l.personId))) } },
      select: { id: true, name: true },
    });
    const byId = new Map(people.map((p) => [p.id, p]));
    for (const l of links) {
      const p = byId.get(l.personId);
      if (!p) continue;
      const list = out.get(l.monitorId) ?? [];
      list.push({ id: p.id, name: p.name });
      out.set(l.monitorId, list);
    }
    for (const list of Array.from(out.values())) list.sort((a, b) => a.name.localeCompare(b.name));
    return out;
  } catch (e) {
    if (noteMissing(e)) return new Map();
    throw e;
  }
}

/** Who to tag (Slack member id + name) for each monitor (cron). Empty map while the tables are missing; other errors are thrown. */
export async function loadMentions(monitorIds: string[]): Promise<Map<string, SlackMention[]>> {
  const out = new Map<string, SlackMention[]>();
  if (!monitorIds.length || tablesKnownMissing()) return out;
  try {
    const links = await prisma.wmMonitorOwner.findMany({ where: { monitorId: { in: monitorIds } }, select: { monitorId: true, personId: true } });
    if (!links.length) return out;
    const people = await prisma.wmPerson.findMany({
      where: { id: { in: Array.from(new Set(links.map((l) => l.personId))) } },
      select: { id: true, name: true, slackMemberId: true },
    });
    const byId = new Map(people.map((p) => [p.id, p]));
    for (const l of links) {
      const p = byId.get(l.personId);
      if (!p) continue;
      const list = out.get(l.monitorId) ?? [];
      list.push({ memberId: p.slackMemberId, name: p.name });
      out.set(l.monitorId, list);
    }
    for (const list of Array.from(out.values())) list.sort((a, b) => a.name.localeCompare(b.name));
    return out;
  } catch (e) {
    if (noteMissing(e)) return new Map();
    throw e;
  }
}

/** Removes the owner rows of these monitors. Best effort, like the domain cleanup. */
export async function dropOwnerRows(monitorIds: string[]): Promise<void> {
  if (!monitorIds.length || tablesKnownMissing()) return;
  try {
    await prisma.wmMonitorOwner.deleteMany({ where: { monitorId: { in: monitorIds } } });
  } catch (e) {
    if (!noteMissing(e)) console.warn("[website-monitor] Owner cleanup failed:", e instanceof Error ? e.message : e);
  }
}

/**
 * The requested person ids that belong to the organization (unknown ids are ignored, at most 10).
 * Asking for nobody always works; asking for somebody while the tables are missing is an error.
 */
export async function resolveOwnerIds(orgId: string, ownerIds: unknown): Promise<string[]> {
  const wanted = Array.isArray(ownerIds)
    ? Array.from(new Set(ownerIds.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 64)))
    : [];
  if (!wanted.length) return [];
  if (tablesKnownMissing()) throw notReady();
  try {
    const rows = await prisma.wmPerson.findMany({ where: { organizationId: orgId, id: { in: wanted } }, select: { id: true } });
    const ok = new Set(rows.map((r) => r.id));
    return wanted.filter((id) => ok.has(id)).slice(0, MAX_OWNERS_PER_MONITOR);
  } catch (e) {
    if (noteMissing(e)) throw notReady();
    throw e;
  }
}

/** Replaces the owners of these monitors with the given (already resolved) person ids. Clearing owners while the tables are missing is a no-op. */
export async function setOwners(monitorIds: string[], personIds: string[]): Promise<void> {
  if (!monitorIds.length) return;
  if (tablesKnownMissing()) {
    if (!personIds.length) return;
    throw notReady();
  }
  try {
    const ops = [prisma.wmMonitorOwner.deleteMany({ where: { monitorId: { in: monitorIds } } })];
    if (personIds.length) {
      const data = monitorIds.flatMap((monitorId) => personIds.map((personId) => ({ monitorId, personId })));
      await prisma.$transaction([...ops, prisma.wmMonitorOwner.createMany({ data, skipDuplicates: true })]);
    } else {
      await prisma.$transaction(ops);
    }
  } catch (e) {
    if (noteMissing(e)) {
      if (!personIds.length) return;
      throw notReady();
    }
    throw e;
  }
}

export async function listPeople(orgId: string): Promise<PersonDto[]> {
  if (tablesKnownMissing()) return [];
  try {
    const people = await prisma.wmPerson.findMany({ where: { organizationId: orgId }, orderBy: [{ name: "asc" }, { createdAt: "asc" }] });
    if (!people.length) return [];
    const links = await prisma.wmMonitorOwner.findMany({ where: { personId: { in: people.map((p) => p.id) } }, select: { personId: true } });
    const counts = new Map<string, number>();
    for (const l of links) counts.set(l.personId, (counts.get(l.personId) ?? 0) + 1);
    return people.map((p) => ({ id: p.id, name: p.name, slackMemberId: p.slackMemberId, monitorCount: counts.get(p.id) ?? 0 }));
  } catch (e) {
    if (noteMissing(e)) return [];
    throw e;
  }
}

export async function createPerson(orgId: string, body: Record<string, unknown>): Promise<PersonDto> {
  const name = str(body.name, 200);
  if (name.length < 1 || name.length > 80) throw new WmError("ชื่อต้องยาว 1–80 ตัวอักษร", 400);
  const slackMemberId = normalizeSlackMemberId(typeof body.slackMemberId === "string" ? body.slackMemberId : "");
  if (!slackMemberId) throw new WmError("Slack Member ID ไม่ถูกต้อง (ต้องขึ้นต้นด้วย U หรือ W เช่น U012ABCDEF)", 400);
  if (tablesKnownMissing()) throw notReady();
  try {
    const dup = await prisma.wmPerson.findFirst({ where: { organizationId: orgId, slackMemberId }, select: { id: true } });
    if (dup) throw new WmError("มี Slack Member ID นี้อยู่ในรายชื่อแล้ว", 409);
    const p = await prisma.wmPerson.create({ data: { organizationId: orgId, name, slackMemberId } });
    return { id: p.id, name: p.name, slackMemberId: p.slackMemberId, monitorCount: 0 };
  } catch (e) {
    if (noteMissing(e)) throw notReady();
    if ((e as { code?: unknown } | null)?.code === "P2002") throw new WmError("มี Slack Member ID นี้อยู่ในรายชื่อแล้ว", 409);
    throw e;
  }
}

export async function deletePerson(orgId: string, id: string): Promise<void> {
  if (tablesKnownMissing()) throw notReady();
  try {
    const p = await prisma.wmPerson.findFirst({ where: { id, organizationId: orgId }, select: { id: true } });
    if (!p) throw new WmError("ไม่พบผู้ดูแลที่ต้องการ", 404);
    await prisma.$transaction([
      prisma.wmMonitorOwner.deleteMany({ where: { personId: id } }),
      prisma.wmPerson.deleteMany({ where: { id, organizationId: orgId } }),
    ]);
  } catch (e) {
    if (noteMissing(e)) throw notReady();
    throw e;
  }
}
