/**
 * ทดสอบการลง/แก้/ล้างแถวใน Expense Log ของชีท Budget Tracker กับฐานข้อมูล LOCAL เท่านั้น (ชีทเป็นของจำลองในหน่วยความจำ ไม่ยิง Google)
 * Run: LOCAL='postgresql://postgres:localdev@127.0.0.1:15432/plans_seo_local?schema=plans_seo_pipeline' \
 *      DATABASE_URL="$LOCAL" DIRECT_URL="$LOCAL" npx tsx src/lib/backlink-management/expense-log-write.itest.ts
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { FakeSheetsPort } from "./quota-fake-port";
import { expenseMarker, markerFingerprint, markerRequestId } from "./sheet-import";

// react.cache ไม่มีนอก Next — projects.ts ดึง auth.ts มาด้วย จึงต้องใส่ของแทนก่อน import
const react = createRequire(`${process.cwd()}/`)("react") as { cache?: unknown };
if (typeof react.cache !== "function") react.cache = <T,>(fn: T): T => fn;

const TAB = "Expense Log";
const HEADER = ["Date", "Client", "Project", "Website / Media", "Type", "Cost (THB)", "Anchor Text", "Status", "Note"];
const COL = { date: 0, client: 1, project: 2, site: 3, type: 4, cost: 5, anchor: 6, status: 7, note: 8 };
const CLIENT = "Itest Expense Client";
const PROJECT = "Itest Expense Site";
const HUMAN_URL = "https://human.example.com/post-x";
const ROW_COUNT = 20;
let n = 0;
function ok(name: string) { n++; console.log("ok -", name); }

/** ชีทหน้าตาเหมือนของจริง: หัวเรื่อง 3 แถว, หัวตารางแถว 4, แถวที่คนพิมพ์เอง 3 แถว (แถว 5-7), แท็บ Project Budget ประกอบ */
function newPort(): FakeSheetsPort {
  const port = new FakeSheetsPort();
  port.addTab("Dashboard", [["PROJECT SUMMARY"]]);
  port.addTab("Project Budget", [["Project Budget"], [], [], ["Client", "Project", "Initial Budget (THB)"], [CLIENT, PROJECT, 20000]], 10);
  port.addTab(TAB, [
    ["Expense Log"], ["บันทึกค่าใช้จ่ายของทีม"], [],
    HEADER,
    ["2026-11-01", CLIENT, PROJECT, "https://old-a.example.com/a", "General", 1500, "anchor a", "Published", ""],
    ["2026-11-05", CLIENT, PROJECT, "https://old-b.example.com/b", "High", 9000, "anchor b", "Published", ""],
    ["2026-11-09", CLIENT, PROJECT, HUMAN_URL, "General", 2000, "anchor c", "Published", ""],
  ], ROW_COUNT);
  return port;
}

const snap = (port: FakeSheetsPort): unknown[][] => JSON.parse(JSON.stringify(port.tab(TAB).grid));
const rowCells = (port: FakeSheetsPort, row1: number) => Array.from({ length: 9 }, (_, c) => port.cell(TAB, row1, c));
const isBlank = (v: unknown) => v === undefined || v === null || v === "";
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  if (!url.includes("127.0.0.1")) {
    console.error("ปฏิเสธ: DATABASE_URL ไม่ใช่ฐานข้อมูล local (127.0.0.1) — ไม่รันเพื่อกันแตะข้อมูลจริง");
    process.exit(1);
  }
  const { prisma } = await import("@/lib/prisma");
  const { appendRequestToExpenseLog, updateExpenseLogCost, clearRequestFromExpenseLog, sheetWriteEnabled } = await import("./expense-log-write-server");

  const stamp = Date.now();
  const orgId = `itest-expense-log-${stamp}`;
  const sheetId = `itest-expense-sheet-${stamp}`;
  const reqId = (k: string) => `itest-exp-${k}-${stamp}`;
  const PUBLISHED_AT = new Date("2026-12-01T05:00:00Z"); // วันไทย 2026-12-01
  let projectId = "";

  const mkReq = (k: string, over: Record<string, unknown> = {}) =>
    prisma.blmRequest.create({
      data: {
        id: reqId(k), organizationId: orgId, projectId, targetUrl: "https://client.example.com/landing", budgetPeriod: "2026-12", requestedById: "itest",
        status: "PUBLISHED", quotedPrice: 3000, actualPrice: 2500, liveUrl: `https://live-${k}.example.com/post`, anchorText: `anchor ${k}`, publishedAt: PUBLISHED_AT,
        ...over,
      },
    });
  const memory = (requestId: string) =>
    prisma.blmSheetImportRow.findMany({ where: { organizationId: orgId, requestId } });
  const deps = (port: FakeSheetsPort) => ({ port, spreadsheetId: sheetId, timeoutMs: 5000 });
  const snapshotOf = (r: Awaited<ReturnType<typeof mkReq>>) => ({
    id: r.id, projectId: r.projectId, status: r.status, quotedPrice: r.quotedPrice, actualPrice: r.actualPrice,
    liveUrl: r.liveUrl, anchorText: r.anchorText, publishedAt: r.publishedAt,
  });

  try {
    await prisma.organization.create({ data: { id: orgId, name: "itest expense log", slug: orgId } });
    const project = await prisma.blmProject.create({ data: { organizationId: orgId, name: PROJECT, clientName: CLIENT, note: "", createdById: "itest" } });
    projectId = project.id;

    const r1 = await mkReq("one");
    const r2 = await mkReq("two", { liveUrl: HUMAN_URL });
    const r3 = await mkReq("three", { status: "APPROVED", publishedAt: null });

    // 1) คำขอที่ปิดงาน → เพิ่มแถวใหม่ต่อจากแถวสุดท้าย (แถว 8) แถวเดิมไม่เปลี่ยนสักไบต์
    let port = newPort();
    const before = snap(port);
    let res = await appendRequestToExpenseLog({ orgId, requestId: r1.id }, deps(port));
    assert.equal(res.action, "append", JSON.stringify(res));
    assert.equal(res.row, 8);
    assert.equal(res.tabTitle, TAB);
    const after = snap(port);
    assert.equal(after.length, before.length + 1);
    assert.deepEqual(after.slice(0, before.length), before);
    assert.equal(port.cell(TAB, 8, COL.site), r1.liveUrl);
    assert.equal(port.cell(TAB, 8, COL.cost), 2500); // actualPrice ชนะ quotedPrice
    const note1 = String(port.cell(TAB, 8, COL.note));
    assert.equal(markerRequestId(note1), r1.id);
    assert.equal(markerFingerprint(note1).length, 7);
    assert.equal(note1, expenseMarker(r1.id, markerFingerprint(note1))); // ช่อง Note มีแต่เครื่องหมาย
    assert.equal(port.cell(TAB, 8, COL.status), "Published");
    assert.equal(port.cell(TAB, 8, COL.type), "General");
    assert.equal(port.cell(TAB, 8, COL.date), "2026-12-01");
    assert.equal(port.tab(TAB).rowCount, ROW_COUNT);
    const mem = await memory(r1.id);
    assert.equal(mem.length, 1);
    assert.equal(mem[0].lastStatus, "");
    assert.equal(mem[0].spreadsheetId, sheetId);
    ok("closed request appends exactly one row below the last data row; old rows unchanged; marker + memory row");

    // 2) เรียกซ้ำ → exists ไม่เขียน
    const writesBefore = port.writes.length;
    res = await appendRequestToExpenseLog({ orgId, requestId: r1.id }, deps(port));
    assert.equal(res.action, "exists");
    assert.equal(port.writes.length, writesBefore);
    assert.equal(snap(port).length, before.length + 1);
    assert.equal((await memory(r1.id)).length, 1);
    ok("second call for the same request is 'exists' and writes nothing");

    // 3) URL เดียวกับแถว Published ของคนในโปรเจกต์เดียวกัน (ไม่มี marker) → exists ไม่เขียน ไม่จำ
    port = newPort();
    res = await appendRequestToExpenseLog({ orgId, requestId: r2.id }, deps(port));
    assert.equal(res.action, "exists", JSON.stringify(res));
    assert.equal(res.row, 7);
    assert.equal(port.writes.length, 0);
    assert.equal(snap(port).length, 7);
    assert.equal((await memory(r2.id)).length, 0);
    ok("liveUrl already in a human Published row: 'exists', nothing written, no memory row");

    // 4) คำขอที่ยังไม่ปิดงาน → ไม่เขียน
    port = newPort();
    res = await appendRequestToExpenseLog({ orgId, requestId: r3.id }, deps(port));
    assert.equal(res.action, "none");
    assert.equal(res.warning, "");
    assert.equal(port.writes.length, 0);
    assert.equal((await memory(r3.id)).length, 0);
    ok("request not in a done status: nothing written, no memory row");

    // 5) ไม่ส่ง port และเขียนชีทไม่ได้นอก production → skipped ไม่ throw
    assert.equal(sheetWriteEnabled(), false, "เครื่องเทสต้องปิดการเขียนชีทจริง");
    const r5 = await mkReq("five");
    res = await appendRequestToExpenseLog({ orgId, requestId: r5.id }, { spreadsheetId: sheetId });
    assert.deepEqual(res, { action: "skipped", row: 0, tabTitle: "", warning: "" });
    assert.equal((await updateExpenseLogCost({ orgId, requestId: r5.id, oldCost: 1, newCost: 2 }, { spreadsheetId: sheetId })).action, "skipped");
    assert.equal((await clearRequestFromExpenseLog({ orgId, request: snapshotOf(r5) }, { spreadsheetId: sheetId })).action, "skipped");
    assert.equal((await memory(r5.id)).length, 0);
    ok("no port and sheet writes disabled: 'skipped' for append / update / clear, no throw");

    // 6) เขียนชีทล้ม (ไม่ได้เป็น Editor) → ไม่ throw มี warning ไม่จำว่าลงชีทแล้ว
    port = newPort();
    port.failWrites = Object.assign(new Error("The caller does not have permission"), { code: 403 });
    res = await appendRequestToExpenseLog({ orgId, requestId: r5.id }, deps(port));
    assert.equal(res.action, "none");
    assert.ok(res.warning.length > 0, "ต้องมี warning");
    assert.equal(port.writes.length, 0);
    assert.equal((await memory(r5.id)).length, 0);
    ok("write failure: no throw, warning returned, no memory row");

    // 7) แก้ราคา: เป็นราคาเดิม → update · คนแก้เลขในชีทเอง → ไม่ทับ + warning
    port = newPort();
    res = await appendRequestToExpenseLog({ orgId, requestId: r5.id }, deps(port));
    assert.equal(res.action, "append", JSON.stringify(res));
    port.writes.length = 0;
    res = await updateExpenseLogCost({ orgId, requestId: r5.id, oldCost: 2500, newCost: 2800 }, deps(port));
    assert.equal(res.action, "update", JSON.stringify(res));
    assert.equal(res.row, 8);
    assert.equal(port.cell(TAB, 8, COL.cost), 2800);
    // เขียน 2 ช่อง: Cost กับ Note (ออกเครื่องหมายใหม่ให้ตรงกับราคาใหม่)
    assert.deepEqual(port.writes.map((w) => w.range.split("!")[1]).sort(), ["F8", "I8"]);
    port.tab(TAB).grid[7][COL.cost] = 1234; // คนแก้เอง
    port.writes.length = 0;
    res = await updateExpenseLogCost({ orgId, requestId: r5.id, oldCost: 2800, newCost: 3000 }, deps(port));
    assert.equal(res.action, "none");
    assert.ok(res.warning.length > 0, "ต้องมี warning");
    assert.equal(port.writes.length, 0);
    assert.equal(port.cell(TAB, 8, COL.cost), 1234);
    ok("cost update changes the cell while it still holds the old price; a hand-edited cost is left alone with a warning");

    // 8) ลบคำขอ → ล้างแถวที่ระบบเขียน (ไม่ลบแถว) · ถ้าคนแก้ช่องใดช่องหนึ่ง → ไม่แตะ + warning
    const r6 = await mkReq("six");
    port = newPort();
    res = await appendRequestToExpenseLog({ orgId, requestId: r6.id }, deps(port));
    assert.equal(res.action, "append", JSON.stringify(res));
    assert.equal((await memory(r6.id)).length, 1);
    const withRow = snap(port);
    const rowCountBefore = port.tab(TAB).rowCount;
    port.writes.length = 0;
    res = await clearRequestFromExpenseLog({ orgId, request: snapshotOf(r6) }, deps(port));
    assert.equal(res.action, "clear", JSON.stringify(res));
    assert.equal(res.row, 8);
    assert.equal(res.warning, "");
    assert.ok(rowCells(port, 8).every(isBlank), JSON.stringify(rowCells(port, 8)));
    assert.deepEqual(snap(port).slice(0, 7), withRow.slice(0, 7));
    assert.equal(port.tab(TAB).rowCount, rowCountBefore);
    assert.equal(snap(port).length, withRow.length); // แถวยังอยู่ (ว่าง) ไม่ถูกลบ
    assert.ok(port.other.length === 0, "ห้ามมีคำสั่งลบแถว");
    assert.equal((await memory(r6.id)).length, 0);
    ok("clear blanks only the system-written cells of the untouched row; other rows and row count unchanged; memory row removed");

    const r7 = await mkReq("seven");
    port = newPort();
    res = await appendRequestToExpenseLog({ orgId, requestId: r7.id }, deps(port));
    assert.equal(res.action, "append", JSON.stringify(res));
    port.tab(TAB).grid[7][COL.anchor] = "แก้เองด้วยมือ";
    const edited = snap(port);
    port.writes.length = 0;
    res = await clearRequestFromExpenseLog({ orgId, request: snapshotOf(r7) }, deps(port));
    assert.equal(res.action, "none");
    assert.ok(res.warning.includes("แถว 8") && res.warning.includes("ถูกแก้หลังจากที่ MarsOS เขียน"), res.warning);
    assert.equal(port.writes.length, 0);
    assert.deepEqual(snap(port), edited);
    assert.equal((await memory(r7.id)).length, 1); // ไม่ล้างแถว = ยังจำไว้
    ok("clear with a hand-edited cell: nothing cleared, warning names the row");

    // 9) อ่านชีทล้ม → ไม่ throw มี warning
    const r8 = await mkReq("eight");
    port = newPort();
    port.failReads = new Error("socket hang up");
    res = await appendRequestToExpenseLog({ orgId, requestId: r8.id }, deps(port));
    assert.ok(res.action === "none" && res.warning.includes("socket hang up"), JSON.stringify(res));
    res = await updateExpenseLogCost({ orgId, requestId: r7.id, oldCost: 2500, newCost: 2600 }, deps(port));
    assert.ok(res.action === "none" && res.warning.includes("socket hang up"), JSON.stringify(res));
    res = await clearRequestFromExpenseLog({ orgId, request: snapshotOf(r7) }, deps(port));
    assert.ok(res.action === "none" && res.warning.includes("socket hang up"), JSON.stringify(res));
    assert.equal(port.writes.length, 0);
    assert.equal((await memory(r8.id)).length, 0);
    ok("read failure: no throw, warning returned for append / update / clear");

    // 10) แก้ราคาแล้วลบคำขอ: เครื่องหมายถูกออกใหม่ตามราคาใหม่ แถวจึงยังนับเป็นของระบบและล้างได้
    const r9 = await mkReq("nine");
    port = newPort();
    res = await appendRequestToExpenseLog({ orgId, requestId: r9.id }, deps(port));
    assert.equal(res.action, "append", JSON.stringify(res));
    const noteBefore = String(port.cell(TAB, 8, COL.note));
    res = await updateExpenseLogCost({ orgId, requestId: r9.id, oldCost: 2500, newCost: 2800 }, deps(port));
    assert.equal(res.action, "update", JSON.stringify(res));
    const noteAfter = String(port.cell(TAB, 8, COL.note));
    assert.notEqual(noteAfter, noteBefore);
    assert.equal(markerRequestId(noteAfter), r9.id);
    const r9b = await prisma.blmRequest.update({ where: { id: r9.id }, data: { actualPrice: 2800 } });
    res = await clearRequestFromExpenseLog({ orgId, request: snapshotOf(r9b) }, deps(port));
    assert.equal(res.action, "clear", JSON.stringify(res));
    assert.ok(rowCells(port, 8).every(isBlank), JSON.stringify(rowCells(port, 8)));
    assert.equal((await memory(r9.id)).length, 0);
    ok("cost update re-issues the marker; the row is still recognised as system-written and clears on delete");

    // 11) แก้ราคา แต่ชีทไม่มีแถวของคำขอ: เคยลงชีทแล้ว (มีความจำ) = warning · ไม่เคยลง = เงียบ
    const r10 = await mkReq("ten");
    res = await appendRequestToExpenseLog({ orgId, requestId: r10.id }, deps(newPort()));
    assert.equal(res.action, "append", JSON.stringify(res));
    assert.equal((await memory(r10.id)).length, 1);
    port = newPort(); // ชีทที่แถวของคำขอถูกลบไปแล้ว
    res = await updateExpenseLogCost({ orgId, requestId: r10.id, oldCost: 2500, newCost: 2600 }, deps(port));
    assert.equal(res.action, "none");
    assert.ok(res.warning.includes("ไม่พบแถวที่ MarsOS เขียน"), res.warning);
    assert.equal(port.writes.length, 0);
    res = await updateExpenseLogCost({ orgId, requestId: r8.id, oldCost: 2500, newCost: 2600 }, deps(port));
    assert.equal(res.action, "none");
    assert.equal(res.warning, "");
    assert.equal(port.writes.length, 0);
    ok("cost update with no marker row: warning when the request was logged before, silent when it never was");

    // 12) งานอื่นของ MarsOS ถือ lock ของชีทอยู่ → รอไม่เกิน lockWaitMs แล้วเลิก ไม่อ่าน ไม่เขียน
    const r11 = await mkReq("eleven");
    const lockKey = `blm-expense-log:${sheetId}`;
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let locked!: () => void;
    const gotLock = new Promise<void>((resolve) => { locked = resolve; });
    const holder = prisma.$transaction(async (tx) => {
      const got = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${lockKey})) AS locked`;
      assert.equal(got[0]?.locked, true);
      locked();
      await held;
    }, { timeout: 30_000, maxWait: 8_000 });
    try {
      await Promise.race([gotLock, holder]);
      port = newPort();
      const started = Date.now();
      res = await appendRequestToExpenseLog({ orgId, requestId: r11.id }, { ...deps(port), lockWaitMs: 300 });
      const waited = Date.now() - started;
      assert.equal(res.action, "none", JSON.stringify(res));
      assert.ok(res.warning.includes("กำลังถูกเขียนโดยงานอื่นของ MarsOS"), res.warning);
      assert.ok(waited < 4000, `รอนานเกิน: ${waited}ms`);
      assert.equal(port.reads, 0);
      assert.equal(port.writes.length, 0);
      assert.equal((await memory(r11.id)).length, 0);
      const cleared = await clearRequestFromExpenseLog({ orgId, request: snapshotOf(r11) }, { ...deps(port), lockWaitMs: 300 });
      assert.ok(cleared.action === "none" && cleared.warning.includes("กำลังถูกเขียนโดยงานอื่นของ MarsOS"), JSON.stringify(cleared));
      const priced = await updateExpenseLogCost({ orgId, requestId: r11.id, oldCost: 2500, newCost: 2600 }, { ...deps(port), lockWaitMs: 300 });
      assert.ok(priced.action === "none" && priced.warning.includes("กำลังถูกเขียนโดยงานอื่นของ MarsOS"), JSON.stringify(priced));
      assert.equal(port.reads, 0);
    } finally {
      release();
      await holder;
    }
    res = await appendRequestToExpenseLog({ orgId, requestId: r11.id }, { ...deps(port), lockWaitMs: 300 });
    assert.equal(res.action, "append", JSON.stringify(res)); // lock ว่างแล้ว = ทำงานได้ตามปกติ
    ok("sheet lock held by another writer: gives up after the bounded wait with a warning, reads and writes nothing; works once the lock is free");

    // 13) หมดเวลาระหว่างอ่านชีท (ยังไม่เริ่มเขียน) → เลิก และงานที่ยังวิ่งอยู่เขียนไม่ได้อีก
    const r12 = await mkReq("twelve");
    port = newPort();
    const readTabs = port.readTabs.bind(port);
    port.readTabs = async (...args: Parameters<FakeSheetsPort["readTabs"]>) => { await sleep(400); return readTabs(...args); };
    const slowBefore = snap(port);
    res = await appendRequestToExpenseLog({ orgId, requestId: r12.id }, { port, spreadsheetId: sheetId, timeoutMs: 150 });
    assert.equal(res.action, "none", JSON.stringify(res));
    assert.ok(res.warning.includes("ไม่ทันเวลา"), res.warning);
    await sleep(2000); // ให้งานที่แพ้ race วิ่งจนจบ
    assert.equal(port.writes.length, 0);
    assert.deepEqual(snap(port), slowBefore);
    assert.equal((await memory(r12.id)).length, 0);
    ok("timeout while reading: warning returned and the abandoned work never writes afterwards");

    // 14) หมดเวลาหลังเริ่มเขียนแล้ว → รอจนเขียนจบ รายงานผลจริง และจำว่าลงชีทแล้ว
    const r13 = await mkReq("thirteen");
    port = newPort();
    port.beforeWrite = () => sleep(900);
    res = await appendRequestToExpenseLog({ orgId, requestId: r13.id }, { port, spreadsheetId: sheetId, timeoutMs: 300 });
    assert.equal(res.action, "append", JSON.stringify(res));
    assert.equal(res.row, 8);
    assert.equal(port.cell(TAB, 8, COL.site), r13.liveUrl);
    assert.equal(port.cell(TAB, 8, COL.date), "2026-12-01");
    assert.equal(markerRequestId(String(port.cell(TAB, 8, COL.note))), r13.id);
    assert.equal((await memory(r13.id)).length, 1);
    ok("timeout after the write started: waits for the write, reports the real result, memory row saved");

    console.log(`\n${n} passed`);
  } finally {
    await prisma.blmSheetImportRow.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
    await prisma.blmRequest.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
    await prisma.blmProject.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
    await prisma.organization.deleteMany({ where: { id: orgId } }).catch(() => {});
    const left = await Promise.all([
      prisma.blmSheetImportRow.count({ where: { organizationId: orgId } }),
      prisma.blmRequest.count({ where: { organizationId: orgId } }),
      prisma.blmProject.count({ where: { organizationId: orgId } }),
      prisma.organization.count({ where: { id: orgId } }),
    ]).catch(() => [-1]);
    console.log("fixture rows left after cleanup (importRow, request, project, org):", left.join(","));
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
