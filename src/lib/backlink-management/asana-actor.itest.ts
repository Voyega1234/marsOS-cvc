/**
 * ทดสอบรวม: งานใน Asana ใช้บัญชีของคนที่ทำ (ปุ่ม "เชื่อม Asana") + หมายเหตุลง description + ช่องไฟล์แนบ
 * ฐานข้อมูล LOCAL เท่านั้น (ต้องรัน scripts/sql/add-blm-asana-user-token.sql และ add-blm-attachment-category.sql ในเครื่องก่อน)
 * Asana เป็นของจำลองในหน่วยความจำ — ไม่ยิงออกเน็ต
 * Run: LOCAL='postgresql://postgres:localdev@127.0.0.1:15432/plans_seo_local?schema=plans_seo_pipeline' \
 *      DATABASE_URL="$LOCAL" DIRECT_URL="$LOCAL" npx tsx src/lib/backlink-management/asana-actor.itest.ts
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";

let n = 0;
function ok(name: string) { n++; console.log("ok -", name); }

const ASANA = "https://app.asana.com/api/1.0";
const ORG_TOKEN = "itest-org-token";
const USER_TOKEN = "itest-user-token";

type FakeTask = { gid: string; completed: boolean; due_on: string | null; assignee: null; permalink_url: string; notes: string; html_notes: string };
const tasks = new Map<string, FakeTask>();
const calls: { method: string; path: string; token: string; body: any }[] = [];
/** token ที่ Asana จำลองตอบ 403 ทุกคำขอเขียน (จำลองผู้ใช้ไม่มีสิทธิ์ในโปรเจกต์) */
const denyWrites = new Set<string>();
let seq = 0;

function installFakeAsana() {
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(typeof input === "string" ? input : input?.url ?? input);
    if (!url.startsWith(ASANA)) throw new Error(`itest: ห้ามยิงออกนอก (${url.slice(0, 60)})`);
    const method = String(init?.method ?? "GET").toUpperCase();
    const path = url.slice(ASANA.length);
    const auth = String(new Headers(init?.headers).get("authorization") ?? "");
    const token = auth.replace(/^Bearer\s+/i, "");
    const body = init?.body && typeof init.body === "string" ? JSON.parse(init.body).data : null;
    calls.push({ method, path, token, body });
    if (method !== "GET" && denyWrites.has(token)) return reply(403, { errors: [{ message: "Forbidden" }] });
    if (method === "POST" && path.startsWith("/tasks?")) {
      const gid = `AT${Date.now()}${++seq}`;
      tasks.set(gid, { gid, completed: false, due_on: body?.due_on ?? null, assignee: null, permalink_url: `https://app.asana.com/0/0/${gid}`, notes: "", html_notes: "" });
      setNotes(tasks.get(gid)!, body);
      return reply(201, { data: { gid, permalink_url: tasks.get(gid)!.permalink_url } });
    }
    if (method === "GET" && /^\/projects\/[^/]+\/sections/.test(path)) return reply(200, { data: [] });
    const one = path.match(/^\/tasks\/([^/?]+)(\/stories)?(\?|$)/);
    if (one) {
      const t = tasks.get(decodeURIComponent(one[1]));
      if (!t) return reply(404, { errors: [{ message: "not found" }] });
      if (one[2]) return reply(201, { data: {} });
      if (method === "PUT") {
        const { notes: _n, html_notes: _h, ...rest } = body ?? {};
        Object.assign(t, rest);
        setNotes(t, body);
        return reply(200, { data: t });
      }
      return reply(200, { data: t });
    }
    if (method === "GET" && path.startsWith("/tasks?")) return reply(200, { data: [] });
    return reply(400, { errors: [{ message: "itest: ไม่รองรับ" }] });
  }) as typeof fetch;
}

// เหมือน Asana จริง: ตั้ง notes แล้ว html_notes ตามมา และกลับกัน
function setNotes(t: FakeTask, body: Record<string, unknown> | undefined) {
  const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  if (typeof body?.html_notes === "string") {
    t.html_notes = body.html_notes;
    t.notes = body.html_notes.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  } else if (typeof body?.notes === "string") {
    t.notes = body.notes;
    t.html_notes = `<body>${esc(body.notes)}</body>`;
  }
}

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  if (!url.includes("127.0.0.1")) {
    console.error("ปฏิเสธ: DATABASE_URL ไม่ใช่ฐานข้อมูล local (127.0.0.1) — ไม่รันเพื่อกันแตะข้อมูลจริง");
    process.exit(1);
  }
  installFakeAsana();
  process.env.ASANA_ACCESS_TOKEN = ORG_TOKEN;
  process.env.ASANA_OAUTH_CLIENT_ID = "itest-client";
  process.env.ASANA_OAUTH_CLIENT_SECRET = "itest-secret";
  process.env.WP_ENCRYPTION_KEY ||= "itest-encryption-key";

  const react = createRequire(`${process.cwd()}/`)("react") as { cache?: unknown };
  if (typeof react.cache !== "function") react.cache = <T,>(fn: T): T => fn;

  const { prisma } = await import("@/lib/prisma");
  const sync = await import("./asana-sync");
  const oauth = await import("./asana-oauth");
  const att = await import("./attachments-server");

  const stamp = Date.now();
  const orgId = `itest-actor-${stamp}`;
  const alice = `itest-alice-${stamp}`; // เชื่อม Asana แล้ว
  const bob = `itest-bob-${stamp}`; // ยังไม่เชื่อม
  const mkReq = (extra: Record<string, unknown> = {}) =>
    prisma.blmRequest.create({
      data: {
        organizationId: orgId, projectId: "itest-project", targetUrl: "https://example.test/p", budgetPeriod: "2026-12",
        requestedById: alice, status: "REQUESTED", notes: "", ...extra,
      },
    });
  const writes = (gid: string) => calls.filter((c) => c.method !== "GET" && c.path.startsWith(`/tasks/${gid}`));

  try {
    await prisma.blmAsanaConfig.create({ data: { organizationId: orgId, projectGid: "DEFAULT", projectName: "Default" } });
    await oauth.saveUserTokens(orgId, alice, {
      accessToken: USER_TOKEN, refreshToken: "itest-refresh", expiresInSec: 3600,
      user: { gid: "u1", name: "Alice A", email: "alice@example.test" },
    });

    // 0) เก็บ token แบบเข้ารหัส และสถานะไม่คืน token
    {
      const row = await prisma.blmAsanaUserToken.findUniqueOrThrow({ where: { userId: alice } });
      assert.ok(!row.accessTokenEnc.includes(USER_TOKEN) && !row.refreshTokenEnc.includes("itest-refresh"));
      const st = await oauth.getUserAsanaStatus(orgId, alice);
      assert.deepEqual(st, { available: true, connected: true, needsReconnect: false, name: "Alice A", email: "alice@example.test" });
      assert.equal((await oauth.getUserAsanaStatus(`${orgId}-other`, alice)).connected, false, "อีกองค์กรมองไม่เห็น");
      assert.equal(await oauth.getUserAsanaToken(`${orgId}-other`, alice), null);
      assert.equal(await oauth.getUserAsanaToken(orgId, alice), USER_TOKEN);
      ok("user token stored encrypted, scoped to org");
    }

    // 1) สร้างงาน: ใช้ token ของผู้ขอ (เชื่อมแล้ว) + หมายเหตุอยู่ใน description
    let gidA = "";
    let reqAId = "";
    {
      const r = await mkReq({ notes: "ขอ anchor แบบ brand เท่านั้น" });
      reqAId = r.id;
      calls.length = 0;
      await sync.ensureAsanaTask(orgId, r.id, alice);
      const after = await prisma.blmRequest.findUniqueOrThrow({ where: { id: r.id } });
      assert.ok(after.asanaTaskGid, `task created (error: ${after.asanaSyncError})`);
      gidA = after.asanaTaskGid!;
      const posts = calls.filter((c) => c.method === "POST" && c.path.startsWith("/tasks?"));
      assert.equal(posts.length, 1);
      assert.equal(posts[0].token, USER_TOKEN);
      assert.match(posts[0].body.notes, /ขอ anchor แบบ brand เท่านั้น/);
      ok("ensureAsanaTask: created with the connected user's token, notes in description");
    }

    // 2) ผู้ใช้ไม่มีสิทธิ์ (403) → สร้างด้วย token กลาง ครั้งเดียว ไม่ซ้ำ
    {
      const r = await mkReq();
      denyWrites.add(USER_TOKEN);
      calls.length = 0;
      await sync.ensureAsanaTask(orgId, r.id, alice);
      denyWrites.delete(USER_TOKEN);
      const after = await prisma.blmRequest.findUniqueOrThrow({ where: { id: r.id } });
      assert.ok(after.asanaTaskGid);
      const posts = calls.filter((c) => c.method === "POST" && c.path.startsWith("/tasks?"));
      assert.deepEqual(posts.map((c) => c.token), [USER_TOKEN, ORG_TOKEN]);
      assert.equal(Array.from(tasks.values()).filter((t) => t.gid === after.asanaTaskGid).length, 1);
      ok("ensureAsanaTask: 403 with user token falls back to org token once");
    }

    // 3) คนที่ยังไม่เชื่อม → token กลาง
    {
      const r = await mkReq({ requestedById: bob });
      calls.length = 0;
      await sync.ensureAsanaTask(orgId, r.id, bob);
      const posts = calls.filter((c) => c.method === "POST" && c.path.startsWith("/tasks?"));
      assert.deepEqual(posts.map((c) => c.token), [ORG_TOKEN]);
      ok("ensureAsanaTask: unconnected user uses org token");
    }

    // 3b) รอบอัตโนมัติ (ไม่มีคนกด) ห้ามสวมบัญชีผู้สร้างคำขอ แม้ผู้สร้างเชื่อม Asana ไว้
    {
      const r = await mkReq();
      calls.length = 0;
      await sync.ensureAsanaTask(orgId, r.id);
      const posts = calls.filter((c) => c.method === "POST" && c.path.startsWith("/tasks?"));
      assert.deepEqual(posts.map((c) => c.token), [ORG_TOKEN]);
      ok("ensureAsanaTask: no actor (poller) uses org token, not the requester's");
    }

    // 4) เปลี่ยนสถานะ: อ่านด้วย token กลาง เขียน + คอมเมนต์ด้วย token ของคนที่กด
    {
      await prisma.blmRequest.update({ where: { id: reqAId }, data: { status: "CANCELLED" } });
      calls.length = 0;
      const res = await sync.pushRequestChange(orgId, reqAId, "ยกเลิกโดย Alice", { actorId: alice });
      assert.deepEqual(res, { ok: true });
      const reads = calls.filter((c) => c.method === "GET" && c.path.startsWith(`/tasks/${gidA}`));
      assert.ok(reads.length > 0 && reads.every((c) => c.token === ORG_TOKEN), "reads use org token");
      const w = writes(gidA);
      assert.ok(w.length >= 2 && w.every((c) => c.token === USER_TOKEN), "writes use user token");
      assert.equal(tasks.get(gidA)!.completed, true);
      const put = w.find((c) => c.method === "PUT");
      assert.ok(put && !("notes" in put.body) && !("html_notes" in put.body), "status push does not touch description");
      ok("pushRequestChange: read with org token, write as the actor, description untouched");
    }

    // 5) แก้หมายเหตุ → description ใน Asana อัปเดตด้วย token ของคนแก้ และไม่ทับข้อความที่คนเขียนเองใน Asana
    {
      const t = tasks.get(gidA)!;
      t.notes = `ข้อความที่ทีมเขียนเองใน Asana\n\n${t.notes}`;
      t.html_notes = t.html_notes.replace("<body>", "<body>ข้อความที่ทีมเขียนเองใน Asana\n\n");
      await prisma.blmRequest.update({ where: { id: reqAId }, data: { notes: "เปลี่ยนเป็น anchor แบบ partial match" } });
      calls.length = 0;
      const res = await att.pushDescription(orgId, reqAId, alice);
      assert.deepEqual(res, { ok: true });
      const put = writes(gidA).find((c) => c.method === "PUT");
      assert.ok(put, "description written");
      assert.equal(put!.token, USER_TOKEN);
      const text = String(put!.body.notes ?? put!.body.html_notes ?? "");
      assert.match(text, /เปลี่ยนเป็น anchor แบบ partial match/);
      assert.doesNotMatch(text, /ขอ anchor แบบ brand เท่านั้น/, "old notes replaced, not appended");
      assert.match(text, /ข้อความที่ทีมเขียนเองใน Asana/, "human text kept");
      ok("pushDescription: request notes replace our section, human text kept");
    }

    // 6) ไฟล์แนบ: ช่องที่เลือกถูกเก็บ + ลิงก์ใช้ชื่อที่ตั้ง
    {
      const { id } = await att.createLinkAttachment({ orgId, requestId: reqAId, userId: alice, fileName: "ภาพปก banner", url: "https://drive.google.com/file/d/abc/view", category: "image" });
      const { id: id2 } = await att.createLinkAttachment({ orgId, requestId: reqAId, userId: alice, fileName: "บทความรอบ 1", url: "https://docs.google.com/document/d/xyz/edit", category: "article" });
      const list = await att.listAttachments(orgId, reqAId, null, { userId: alice, role: "SEO_MANAGER" });
      const a = list.rows.find((r) => r.id === id);
      const b = list.rows.find((r) => r.id === id2);
      assert.equal(a?.category, "image");
      assert.equal(a?.fileName, "ภาพปก banner");
      assert.equal(b?.category, "article");
      ok("attachments: category stored and listed per box");
    }

    // 7) ยกเลิกการเชื่อม → กลับไปใช้ token กลาง
    {
      await oauth.disconnectUser(orgId, alice);
      assert.equal(await oauth.getUserAsanaToken(orgId, alice), null);
      assert.equal((await oauth.getUserAsanaStatus(orgId, alice)).connected, false);
      ok("disconnectUser: row removed, org token used afterwards");
    }
  } finally {
    await prisma.blmAttachment.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
    await prisma.blmRequestEvent.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
    await prisma.blmRequest.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
    await prisma.blmAsanaUserToken.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
    await prisma.blmAsanaConfig.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
    await prisma.$disconnect();
  }
  console.log(`\n${n} passed`);
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
