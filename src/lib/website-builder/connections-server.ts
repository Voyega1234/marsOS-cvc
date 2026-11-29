/**
 * WordPress connections. The application password is encrypted before it is stored and is never
 * returned, logged or put in an error message. Every function takes the organization id first.
 * No import from @/lib/auth, so tests can call it directly.
 */
import { prisma } from "@/lib/prisma";
import { decrypt, encrypt } from "@/lib/crypto";
import { readCapped } from "@/lib/upload-article/safe-fetch";
import {
  CONNECTION_ROLES, CONNECTION_STATUSES, statusOf,
  type ConnectionDto, type WpCapabilities,
} from "./types";
import type { ConnectionInput } from "./validate";
import { assertWpUrlAllowed, wbWpFetch } from "./net";
import { WbError, readJson } from "./util";
import { customerNames } from "./projects-server";

type ConnRow = Awaited<ReturnType<typeof prisma.wbWpConnection.findFirstOrThrow>>;

export function maskUsername(u: string): string {
  const chars = Array.from(u);
  if (chars.length <= 2) return "***";
  return `${chars.slice(0, 2).join("")}***`;
}

function parseCapabilities(raw: string): WpCapabilities | null {
  const c = readJson<Partial<WpCapabilities>>(raw, {});
  if (typeof c.checkedAt !== "string") return null;
  return {
    wpRestOk: c.wpRestOk === true,
    authOk: c.authOk === true,
    isAdmin: c.isAdmin === true,
    siteName: typeof c.siteName === "string" ? c.siteName : "",
    elementor: c.elementor === true,
    elementorPro: c.elementorPro === true,
    yoast: c.yoast === true,
    bridge: c.bridge === true,
    ...(c.bridgeStatus !== undefined ? { bridgeStatus: c.bridgeStatus } : {}),
    checkedAt: c.checkedAt,
  };
}

/** Row to DTO. appPasswordEnc and bridgeKeyEnc are deliberately not read here. */
export function toConnectionDto(r: ConnRow, customerName: string): ConnectionDto {
  return {
    id: r.id,
    customerId: r.customerId,
    customerName,
    name: r.name,
    role: statusOf(CONNECTION_ROLES, r.role, "DESTINATION"),
    siteUrl: r.siteUrl,
    usernameMasked: maskUsername(r.username),
    hasPassword: r.appPasswordEnc.length > 0,
    status: statusOf(CONNECTION_STATUSES, r.status, "UNVERIFIED"),
    capabilities: parseCapabilities(r.capabilities),
    lastCheckedAt: r.lastCheckedAt ? r.lastCheckedAt.toISOString() : null,
    lastError: r.lastError,
    revokedAt: r.revokedAt ? r.revokedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
  };
}

async function dtoFor(orgId: string, r: ConnRow): Promise<ConnectionDto> {
  const names = r.customerId ? await customerNames(orgId, [r.customerId]) : new Map<string, string>();
  return toConnectionDto(r, r.customerId ? names.get(r.customerId) ?? "" : "");
}

async function getRow(orgId: string, id: string): Promise<ConnRow> {
  const r = await prisma.wbWpConnection.findFirst({ where: { id, organizationId: orgId } });
  if (!r) throw new WbError("ไม่พบการเชื่อมต่อ", 404);
  return r;
}

export async function listConnections(orgId: string): Promise<ConnectionDto[]> {
  const rows = await prisma.wbWpConnection.findMany({
    where: { organizationId: orgId },
    orderBy: [{ createdAt: "desc" }],
    take: 200,
  });
  const names = await customerNames(orgId, rows.map((r) => r.customerId).filter((x): x is string => !!x));
  return rows.map((r) => toConnectionDto(r, r.customerId ? names.get(r.customerId) ?? "" : ""));
}

export async function createConnection(orgId: string, userId: string, input: ConnectionInput): Promise<ConnectionDto> {
  await assertWpUrlAllowed(input.siteUrl);
  if (input.customerId) {
    const c = await prisma.wbCustomer.findFirst({ where: { id: input.customerId, organizationId: orgId }, select: { id: true } });
    if (!c) throw new WbError("ไม่พบลูกค้า", 404);
  }
  const r = await prisma.wbWpConnection.create({
    data: {
      organizationId: orgId,
      customerId: input.customerId,
      name: input.name,
      role: input.role,
      siteUrl: input.siteUrl,
      username: input.username,
      appPasswordEnc: encrypt(input.appPassword),
      status: "UNVERIFIED",
      createdById: userId,
    },
  });
  return dtoFor(orgId, r);
}

export async function updateConnection(
  orgId: string, id: string, input: { name?: string; role?: ConnectionInput["role"]; customerId?: string | null },
): Promise<ConnectionDto> {
  const cur = await getRow(orgId, id);
  if (cur.status === "REVOKED") throw new WbError("การเชื่อมต่อนี้ถูกยกเลิกแล้ว", 409);
  if (input.customerId) {
    const c = await prisma.wbCustomer.findFirst({ where: { id: input.customerId, organizationId: orgId }, select: { id: true } });
    if (!c) throw new WbError("ไม่พบลูกค้า", 404);
  }
  const r = await prisma.wbWpConnection.update({
    where: { id: cur.id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.role !== undefined ? { role: input.role } : {}),
      ...(input.customerId !== undefined ? { customerId: input.customerId } : {}),
    },
  });
  return dtoFor(orgId, r);
}

/** Replaces the stored password. The connection goes back to "not tested" until the next test. */
export async function replacePassword(orgId: string, id: string, appPassword: string): Promise<ConnectionDto> {
  const cur = await getRow(orgId, id);
  if (cur.status === "REVOKED") throw new WbError("การเชื่อมต่อนี้ถูกยกเลิกแล้ว", 409);
  const r = await prisma.wbWpConnection.update({
    where: { id: cur.id },
    data: { appPasswordEnc: encrypt(appPassword), status: "UNVERIFIED", lastError: null },
  });
  return dtoFor(orgId, r);
}

/**
 * Revoke: status REVOKED, revokedAt set, both stored secrets overwritten with "".
 * Only an admin or the person who created the connection may do it (when `actor` is given).
 */
export async function revokeConnection(
  orgId: string, id: string, actor?: { userId: string; isAdmin: boolean },
): Promise<ConnectionDto> {
  const cur = await getRow(orgId, id);
  if (actor && !actor.isAdmin && cur.createdById !== actor.userId) {
    throw new WbError("ยกเลิกได้เฉพาะผู้สร้างการเชื่อมต่อหรือผู้ดูแลระบบ", 403);
  }
  const r = await prisma.wbWpConnection.update({
    where: { id: cur.id },
    data: { status: "REVOKED", revokedAt: new Date(), appPasswordEnc: "", bridgeKeyEnc: "", lastError: null },
  });
  return dtoFor(orgId, r);
}

async function readJsonBody(res: Response): Promise<unknown> {
  const bytes = await readCapped(res, 2_000_000);
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: false }).decode(bytes));
  } catch {
    return null;
  }
}

interface TestOutcome {
  caps: WpCapabilities;
  error: string | null;
}

async function runChecks(siteUrl: string, username: string, appPassword: string): Promise<TestOutcome> {
  const caps: WpCapabilities = {
    wpRestOk: false, authOk: false, isAdmin: false, siteName: "",
    elementor: false, elementorPro: false, yoast: false, bridge: false,
    checkedAt: new Date().toISOString(),
  };
  const conn = { siteUrl, username, appPassword };
  try {
    await assertWpUrlAllowed(siteUrl);

    const index = await wbWpFetch(conn, "/");
    if (!index.ok) {
      return { caps, error: `ไม่พบ WordPress REST API ที่ URL นี้ (HTTP ${index.status})` };
    }
    const body = (await readJsonBody(index)) as { namespaces?: unknown; name?: unknown } | null;
    if (!body || !Array.isArray(body.namespaces)) {
      return { caps, error: "URL นี้ตอบกลับไม่ใช่ WordPress REST API" };
    }
    const ns = body.namespaces.filter((x): x is string => typeof x === "string");
    caps.wpRestOk = true;
    caps.siteName = typeof body.name === "string" ? body.name.slice(0, 200) : "";
    caps.elementor = ns.some((n) => n.startsWith("elementor/"));
    caps.elementorPro = ns.some((n) => n.startsWith("elementor-pro/"));
    caps.yoast = ns.includes("yoast/v1");
    caps.bridge = ns.includes("marsos-bridge/v1");

    const me = await wbWpFetch(conn, "/wp/v2/users/me?context=edit");
    if (me.status === 401 || me.status === 403) {
      return { caps, error: "ชื่อผู้ใช้หรือ Application Password ไม่ถูกต้อง" };
    }
    if (me.status !== 200) {
      return { caps, error: `ตรวจสิทธิ์ผู้ใช้ไม่สำเร็จ (HTTP ${me.status})` };
    }
    caps.authOk = true;
    const user = (await readJsonBody(me)) as { capabilities?: Record<string, unknown>; roles?: unknown } | null;
    const roles = Array.isArray(user?.roles) ? user.roles : [];
    caps.isAdmin = user?.capabilities?.manage_options === true || roles.includes("administrator");
    if (!caps.isAdmin) {
      return { caps, error: "ผู้ใช้นี้ไม่ใช่ผู้ดูแลระบบ (administrator) — ต้องใช้บัญชีที่มีสิทธิ์ manage_options" };
    }

    if (caps.bridge) {
      try {
        const st = await wbWpFetch(conn, "/marsos-bridge/v1/status");
        if (st.ok) caps.bridgeStatus = await readJsonBody(st);
      } catch {
        // The bridge status is optional: a failure here never fails the test.
      }
    }
    return { caps, error: null };
  } catch (e) {
    const msg = e instanceof WbError ? e.message : "เชื่อมต่อเว็บไม่ได้";
    return { caps, error: msg.split(appPassword).join("***").slice(0, 300) };
  }
}

/** Tests the connection and stores the result (status, capabilities, last error). */
export async function testConnection(orgId: string, id: string): Promise<ConnectionDto> {
  const cur = await getRow(orgId, id);
  if (cur.status === "REVOKED" || !cur.appPasswordEnc) throw new WbError("การเชื่อมต่อนี้ถูกยกเลิกแล้ว", 409);
  let password: string;
  try {
    password = decrypt(cur.appPasswordEnc);
  } catch {
    const r = await prisma.wbWpConnection.update({
      where: { id: cur.id },
      data: { status: "ERROR", lastCheckedAt: new Date(), lastError: "อ่านรหัสที่บันทึกไว้ไม่ได้ กรุณาเปลี่ยนรหัสใหม่" },
    });
    return dtoFor(orgId, r);
  }
  const out = await runChecks(cur.siteUrl, cur.username, password);
  const r = await prisma.wbWpConnection.update({
    where: { id: cur.id },
    data: {
      status: out.error ? "ERROR" : "CONNECTED",
      capabilities: JSON.stringify(out.caps),
      lastCheckedAt: new Date(),
      lastError: out.error,
    },
  });
  return dtoFor(orgId, r);
}
