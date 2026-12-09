/**
 * ทดสอบรวมของโควต้า กับฐานข้อมูล LOCAL เท่านั้น (ชีทเป็นของจำลองในหน่วยความจำ ไม่ยิง Google)
 * Run: LOCAL='postgresql://postgres:localdev@127.0.0.1:15432/plans_seo_local?schema=plans_seo_pipeline' \
 *      DATABASE_URL="$LOCAL" DIRECT_URL="$LOCAL" npx tsx src/lib/backlink-management/quota-server.itest.ts
 */
import assert from "node:assert/strict";
import { FakeSheetsPort, FAKE_HEADER } from "./quota-fake-port";

const TAB = "Pkg A";
let n = 0;
function ok(name: string) { n++; console.log("ok -", name); }

/** รันคำสั่งเขียน ถ้าโดน 409 ขอยืนยันเขียนทับ ให้ยืนยันทุกเซลล์ที่ระบบรายงานแล้วรันซ้ำ (ใช้เฉพาะขั้นที่ตั้งใจเขียนทับของเดิม) */
async function confirmed<T, D extends object>(deps: D, run: (d: D & { confirmOverwrite?: string[] }) => Promise<T>): Promise<T> {
  const { QuotaError } = await import("./quota-write");
  try {
    return await run(deps);
  } catch (e) {
    if (e instanceof QuotaError && e.status === 409 && e.overwrites?.length) {
      return await run({ ...deps, confirmOverwrite: e.overwrites.map((o) => o.key) });
    }
    throw e;
  }
}

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  if (!url.includes("127.0.0.1")) {
    console.error("ปฏิเสธ: DATABASE_URL ไม่ใช่ฐานข้อมูล local (127.0.0.1) — ไม่รันเพื่อกันแตะข้อมูลจริง");
    process.exit(1);
  }
  const { prisma } = await import("@/lib/prisma");
  const q = await import("./quota-server");

  const stamp = Date.now();
  const orgId = `itest-quota-${stamp}`;
  const userId = `itest-user-${stamp}`;
  const userId2 = `itest-user2-${stamp}`;
  const port = new FakeSheetsPort();
  const deps = { port, serviceEmail: "svc@example.test" };
  port.addTab(TAB, [
    FAKE_HEADER,
    ["Guest", "a.com", "฿1000", 3, "", "", "http://x/1", "", "Acme", "Published", ""],
    [], [],
    ["PR", "b.com", "฿500", 2, "", ""],
    [],
  ], 6);
  port.addTab("MarsOS Log", [["x"]]);
  const sheetId = "S".repeat(30);
  const ctx = { orgId, userId, role: "ADMIN", userName: "itest" };

  try {
    await prisma.organization.create({ data: { id: orgId, name: "itest quota", slug: orgId } });
    await prisma.user.create({ data: { id: userId, email: `${userId}@itest.local`, name: "ผู้ทดสอบ", organizationId: orgId } });
    await prisma.user.create({ data: { id: userId2, email: `${userId2}@itest.local`, name: "คนใหม่", organizationId: orgId } });

    // 1) add source (+pull)
    const added = await q.addSource(ctx, { url: `https://docs.google.com/spreadsheets/d/${sheetId}/edit`, label: "ชีทเทส" }, deps);
    assert.equal(added.sources.length, 1);
    assert.equal(added.sources[0].packageCount, 2);
    assert.deepEqual(added.sources[0].tabs, [TAB]); // MarsOS Log ไม่ใช่แท็บโควต้า
    await assert.rejects(() => q.addSource(ctx, { url: sheetId }, deps), (e) => e instanceof q.QuotaError && e.status === 409);
    await assert.rejects(() => q.addSource(ctx, { url: "nope" }, deps), (e) => e instanceof q.QuotaError && e.status === 400);
    ok("add source + pull (skips MarsOS tab), duplicate 409, bad link 400");
    const sourceId = added.sources[0].id;

    // 2) view totals
    let view = await q.loadQuotaView(ctx, deps);
    assert.equal(view.packages.length, 2);
    assert.equal(view.totals.bought, 5);
    assert.equal(view.totals.used, 1);
    assert.equal(view.totals.published, 1);
    assert.equal(view.totals.remaining, 4);
    assert.equal(view.totals.usable, 4);
    assert.deepEqual(view.clientOptions, ["Acme"]);
    assert.equal(view.canManage, true);
    ok("view totals");
    const pkgA = () => view.packages.find((p) => p.ordinal === 1)!;
    const pkgB = () => view.packages.find((p) => p.ordinal === 2)!;

    // 3) update slot (+ failed write leaves DB untouched)
    port.failWrites = { code: 403, message: "forbidden" };
    await assert.rejects(() => q.updateSlot(ctx, pkgA().id, 1, { client: "Beta" }, deps), (e) => e instanceof q.QuotaError && e.message.includes("svc@example.test"));
    port.failWrites = null;
    view = await q.loadQuotaView(ctx, deps);
    assert.equal(pkgA().slots[1].client, "");
    const r3 = await q.updateSlot(ctx, pkgA().id, 1, { linkUrl: "http://x/2", client: "Beta", status: "On Process", publishedDate: "2026-11-03" }, deps);
    view = r3.view;
    assert.equal(pkgA().used, 2);
    assert.equal(port.cell(TAB, 3, 8), "Beta");
    assert.equal(port.cell(TAB, 3, 7), "3 November 2026");
    assert.deepEqual(view.clientOptions, ["Acme", "Beta"]);
    await assert.rejects(() => q.updateSlot(ctx, pkgA().id, 3, { client: "x" }, deps), (e) => e instanceof q.QuotaError && e.status === 400);
    ok("update slot (403 maps to share-with message, nothing saved), then written");

    // 4) update package units: last package B 2 -> 4 (append), middle package A 3 -> 5 (insert 2 rows)
    await assert.rejects(() => q.updatePackage(ctx, pkgA().id, { units: 1 }, deps), (e) => e instanceof q.QuotaError && e.message === "ลด Unit ต่ำกว่าจำนวนที่ใช้ไปแล้วไม่ได้");
    view = (await confirmed(deps, (d) => q.updatePackage(ctx, pkgB().id, { units: 4 }, d))).view;
    assert.equal(pkgB().units, 4);
    assert.ok(port.tab(TAB).rowCount >= 8);
    view = (await confirmed(deps, (d) => q.updatePackage(ctx, pkgA().id, { units: 5 }, d))).view;
    assert.equal(pkgA().units, 5);
    assert.equal(pkgA().slots.length, 5);
    assert.equal(pkgB().rowNumber, 7); // ถูกดันลง 2 แถว
    assert.equal(pkgB().units, 4);
    assert.ok(port.other.length >= 6, "re-merge requests recorded");
    ok("update package units: append for last, insert + re-merge for middle");

    // 5) create package
    const startRow = pkgB().rowNumber + 4;
    view = (await q.createPackage(ctx, { sourceId, tabTitle: TAB, type: "New", websiteText: "c.com", units: 2, expireDate: "2027-01-31" }, deps)).view;
    assert.equal(view.packages.length, 3);
    const pkgC = view.packages.find((p) => p.ordinal === 3)!;
    assert.equal(pkgC.rowNumber, startRow);
    assert.equal(pkgC.units, 2);
    assert.equal(pkgC.expireText.length > 0, true);
    await assert.rejects(() => q.createPackage(ctx, { sourceId, tabTitle: "MarsOS Log", units: 2 }, deps), (e) => e instanceof q.QuotaError && e.status === 400);
    ok("create package at end of last block");

    // 6) reservation (first free slot of A = index 2) + cancel
    const rsv = await q.createReservation(ctx, { packageId: pkgA().id, reservedById: userId, client: "Gamma", website: "a.com" }, deps);
    view = rsv.view;
    assert.equal(pkgA().slots[2].reservation?.reservedByName, "ผู้ทดสอบ");
    assert.equal(port.cell(TAB, 4, 8), "Gamma");
    assert.equal(port.cell(TAB, 4, 9), "On Process");
    assert.equal(pkgA().reserved, 1);
    await assert.rejects(() => q.createReservation(ctx, { packageId: pkgA().id, reservedById: userId, client: "" }, deps), (e) => e instanceof q.QuotaError && e.message === "ต้องระบุ Clients");
    await assert.rejects(() => q.createReservation(ctx, { packageId: pkgA().id, reservedById: "nobody", client: "X" }, deps), (e) => e instanceof q.QuotaError && e.status === 400);
    await assert.rejects(() => q.createReservation(ctx, { packageId: pkgA().id, reservedById: userId, client: "X", slotIndex: 0 }, deps), (e) => e instanceof q.QuotaError && e.status === 409);
    const resId = pkgA().slots[2].reservation!.id;
    view = (await q.updateReservation(ctx, resId, { note: "โน้ต" }, deps)).view;
    assert.equal(pkgA().slots[2].reservation?.note, "โน้ต");
    view = (await confirmed(deps, (d) => q.cancelReservation(ctx, resId, d))).view;
    assert.equal(pkgA().slots[2].reservation, null);
    assert.equal(port.cell(TAB, 4, 8), "");
    assert.equal(pkgA().used, 2);
    ok("create / update / cancel reservation");

    // 7) reservation that has a link cannot be cancelled
    view = (await q.createReservation(ctx, { packageId: pkgA().id, reservedById: userId, client: "Delta" }, deps)).view;
    const res2 = pkgA().slots[2].reservation!.id;
    await q.updateSlot(ctx, pkgA().id, 2, { linkUrl: "http://x/3" }, deps);
    await assert.rejects(() => q.cancelReservation(ctx, res2, deps), (e) => e instanceof q.QuotaError && e.message.startsWith("ช่องนี้มีลิงก์แล้ว"));
    await confirmed(deps, (d) => q.updateSlot(ctx, pkgA().id, 2, { linkUrl: "", client: "", status: "" }, d));
    ok("cancel blocked when link exists");

    // 8) reservation on package C, then the sheet is edited behind the app's back (package C vanishes)
    const STALE_MSG = "ไม่พบแพ็กเกจนี้ในชีทแล้ว — โหลดใหม่";
    const staff = { ...ctx, role: "SEO_SPECIALIST" };
    const byId = (id: string) => view.packages.find((p) => p.id === id)!;
    view = (await q.createReservation(ctx, { packageId: pkgC.id, reservedById: userId, client: "Omega" }, deps)).view;
    const resC = byId(pkgC.id).slots[0].reservation!.id;
    // ช่อง A#2 ถูกล้างในชีทแล้ว แต่การจองเพิ่งสร้าง (< 60 วินาที) จึงยังไม่ถูกเก็บกวาด
    assert.equal(await prisma.blmQuotaReservation.count({ where: { organizationId: orgId } }), 2);
    await prisma.blmQuotaReservation.update({ where: { id: res2 }, data: { createdAt: new Date(Date.now() - 2 * 60_000) } });
    await q.pullSource(orgId, sourceId, deps);
    assert.equal(await prisma.blmQuotaReservation.count({ where: { organizationId: orgId } }), 1);
    ok("reservation on a cleared slot survives the 60 s grace, then is swept");

    const tab = port.tab(TAB);
    const savedC = tab.grid.slice(startRow - 1).map((r) => [...r]);
    const clearC = () => { for (let r = startRow - 1; r < tab.grid.length; r++) tab.grid[r] = []; };
    clearC();
    await q.pullSource(orgId, sourceId, deps);
    view = await q.loadQuotaView(ctx, deps);
    assert.equal(view.packages.length, 3); // ยังแสดงอยู่ แต่ติดป้ายไม่พบในชีท
    assert.equal(byId(pkgC.id).stale, true);
    assert.equal(pkgA().stale, false);
    assert.equal(await prisma.blmQuotaReservation.count({ where: { organizationId: orgId, packageId: pkgC.id } }), 1);
    assert.equal(view.sources[0].packageCount, 2);
    assert.equal(view.totals.bought, pkgA().units! + pkgB().units!); // ไม่นับแพ็กเกจที่หายจากชีท
    ok("vanished package becomes stale, keeps its reservation, totals exclude it");

    {
      const w0 = port.writes.length;
      const isStale = (e: unknown) => e instanceof q.QuotaError && e.status === 409 && e.message === STALE_MSG && !e.overwrites?.length;
      await assert.rejects(() => q.updateSlot(ctx, pkgC.id, 0, { remark: "x" }, deps), isStale);
      await assert.rejects(() => q.updatePackage(ctx, pkgC.id, { units: 3 }, deps), isStale);
      await assert.rejects(() => q.createReservation(ctx, { packageId: pkgC.id, reservedById: userId, client: "X" }, deps), isStale);
      await assert.rejects(() => q.cancelReservation(ctx, resC, deps), isStale);
      await assert.rejects(() => q.updateReservation(ctx, resC, { note: "n" }, deps), isStale);
      assert.equal(port.writes.length, w0);
      await assert.rejects(() => q.removeStalePackage(staff, pkgC.id, deps), (e) => e instanceof q.QuotaError && e.status === 403);
      await assert.rejects(() => q.removeStalePackage(ctx, pkgA().id, deps), (e) => e instanceof q.QuotaError && e.status === 400);
      await assert.rejects(() => q.removeStalePackage(ctx, "no-such-package", deps), (e) => e instanceof q.QuotaError && e.status === 404);
      assert.equal(await prisma.blmQuotaPackage.count({ where: { organizationId: orgId } }), 3);
      ok("every write on a stale package is refused (409, no overwrite prompt); remove is manager-only and stale-only");

      // แพ็กเกจกลับมาในชีท: แถวเดิมใน DB กลับมาใช้ได้ การจองยังอยู่
      savedC.forEach((r, i) => { tab.grid[startRow - 1 + i] = [...r]; });
      await q.pullSource(orgId, sourceId, deps);
      view = await q.loadQuotaView(ctx, deps);
      assert.equal(byId(pkgC.id).stale, false);
      assert.equal(byId(pkgC.id).ordinal, 3);
      assert.equal(byId(pkgC.id).slots[0].reservation?.id, resC);
      assert.equal(view.sources[0].packageCount, 3);
      ok("package that reappears is live again with the same id and reservation");

      // หายอีกครั้ง แล้วผู้จัดการลบออกจากระบบ (DB เท่านั้น)
      clearC();
      await q.pullSource(orgId, sourceId, deps);
      const w1 = port.writes.length;
      view = (await q.removeStalePackage(ctx, pkgC.id, deps)).view;
      assert.equal(view.packages.length, 2);
      assert.equal(await prisma.blmQuotaPackage.count({ where: { organizationId: orgId } }), 2);
      assert.equal(await prisma.blmQuotaReservation.count({ where: { organizationId: orgId, packageId: pkgC.id } }), 0);
      assert.equal(await prisma.blmQuotaReservation.count({ where: { organizationId: orgId } }), 0);
      assert.equal(port.writes.length, w1);
      ok("manager removes a stale package (and its reservations) without touching the sheet");
    }

    // 8b) overwrite confirmation guard
    {
      const { QuotaError } = await import("./quota-write");
      view = await q.loadQuotaView(ctx, deps);
      const snap = () => ({ writes: port.writes.length, other: port.other.length, rows: port.tab(TAB).rowCount });
      const is409 = (e: unknown): e is InstanceType<typeof QuotaError> => e instanceof QuotaError && e.status === 409 && !!e.overwrites?.length;
      const catch409 = async (run: () => Promise<unknown>) => {
        try { await run(); } catch (e) { if (is409(e)) return e; throw e; }
        assert.fail("expected 409 overwrite confirmation");
      };
      assert.equal(port.cell(TAB, 3, 8), "Beta");

      // (a) no confirmation -> 409, nothing written; with keys -> written
      let s0 = snap();
      const e1 = await catch409(() => q.updateSlot(ctx, pkgA().id, 1, { client: "Zeta" }, deps));
      assert.equal(e1.overwrites!.length, 1);
      assert.equal(e1.overwrites![0].cell, "I3");
      assert.equal(e1.overwrites![0].oldValue, "Beta");
      assert.equal(e1.overwrites![0].newValue, "Zeta");
      assert.deepEqual(snap(), s0);
      assert.equal(port.cell(TAB, 3, 8), "Beta");
      await assert.rejects(() => q.updateSlot(ctx, pkgA().id, 1, { client: "Zeta" }, { ...deps, confirmOverwrite: [] }), (e) => is409(e));
      assert.deepEqual(snap(), s0);
      await q.updateSlot(ctx, pkgA().id, 1, { client: "Zeta" }, { ...deps, confirmOverwrite: e1.overwrites!.map((o) => o.key) });
      assert.equal(port.cell(TAB, 3, 8), "Zeta");

      // (b) stale approval: sheet changed behind our back after the 409
      const e2 = await catch409(() => q.updateSlot(ctx, pkgA().id, 1, { client: "Eta" }, deps));
      port.tab(TAB).grid[2][8] = "Mutated";
      s0 = snap();
      const e3 = await catch409(() => q.updateSlot(ctx, pkgA().id, 1, { client: "Eta" }, { ...deps, confirmOverwrite: e2.overwrites!.map((o) => o.key) }));
      assert.equal(e3.overwrites![0].oldValue, "Mutated");
      assert.notEqual(e3.overwrites![0].key, e2.overwrites![0].key);
      assert.deepEqual(snap(), s0);
      assert.equal(port.cell(TAB, 3, 8), "Mutated");
      await q.updateSlot(ctx, pkgA().id, 1, { client: "Eta" }, { ...deps, confirmOverwrite: e3.overwrites!.map((o) => o.key) });
      assert.equal(port.cell(TAB, 3, 8), "Eta");

      // (c) empty cell and identical value need no confirmation
      assert.ok(!port.cell(TAB, 4, 8));
      await q.updateSlot(ctx, pkgA().id, 2, { client: "Fill" }, deps);
      assert.equal(port.cell(TAB, 4, 8), "Fill");
      s0 = snap();
      await q.updateSlot(ctx, pkgA().id, 1, { client: "Eta" }, deps);
      assert.equal(port.cell(TAB, 3, 8), "Eta");
      assert.ok(port.writes.length > s0.writes); // เขียนจริง แต่ไม่ต้องยืนยัน

      // (d) cancelReservation on filled cells: 409 first, then with keys
      view = (await q.createReservation(ctx, { packageId: pkgA().id, reservedById: userId, client: "Kappa" }, deps)).view;
      const slotIdx = pkgA().slots.findIndex((x) => x.reservation);
      assert.ok(slotIdx >= 0);
      const rid = pkgA().slots[slotIdx].reservation!.id;
      const rowOf = pkgA().rowNumber + slotIdx;
      assert.equal(port.cell(TAB, rowOf, 8), "Kappa");
      s0 = snap();
      const e4 = await catch409(() => q.cancelReservation(ctx, rid, deps));
      assert.ok(e4.overwrites!.some((o) => o.newValue === "" && o.oldValue === "Kappa"));
      assert.deepEqual(snap(), s0);
      assert.equal(port.cell(TAB, rowOf, 8), "Kappa");
      view = (await q.cancelReservation(ctx, rid, { ...deps, confirmOverwrite: e4.overwrites!.map((o) => o.key) })).view;
      assert.equal(port.cell(TAB, rowOf, 8), "");
      assert.equal(pkgA().slots[slotIdx].reservation, null);

      // (e) raising units on the middle package: 409 before any structural batchUpdate
      const unitsBefore = pkgA().units!;
      s0 = snap();
      const e5 = await catch409(() => q.updatePackage(ctx, pkgA().id, { units: unitsBefore + 1 }, deps));
      assert.ok(e5.overwrites!.some((o) => o.header === "Unit" && o.oldValue === String(unitsBefore)));
      assert.deepEqual(snap(), s0);
      view = (await q.updatePackage(ctx, pkgA().id, { units: unitsBefore + 1 }, { ...deps, confirmOverwrite: e5.overwrites!.map((o) => o.key) })).view;
      assert.equal(pkgA().units, unitsBefore + 1);
      assert.ok(port.tab(TAB).rowCount > s0.rows);
      ok("overwrite confirmation: 409 without keys writes nothing, keys apply, stale keys rejected, blank/identical need none");
    }

    // 8c) สิทธิ์: เพิ่ม/แก้แพ็กเกจได้เฉพาะ Admin / SEO Manager — แก้ช่องยังทำได้ทุกคน
    {
      const w0 = port.writes.length;
      await assert.rejects(() => q.createPackage(staff, { sourceId, tabTitle: TAB, type: "Nope", units: 1 }, deps), (e) => e instanceof q.QuotaError && e.status === 403);
      await assert.rejects(() => q.updatePackage(staff, pkgA().id, { units: 9 }, deps), (e) => e instanceof q.QuotaError && e.status === 403);
      assert.equal(port.writes.length, w0);
      assert.equal((await q.loadQuotaView(staff, deps)).canManage, false);
      view = (await q.updateSlot(staff, pkgA().id, 2, { remark: "staff ok" }, deps)).view;
      assert.equal(port.cell(TAB, pkgA().rowNumber + 2, 10), "staff ok");
      ok("package create / edit need a manager (403); slot edits stay open");
    }

    const CHANGED_MSG = "ข้อมูลแพ็กเกจในชีทเปลี่ยนไปจากที่แสดง — โหลดใหม่แล้วลองอีกครั้ง";
    const isChanged = (e: unknown) => e instanceof q.QuotaError && e.status === 409 && e.message === CHANGED_MSG && !e.overwrites?.length;
    const idA = pkgA().id;
    const idB = pkgB().id;

    // 8d) แพ็กเกจถูกแก้ในชีทหลังหน้าจอโหลด: ลายนิ้วมือไม่ตรง = 409 ธรรมดา ไม่เขียน แล้ว cache ตามชีท
    {
      const w0 = port.writes.length;
      tab.grid[pkgA().rowNumber - 1][0] = "Guest2";
      await assert.rejects(() => q.updateSlot(ctx, idA, 3, { client: "Late" }, deps), isChanged);
      assert.equal(port.writes.length, w0);
      view = await q.loadQuotaView(ctx, deps);
      assert.equal(byId(idA).type, "Guest2");
      assert.equal(byId(idA).ordinal, 1);
      view = (await confirmed(deps, (d) => q.updateSlot(ctx, idA, 2, { remark: "after reload" }, d))).view;
      assert.equal(port.cell(TAB, byId(idA).rowNumber + 2, 10), "after reload");
      ok("package edited in the sheet: 409 without overwrite prompt, nothing written, cache follows the sheet");
    }

    // 8e) มีคนแทรกแพ็กเกจไว้ด้านบน: แพ็กเกจเดิมเลื่อนลำดับ แต่ id และการจองอยู่ครบ
    {
      view = (await q.createReservation(ctx, { packageId: idB, reservedById: userId, client: "Moved" }, deps)).view;
      const resB = byId(idB).slots[0].reservation!.id;
      const rowA = byId(idA).rowNumber;
      const rowB = byId(idB).rowNumber;
      await port.batchUpdate("x", [{ insertDimension: { range: { sheetId: tab.sheetId, dimension: "ROWS", startIndex: 1, endIndex: 2 }, inheritFromBefore: false } }]);
      tab.grid[1] = ["Top", "t.com", "฿1", 1, "", ""];
      const w0 = port.writes.length;
      // หน้าจอยังถือ id ของ A (ลำดับ 1 เดิม) — ตอนนี้ลำดับ 1 ในชีทคือ Top ห้ามเขียนลงผิดแพ็กเกจ
      await assert.rejects(() => q.updateSlot(ctx, idA, 3, { client: "Late" }, deps), isChanged);
      assert.equal(port.writes.length, w0);
      view = await q.loadQuotaView(ctx, deps);
      assert.equal(view.packages.length, 3);
      assert.equal(byId(idA).ordinal, 2);
      assert.equal(byId(idA).rowNumber, rowA + 1);
      assert.equal(byId(idB).ordinal, 3);
      assert.equal(byId(idB).rowNumber, rowB + 1);
      assert.equal(byId(idB).slots[0].reservation?.id, resB);
      const top = view.packages.find((p) => p.ordinal === 1)!;
      assert.equal(top.type, "Top");
      view = (await q.updateSlot(ctx, idB, 1, { client: "Lower" }, deps)).view;
      assert.equal(port.cell(TAB, rowB + 2, 8), "Lower"); // แถวใหม่ของ B ช่อง 1
      ok("package inserted above: old ids keep their reservations, writes land on the moved rows");

      // ลบแถวที่แทรกออก: A/B กลับไปลำดับ 1/2 (สลับ key ผ่าน key ชั่วคราว) ส่วน Top กลายเป็น stale
      tab.grid.splice(1, 1);
      if (tab.formulas.length > 1) tab.formulas.splice(1, 1);
      tab.rowCount--;
      await q.pullSource(orgId, sourceId, deps);
      view = await q.loadQuotaView(ctx, deps);
      assert.equal(byId(idA).ordinal, 1);
      assert.equal(byId(idB).ordinal, 2);
      assert.equal(byId(idB).rowNumber, rowB);
      assert.equal(byId(idB).slots[0].reservation?.id, resB);
      assert.equal(byId(top.id).stale, true);
      view = (await q.removeStalePackage(ctx, top.id, deps)).view;
      assert.equal(view.packages.length, 2);
      assert.equal(await prisma.blmQuotaReservation.count({ where: { id: resB } }), 1);
      ok("row removed again: keys swap back, the vanished package is stale and can be removed");
    }

    // 8f) สองคนจองช่องเดียวกันพร้อมกัน: คนที่สองได้ 409 และชีทถูกเขียนครั้งเดียว
    {
      const rowB = byId(idB).rowNumber;
      const free = byId(idB).slots.findIndex((x) => !x.used);
      assert.equal(free, 2);
      const w0 = port.writes.length;
      const race: { second?: Promise<unknown> } = {};
      port.beforeWrite = async () => {
        port.beforeWrite = null;
        race.second = q.createReservation(ctx, { packageId: idB, reservedById: userId, client: "R2" }, deps).then(() => null, (e: unknown) => e);
        await race.second;
      };
      view = (await q.createReservation(ctx, { packageId: idB, reservedById: userId, client: "R1" }, deps)).view;
      const lost = await race.second;
      assert.ok(lost instanceof q.QuotaError, "second claim must fail");
      assert.equal(lost.status, 409);
      assert.equal(lost.message, "ช่องนี้เพิ่งถูกจอง — โหลดใหม่แล้วลองอีกครั้ง");
      assert.ok(!lost.overwrites?.length);
      assert.equal(port.cell(TAB, rowB + free, 8), "R1");
      const mine = port.writes.slice(w0);
      assert.ok(!mine.some((w) => JSON.stringify(w.values).includes("R2")));
      assert.equal(mine.filter((w) => JSON.stringify(w.values).includes("R1")).length, 1);
      assert.equal(await prisma.blmQuotaReservation.count({ where: { packageId: idB, slotIndex: free } }), 1);
      assert.equal(byId(idB).slots[free].client, "R1");
      assert.ok(byId(idB).slots[free].reservation);
      ok("reservation race: the second claim gets 409 and the sheet is written once");
    }

    // 8g) เขียนชีทไม่สำเร็จ: แถวจองใน DB ถูกลบ ช่องยังจองใหม่ได้ทันที
    {
      const rowB = byId(idB).rowNumber;
      const c0 = await prisma.blmQuotaReservation.count({ where: { packageId: idB } });
      port.failWrites = { code: 500, message: "boom" };
      await assert.rejects(() => q.createReservation(ctx, { packageId: idB, reservedById: userId, client: "Fail" }, deps), (e) => e instanceof q.QuotaError);
      port.failWrites = null;
      assert.equal(await prisma.blmQuotaReservation.count({ where: { packageId: idB } }), c0);
      assert.ok(!port.cell(TAB, rowB + 3, 8));
      view = (await q.createReservation(ctx, { packageId: idB, reservedById: userId, client: "Retry" }, deps)).view;
      assert.equal(port.cell(TAB, rowB + 3, 8), "Retry");
      assert.equal(await prisma.blmQuotaReservation.count({ where: { packageId: idB } }), c0 + 1);
      ok("sheet write failure removes the DB claim; the slot can be reserved again");
    }

    // 8h) เซลล์ที่เป็นสูตร (แสดงว่าง) ต้องถามยืนยันก่อนเขียนทับ
    {
      const FORMULA = '=IF(1=2,"x","")';
      const free = byId(idA).slots.findIndex((x) => !x.used);
      assert.ok(free >= 0);
      const row = byId(idA).rowNumber + free;
      port.setFormula(TAB, row, 8, FORMULA, "");
      const c0 = await prisma.blmQuotaReservation.count({ where: { packageId: idA } });
      const w0 = port.writes.length;
      await assert.rejects(
        () => q.createReservation(ctx, { packageId: idA, reservedById: userId, client: "Formula" }, deps),
        (e) => e instanceof q.QuotaError && e.status === 409 && !!e.overwrites?.some((o) => o.oldValue === FORMULA && o.newValue === "Formula"),
      );
      assert.equal(port.writes.length, w0);
      assert.equal(await prisma.blmQuotaReservation.count({ where: { packageId: idA } }), c0); // ถามก่อนจอง ไม่ทิ้งแถวจองค้าง
      assert.equal(port.formula(TAB, row, 8), FORMULA);
      view = (await confirmed(deps, (d) => q.createReservation(ctx, { packageId: idA, reservedById: userId, client: "Formula" }, d))).view;
      assert.equal(port.cell(TAB, row, 8), "Formula");
      assert.equal(port.formula(TAB, row, 8), undefined);
      assert.equal(await prisma.blmQuotaReservation.count({ where: { packageId: idA } }), c0 + 1);
      ok("formula cell triggers the overwrite prompt before any claim or write");
    }

    // 8i) แถวถัดไปของแพ็กเกจมีข้อมูล (สูตร) ในคอลัมน์แพ็กเกจ: เพิ่มแถวได้ แต่ไม่รวมเซลล์ทับ
    {
      const { MERGE_SKIPPED_MSG } = await import("./quota-write");
      const units = byId(idA).units!;
      const rowB = byId(idB).rowNumber;
      port.setFormula(TAB, byId(idA).rowNumber + 1, 0, '=IF(1=2,"x","")', "");
      const o0 = port.other.length;
      const r = await confirmed(deps, (d) => q.updatePackage(ctx, idA, { units: units + 1 }, d));
      view = r.view;
      assert.equal(r.warning, MERGE_SKIPPED_MSG);
      assert.ok(!port.other.slice(o0).some((x) => "mergeCells" in x));
      assert.equal(byId(idA).units, units + 1);
      assert.equal(byId(idB).rowNumber, rowB + 1);
      assert.equal(port.formula(TAB, byId(idA).rowNumber + 1, 0), '=IF(1=2,"x","")');
      ok("merge skipped (with warning) when the block's other rows hold data");
    }

    // 8j) แท็บถูกลบ/เปลี่ยนชื่อในชีท: 404 ก่อนอ่านค่าใด ๆ
    {
      const realGet = port.getSpreadsheet.bind(port);
      port.getSpreadsheet = async () => { const s = await realGet(); return { ...s, tabs: s.tabs.filter((t) => t.title !== TAB) }; };
      const reads0 = port.reads;
      const w0 = port.writes.length;
      await assert.rejects(() => q.updateSlot(ctx, idA, 0, { remark: "x" }, deps), (e) => e instanceof q.QuotaError && e.status === 404 && e.message === "ไม่พบแท็บนี้ในชีทแล้ว — ดึงข้อมูลชีทใหม่");
      port.getSpreadsheet = realGet;
      assert.equal(port.reads, reads0);
      assert.equal(port.writes.length, w0);
      ok("missing tab gives 404 without reading or writing");
    }

    // 8k) คำขอ backlink จองโควต้า: วางแผน (อ่านอย่างเดียว) → transaction เดียว (คำขอ + แถวจอง) → เขียนชีท → อัปเดตสำเนา
    {
      const { quotaOptionsForProject } = await import("./quota-request");
      const project = { id: `itest-proj-${stamp}`, name: "Clicx Bank", clientName: "Clicx" };
      const TARGET = "https://clicx.test/page";
      const requests = () => prisma.blmRequest.count({ where: { organizationId: orgId } });
      const reservations = () => prisma.blmQuotaReservation.count({ where: { organizationId: orgId } });
      /** สร้างคำขอ + จองช่องใน transaction เดียว แบบเดียวกับ route ของคำขอ */
      const submit = (plan: Awaited<ReturnType<typeof q.planRequestQuota>>, targetUrl = TARGET) =>
        prisma.$transaction(async (tx) => {
          const r = await tx.blmRequest.create({
            data: { organizationId: orgId, projectId: project.id, targetUrl, budgetPeriod: "2026-11", requestedById: userId },
            select: { id: true },
          });
          const claimId = await q.claimRequestQuota(tx, ctx, plan, { id: r.id, targetUrl });
          return { id: r.id, claimId };
        });

      view = await q.loadQuotaView(ctx, deps);
      const openSlots = () => byId(idA).slots.filter((x) => !x.used && !x.reservation).map((x) => x.index);
      const [free, nextFree] = openSlots();
      assert.ok(free !== undefined && nextFree !== undefined, "package A needs two free slots for this step");
      const rowA = byId(idA).rowNumber;
      const w0 = port.writes.length;
      const c0 = await reservations();

      // (a) วางแผน: ระบบเลือกช่องว่างช่องแรก กำหนด Clients / เว็บเอง — ยังไม่เขียนอะไรทั้ง DB และชีท
      const plan = await q.planRequestQuota(ctx, { packageId: idA, project, website: "A.COM" }, deps);
      assert.equal(plan.slotIndex, free);
      assert.equal(plan.client, "Clicx");
      assert.equal(plan.website, "a.com");
      assert.equal(plan.pricePerLink, byId(idA).pricePerLink);
      assert.ok(typeof plan.pricePerLink === "number" && plan.pricePerLink > 0);
      assert.equal(plan.tabTitle, TAB);
      assert.deepEqual(plan.project, { id: project.id, name: project.name });
      assert.equal(port.writes.length, w0);
      assert.equal(await reservations(), c0);

      // (b) สร้างคำขอ + จอง: แถวจองมี marker ของคำขอ ผู้จอง = ผู้ส่งคำขอ ; ชีทยังไม่ถูกเขียนจนกว่าจะถึงขั้นเขียน
      const made = await submit(plan);
      assert.equal(port.writes.length, w0);
      assert.equal(await reservations(), c0 + 1);
      assert.ok(!port.cell(TAB, rowA + free, 8));

      // (c) คำขอที่สองเข้ามาระหว่างที่คำขอแรกยังไม่ได้เขียนชีท: ระบบข้ามช่องที่กำลังจอง ไปช่องถัดไป
      const plan2 = await q.planRequestQuota(ctx, { packageId: idA, project, website: "" }, deps);
      assert.equal(plan2.slotIndex, nextFree);
      assert.equal(plan2.website, "a.com"); // ไม่ระบุเว็บ = เว็บแรกของแพ็กเกจ

      assert.equal(await q.writeRequestQuota(plan, deps), undefined);
      assert.equal(port.cell(TAB, rowA + free, 8), "Clicx");
      assert.equal(port.cell(TAB, rowA + free, 9), "On Process");
      assert.ok(!port.cell(TAB, rowA + nextFree, 8));
      assert.equal(await q.refreshRequestQuota(ctx, plan, deps), undefined);
      view = await q.loadQuotaView(ctx, deps);
      const booked = byId(idA).slots[free];
      assert.equal(booked.client, "Clicx");
      assert.equal(booked.status, "On Process");
      assert.equal(booked.reservation?.id, made.claimId);
      assert.equal(booked.reservation?.projectId, project.id);
      assert.equal(booked.reservation?.projectName, project.name);
      assert.equal(booked.reservation?.reservedById, userId);
      assert.equal(booked.reservation?.website, "a.com");
      assert.equal(booked.reservation?.note, `[คำขอ ${made.id}] ${TARGET}`);
      // ช่องที่คำขอจองแล้วไม่ถูกเสนอให้คำขออื่นซ้ำ
      assert.ok(!quotaOptionsForProject(view.packages, project, { free: true }).some((o) => o.packageId === idA && o.slotIndex === free));
      ok("request booking: plan is read-only, claim joins the request transaction, sheet + view show the booked slot");

      // (d) สองคำขอวางแผนได้ช่องเดียวกัน (ก่อนมีใครจอง): คนที่สองชน unique → 409 และคำขอของเขาถูก rollback
      const p1 = await q.planRequestQuota(ctx, { packageId: idA, project, website: "a.com" }, deps);
      const p2 = await q.planRequestQuota(ctx, { packageId: idA, project, website: "a.com" }, deps);
      assert.equal(p1.slotIndex, nextFree);
      assert.equal(p2.slotIndex, nextFree);
      const first = await submit(p1, "https://clicx.test/first");
      const r0 = await requests();
      const lost = await submit(p2, "https://clicx.test/second").then(() => null, (e: unknown) => q.requestQuotaClaimError(e));
      assert.ok(lost instanceof q.QuotaError, "second request must lose the slot");
      assert.equal(lost.status, 409);
      assert.equal(lost.message, "ช่องนี้เพิ่งถูกจอง — โหลดใหม่แล้วลองอีกครั้ง");
      assert.equal(await requests(), r0);
      assert.equal(await prisma.blmRequest.count({ where: { organizationId: orgId, targetUrl: "https://clicx.test/second" } }), 0);
      const plain = new Error("x");
      assert.equal(q.requestQuotaClaimError(plain), plain);
      ok("request booking race: the second request gets 409 and its row is rolled back");

      // (e) เขียนชีทไม่สำเร็จ: throw QuotaError ชีทไม่เปลี่ยน — route เป็นคนลบคำขอ + แถวจอง แล้วช่องจองใหม่ได้
      const wBefore = port.writes.length;
      port.failWrites = { code: 500, message: "boom" };
      await assert.rejects(() => q.writeRequestQuota(p1, deps), (e) => e instanceof q.QuotaError);
      port.failWrites = null;
      assert.equal(port.writes.length, wBefore);
      assert.ok(!port.cell(TAB, rowA + nextFree, 8));
      await prisma.blmQuotaReservation.deleteMany({ where: { id: first.claimId } });
      await prisma.blmRequest.deleteMany({ where: { id: first.id } });
      const retry = await q.planRequestQuota(ctx, { packageId: idA, project, website: "a.com" }, deps);
      assert.equal(retry.slotIndex, nextFree);
      ok("request booking: a failed sheet write changes nothing in the sheet; the slot can be planned again");

      // (f) แพ็กเกจเต็ม / โปรเจกต์ไม่มีชื่อลูกค้า / แพ็กเกจไม่มีจริง
      assert.ok(byId(idB).slots.every((x) => x.used) && byId(idB).slots.length === byId(idB).units, "package B is expected to be full here");
      await assert.rejects(() => q.planRequestQuota(ctx, { packageId: idB, project, website: "" }, deps), (e) => e instanceof q.QuotaError && e.status === 400 && e.message === "โควต้าแพ็กเกจนี้เต็มแล้ว");
      await assert.rejects(
        () => q.planRequestQuota(ctx, { packageId: idA, project: { id: "x", name: " ", clientName: "" }, website: "" }, deps),
        (e) => e instanceof q.QuotaError && e.status === 400 && e.message === "โปรเจกต์ไม่มีชื่อลูกค้าให้ใส่ในคอลัมน์ Clients",
      );
      await assert.rejects(() => q.planRequestQuota(ctx, { packageId: "nope", project, website: "" }, deps), (e) => e instanceof q.QuotaError && e.status === 404);
      ok("request booking: full package 400, project without a client name 400, unknown package 404");

      // (g) ชื่อลูกค้าที่มีในชีทอยู่แล้ว ใช้ตัวสะกดเดิมของชีท (เฉพาะที่ตรงกับโปรเจกต์พอดี)
      const sameClient = await q.planRequestQuota(ctx, { packageId: idA, project: { id: "p-acme", name: "ACME", clientName: "" }, website: "" }, deps);
      assert.equal(sameClient.client, "Acme");

      // (h) ลบคำขอ: marker หายจากหมายเหตุของแถวจอง (ช่องยังจองอยู่) — marker ของคำขออื่นไม่ถูกแตะ
      const other = await prisma.blmQuotaReservation.create({
        data: { organizationId: orgId, packageId: idB, slotIndex: 90, reservedById: userId, note: `[คำขอ ${made.id}x] keep`, createdById: userId },
        select: { id: true },
      });
      await q.clearRequestMarker(orgId, made.id);
      assert.equal((await prisma.blmQuotaReservation.findUnique({ where: { id: made.claimId } }))?.note, TARGET);
      assert.equal((await prisma.blmQuotaReservation.findUnique({ where: { id: other.id } }))?.note, `[คำขอ ${made.id}x] keep`);
      await q.clearRequestMarker(orgId, "no-such-request"); // ไม่ throw
      await prisma.blmQuotaReservation.deleteMany({ where: { id: other.id } });
      view = await q.loadQuotaView(ctx, deps);
      assert.deepEqual(quotaOptionsForProject(view.packages, project).filter((o) => o.packageId === idA && o.slotIndex === free).map((o) => o.kind), ["reserved"]);
      assert.equal(port.cell(TAB, rowA + free, 8), "Clicx");
      ok("request deleted: its marker is cleared, the slot stays booked and is offered again");

      await prisma.blmRequest.deleteMany({ where: { organizationId: orgId } });
    }

    // 8l) ชื่อผู้จอง / ผูกช่องที่จองไว้ก่อน / ปิดงานลงชีท / คืนโควต้าตอนลบคำขอ — แท็บแยกที่มีคอลัมน์ "ชื่อผู้จอง"
    {
      const QT = "Pkg Q";
      const [cLink, cDate, cBooker, cClient, cStatus, cRemark] = [6, 7, 8, 9, 10, 11];
      port.addTab(QT, [
        ["Type", "Website", "Price / Link", "Unit", "Start", "EXP.", "Link URL", "Published Date", "ชื่อผู้จอง", "Clients", "Status", "REMARK"],
        ["Guest", "q.com", "฿600", 6, "", "", "", "", "", "", "", ""],
        [], [], [], [], [],
      ], 8);
      await q.pullSource(orgId, sourceId, deps);
      view = await q.loadQuotaView(ctx, deps);
      const qpkg = () => view.packages.find((p) => p.tabTitle === QT)!;
      const qid = qpkg().id;
      const rowOf = (i: number) => qpkg().rowNumber + i;
      const reload = async () => { await q.pullSource(orgId, sourceId, deps); view = await q.loadQuotaView(ctx, deps); };
      const wipe = (i: number) => { for (const c of [cLink, cDate, cBooker, cClient, cStatus, cRemark]) port.tab(QT).grid[rowOf(i) - 1][c] = ""; };
      const ctxQ = { ...ctx, userName: "ผู้ทดสอบ" };
      const projQ = { id: `itest-projq-${stamp}`, name: "Qcoclient Site", clientName: "Qcoclient" };
      // โปรเจกต์ต้องมีจริงใน DB — การคืนโควต้า / ปิดงานเทียบ Clients กับชื่อลูกค้าของโปรเจกต์แบบตรงตัว
      await prisma.blmProject.create({ data: { ...projQ, organizationId: orgId, createdById: userId } });
      const newRequest = (tx: typeof prisma, targetUrl: string, projectId: string = projQ.id) =>
        tx.blmRequest.create({ data: { organizationId: orgId, projectId, targetUrl, budgetPeriod: "2026-11", requestedById: userId }, select: { id: true } });
      /** ส่งคำขอที่ให้ระบบจองช่องว่างให้ (เหมือน route) แล้วเขียนชีท + อัปเดตสำเนา */
      const bookByRequest = async (targetUrl: string, project: typeof projQ = projQ) => {
        const plan = await q.planRequestQuota(ctxQ, { packageId: qid, project, website: "" }, deps);
        const made = await prisma.$transaction(async (tx) => {
          const r = await newRequest(tx as unknown as typeof prisma, targetUrl, project.id);
          await q.claimRequestQuota(tx, ctxQ, plan, { id: r.id, targetUrl });
          return r;
        });
        await q.writeRequestQuota(plan, deps);
        await q.refreshRequestQuota(ctxQ, plan, deps);
        view = await q.loadQuotaView(ctx, deps);
        return { id: made.id, slot: plan.slotIndex, row: rowOf(plan.slotIndex) };
      };
      const resOf = (requestId: string) => prisma.blmQuotaReservation.findMany({ where: { organizationId: orgId, note: { startsWith: `[คำขอ ${requestId}]` } } });

      // (a) ชื่อผู้จองถูกเขียนตอนจอง และถูกล้างตอนยกเลิก ; แท็บที่ไม่มีคอลัมน์นี้ได้คำเตือน ไม่ล้มเหลว
      const made = await q.createReservation(ctx, { packageId: qid, reservedById: userId, client: "Qcoclient" }, deps);
      view = made.view;
      assert.equal(made.warning, undefined);
      assert.equal(port.cell(QT, rowOf(0), cBooker), "ผู้ทดสอบ");
      assert.equal(port.cell(QT, rowOf(0), cClient), "Qcoclient");
      assert.equal(qpkg().slots[0].booker, "ผู้ทดสอบ");
      const noCol = await q.createReservation(ctx, { packageId: idA, reservedById: userId, client: "NoBooker" }, deps);
      assert.ok(noCol.warning?.includes("ชื่อผู้จอง"));
      await confirmed(deps, (d) => q.cancelReservation(ctx, noCol.view.packages.find((p) => p.id === idA)!.slots.find((x) => x.client === "NoBooker")!.reservation!.id, d));
      const rid = qpkg().slots[0].reservation!.id;
      view = (await confirmed(deps, (d) => q.cancelReservation(ctx, rid, d))).view;
      for (const c of [cBooker, cClient, cStatus]) assert.ok(!port.cell(QT, rowOf(0), c));
      assert.equal(qpkg().slots[0].reservation, null);
      ok("booker name written on reservation and cleared on cancel; a sheet without the column only warns");

      // (b) ลบคำขอที่ระบบจองให้: ล้างเฉพาะ Clients / Status / ชื่อผู้จอง แล้วลบแถวจอง
      {
        const r1 = await bookByRequest("https://q.test/1");
        assert.equal(port.cell(QT, r1.row, cBooker), "ผู้ทดสอบ");
        assert.equal(port.cell(QT, r1.row, cStatus), "On Process");
        const w0 = port.writes.length;
        const rel = await q.planRequestQuotaRelease(ctxQ, r1.id, () => deps);
        assert.equal(port.writes.length, w0); // วางแผนอย่างเดียว
        assert.equal((await resOf(r1.id)).length, 1);
        assert.equal(await q.applyRequestQuotaRelease(ctxQ, rel, () => deps), undefined);
        for (const c of [cBooker, cClient, cStatus]) assert.ok(!port.cell(QT, r1.row, c));
        assert.equal((await resOf(r1.id)).length, 0);
        view = await q.loadQuotaView(ctx, deps);
        assert.equal(qpkg().slots[r1.slot].used, false);
        ok("request deleted: the slot the system booked is cleared (cells + reservation row)");

        // REMARK ที่คนพิมพ์ไว้ไม่ถูกลบ ช่องยังนับว่าใช้อยู่ + คำเตือน
        const r2 = await bookByRequest("https://q.test/2");
        port.tab(QT).grid[r2.row - 1][cRemark] = "รอลูกค้าอนุมัติ";
        const rel2 = await q.planRequestQuotaRelease(ctxQ, r2.id, () => deps);
        const warn2 = await q.applyRequestQuotaRelease(ctxQ, rel2, () => deps);
        assert.equal(port.cell(QT, r2.row, cRemark), "รอลูกค้าอนุมัติ");
        for (const c of [cBooker, cClient, cStatus]) assert.ok(!port.cell(QT, r2.row, c));
        assert.ok(warn2?.includes("REMARK"));
        assert.equal((await resOf(r2.id)).length, 0);
        wipe(r2.slot);

        // ช่องที่คนเปลี่ยน Clients เป็นลูกค้าอื่น: ไม่แตะชีท ลบแค่แถวจอง
        const r3 = await bookByRequest("https://q.test/3");
        port.tab(QT).grid[r3.row - 1][cClient] = "Other Corp";
        const w1 = port.writes.length;
        const rel3 = await q.planRequestQuotaRelease(ctxQ, r3.id, () => deps);
        const warn3 = await q.applyRequestQuotaRelease(ctxQ, rel3, () => deps);
        assert.equal(port.writes.length, w1);
        assert.equal(port.cell(QT, r3.row, cClient), "Other Corp");
        assert.equal(port.cell(QT, r3.row, cStatus), "On Process");
        assert.equal(warn3, "ช่องโควต้าในชีทถูกแก้เป็นของลูกค้าอื่นแล้ว จึงไม่ได้ล้างช่อง");
        assert.equal((await resOf(r3.id)).length, 0);
        wipe(r3.slot);

        // Status อื่นนอกจาก On Process และชื่อผู้จองที่คนแก้ ไม่ถูกลบ
        const r3b = await bookByRequest("https://q.test/3b");
        port.tab(QT).grid[r3b.row - 1][cStatus] = "Waiting";
        port.tab(QT).grid[r3b.row - 1][cBooker] = "คนอื่น";
        const warn3b = await q.applyRequestQuotaRelease(ctxQ, await q.planRequestQuotaRelease(ctxQ, r3b.id, () => deps), () => deps);
        assert.equal(port.cell(QT, r3b.row, cStatus), "Waiting");
        assert.equal(port.cell(QT, r3b.row, cBooker), "คนอื่น");
        assert.ok(!port.cell(QT, r3b.row, cClient));
        assert.ok(warn3b?.includes("Status"));
        wipe(r3b.slot);

        // Clients ที่แค่คล้ายชื่อโปรเจกต์ (ไม่ตรงทั้งคำ) ถือว่าคนแก้เอง — ไม่ล้างช่อง ไม่เขียนชีท
        const r3c = await bookByRequest("https://q.test/3c");
        port.tab(QT).grid[r3c.row - 1][cClient] = "Qcoclient Thailand";
        const w1c = port.writes.length;
        const warn3c = await q.applyRequestQuotaRelease(ctxQ, await q.planRequestQuotaRelease(ctxQ, r3c.id, () => deps), () => deps);
        assert.equal(port.writes.length, w1c);
        assert.equal(port.cell(QT, r3c.row, cClient), "Qcoclient Thailand");
        assert.equal(port.cell(QT, r3c.row, cStatus), "On Process");
        assert.equal(warn3c, "ช่องโควต้าในชีทถูกแก้เป็นของลูกค้าอื่นแล้ว จึงไม่ได้ล้างช่อง");
        assert.equal((await resOf(r3c.id)).length, 0);
        wipe(r3c.slot);
        ok("release keeps what people typed (REMARK, other Status, other booker) and leaves a slot given to another client untouched, even a similar client name");

        // (d) ปิดงาน: ลิงก์ + Status + Published Date ลงชีท ; ช่องที่ลงแล้วถูกลบคำขอ = ไม่คืนโควต้า
        const r4 = await bookByRequest("https://q.test/4");
        assert.equal(await q.publishRequestQuota(ctxQ, r4.id, "https://live.test/p4", () => deps), undefined);
        assert.equal(port.cell(QT, r4.row, cLink), "https://live.test/p4");
        assert.equal(port.cell(QT, r4.row, cStatus), "Published");
        assert.ok(String(port.cell(QT, r4.row, cDate) ?? "").length > 0);
        view = await q.loadQuotaView(ctx, deps);
        assert.equal(qpkg().slots[r4.slot].published, true);
        assert.equal(await q.publishRequestQuota(ctxQ, "no-such-request", "https://live.test/x", () => { throw new Error("no sheet call expected"); }), undefined);
        const w2 = port.writes.length;
        const warn4 = await q.applyRequestQuotaRelease(ctxQ, await q.planRequestQuotaRelease(ctxQ, r4.id, () => deps), () => deps);
        assert.equal(warn4, "ช่องโควต้ามีลิงก์งานแล้ว จึงไม่ได้คืนโควต้า");
        assert.equal(port.writes.length, w2);
        const kept = await prisma.blmQuotaReservation.findMany({ where: { organizationId: orgId, packageId: qid, slotIndex: r4.slot } });
        assert.equal(kept.length, 1);
        assert.ok(!kept[0].note.includes("[คำขอ"));
        ok("mark complete writes Link URL + Status + Published Date; a published slot is not released");

        // (d2) ลบคำขอที่ปิดงานแล้ว (เช่นคำขอทดสอบ): ลิงก์ / Published / วันที่ ที่การปิดงานของคำขอนี้เขียนเองถูกล้าง โควต้ากลับมา
        {
          /** ปิดงานเหมือน route: บันทึก liveUrl + publishedAt ที่คำขอ แล้วเขียนช่องโควต้า */
          const complete = async (id: string, liveUrl: string) => {
            await prisma.blmRequest.update({ where: { id }, data: { status: "PUBLISHED", liveUrl, publishedAt: new Date() } });
            assert.equal(await q.publishRequestQuota(ctxQ, id, liveUrl, () => deps), undefined);
          };
          const p1 = await bookByRequest("https://q.test/d2-1");
          await complete(p1.id, "https://live.test/d2-1");
          assert.equal(port.cell(QT, p1.row, cLink), "https://live.test/d2-1");
          assert.equal(port.cell(QT, p1.row, cStatus), "Published");
          // Link URL กับ Published Date ไม่ใช่เซลล์ของการจอง: ต้องยืนยันก่อน และยังไม่มีอะไรถูกเขียน
          const wd0 = port.writes.length;
          let eP: { status?: number; overwrites?: { header: string }[] } | undefined;
          try { await q.planRequestQuotaRelease(ctxQ, p1.id, () => deps); } catch (e) { eP = e as typeof eP; }
          assert.equal(eP?.status, 409, "expected 409 overwrite confirmation");
          const asked = (eP?.overwrites ?? []).map((o) => o.header).sort();
          // Status = Published ก็ต้องยืนยัน: ระบบแยกไม่ได้ว่าใครพิมพ์ ; Clients / ชื่อผู้จอง เป็นของการจอง ไม่ต้องถาม
          assert.deepEqual(asked, ["Link URL", "Published Date", "Status"].sort(), asked.join(","));
          assert.equal(port.writes.length, wd0);
          assert.equal((await resOf(p1.id)).length, 1);
          const relP = await confirmed(deps, (d) => q.planRequestQuotaRelease(ctxQ, p1.id, () => d));
          assert.equal(await q.applyRequestQuotaRelease(ctxQ, relP, () => deps), undefined);
          for (const c of [cLink, cDate, cBooker, cClient, cStatus]) assert.ok(!port.cell(QT, p1.row, c), `cell ${c} should be blank`);
          assert.equal((await resOf(p1.id)).length, 0);
          assert.equal((await prisma.blmQuotaReservation.count({ where: { organizationId: orgId, packageId: qid, slotIndex: p1.slot } })), 0);
          view = await q.loadQuotaView(ctx, deps);
          assert.equal(qpkg().slots[p1.slot].used, false);
          ok("deleting a completed request clears the link / Published / date it wrote (after confirmation) and returns the quota");

          // ลิงก์ในช่องถูกคนเปลี่ยนเป็นลิงก์อื่น: ไม่แตะชีท ไม่คืนโควต้า
          const p2 = await bookByRequest("https://q.test/d2-2");
          await complete(p2.id, "https://live.test/d2-2");
          port.tab(QT).grid[p2.row - 1][cLink] = "https://someone-else.test/x";
          const wd1 = port.writes.length;
          const warnP2 = await q.applyRequestQuotaRelease(ctxQ, await q.planRequestQuotaRelease(ctxQ, p2.id, () => deps), () => deps);
          assert.equal(warnP2, "ช่องโควต้ามีลิงก์งานแล้ว จึงไม่ได้คืนโควต้า");
          assert.equal(port.writes.length, wd1);
          assert.equal(port.cell(QT, p2.row, cLink), "https://someone-else.test/x");
          assert.equal(port.cell(QT, p2.row, cStatus), "Published");
          await prisma.blmQuotaReservation.deleteMany({ where: { organizationId: orgId, packageId: qid, slotIndex: p2.slot } });
          wipe(p2.slot);
          ok("a completed request whose slot now holds another link is not released and the sheet is not touched");

          // วันที่ลงถูกคนแก้เป็นวันอื่น: ล้างลิงก์ + Status ; วันที่อยู่ต่อ + คำเตือน
          const p3 = await bookByRequest("https://q.test/d2-3");
          await complete(p3.id, "https://live.test/d2-3");
          port.tab(QT).grid[p3.row - 1][cDate] = "1 January 2020";
          const relP3 = await confirmed(deps, (d) => q.planRequestQuotaRelease(ctxQ, p3.id, () => d));
          const warnP3 = await q.applyRequestQuotaRelease(ctxQ, relP3, () => deps);
          assert.ok(warnP3?.includes("Published Date"), String(warnP3));
          assert.equal(port.cell(QT, p3.row, cDate), "1 January 2020");
          for (const c of [cLink, cBooker, cClient, cStatus]) assert.ok(!port.cell(QT, p3.row, c), `cell ${c} should be blank`);
          assert.equal((await resOf(p3.id)).length, 0);
          wipe(p3.slot);
          ok("a Published Date someone changed by hand is kept, with a warning");

          // ลิงก์ถูกลบออกจากชีทเองแล้ว แต่ Published + วันที่ยังอยู่: ล้างส่วนที่เหลือ โควต้ากลับมา
          const p4 = await bookByRequest("https://q.test/d2-4");
          await complete(p4.id, "https://live.test/d2-4");
          port.tab(QT).grid[p4.row - 1][cLink] = "";
          const relP4 = await confirmed(deps, (d) => q.planRequestQuotaRelease(ctxQ, p4.id, () => d));
          assert.equal(await q.applyRequestQuotaRelease(ctxQ, relP4, () => deps), undefined);
          for (const c of [cLink, cDate, cBooker, cClient, cStatus]) assert.ok(!port.cell(QT, p4.row, c), `cell ${c} should be blank`);
          assert.equal((await resOf(p4.id)).length, 0);

          // Status ที่แค่มีคำว่า publish อยู่ข้างใน (คนพิมพ์เอง) ไม่ถูกล้าง ช่องยังนับว่าใช้อยู่ + คำเตือน
          const p4b = await bookByRequest("https://q.test/d2-4b");
          await complete(p4b.id, "https://live.test/d2-4b");
          port.tab(QT).grid[p4b.row - 1][cStatus] = "Unpublished";
          const relP4b = await confirmed(deps, (d) => q.planRequestQuotaRelease(ctxQ, p4b.id, () => d));
          const warnP4b = await q.applyRequestQuotaRelease(ctxQ, relP4b, () => deps);
          assert.equal(port.cell(QT, p4b.row, cStatus), "Unpublished");
          assert.ok(warnP4b?.includes("Status"), String(warnP4b));
          assert.ok(!port.cell(QT, p4b.row, cLink));
          assert.equal((await resOf(p4b.id)).length, 0);
          wipe(p4b.slot);
          ok("a Status that only contains the word publish (typed by a person) is kept, with a warning");

          // ทั้งแถวถูกล้างในชีทเองแล้ว (กรณีที่เจ้าของลบในชีท): ไม่เขียนชีท ลบแค่แถวจอง
          const p5 = await bookByRequest("https://q.test/d2-5");
          await complete(p5.id, "https://live.test/d2-5");
          wipe(p5.slot);
          const wd2 = port.writes.length;
          assert.equal(await q.applyRequestQuotaRelease(ctxQ, await q.planRequestQuotaRelease(ctxQ, p5.id, () => deps), () => deps), undefined);
          assert.equal(port.writes.length, wd2);
          assert.equal((await resOf(p5.id)).length, 0);
          view = await q.loadQuotaView(ctx, deps);
          assert.equal(qpkg().slots[p5.slot].used, false);
          ok("a slot already cleared in the sheet by hand: only the reservation row is removed, the sheet is not written");
        }

        // ช่องที่มีลิงก์อื่นอยู่ก่อน: ไม่เขียนทับ คืนคำเตือน ไม่ throw
        const r5 = await bookByRequest("https://q.test/5");
        port.tab(QT).grid[r5.row - 1][cLink] = "http://other.test/a";
        const warn5 = await q.publishRequestQuota(ctxQ, r5.id, "https://live.test/p5", () => deps);
        assert.ok(warn5?.startsWith("อัปเดตชีทโควต้าไม่ครบ:") && warn5.includes("Link URL มีลิงก์อื่นอยู่แล้ว"));
        assert.equal(port.cell(QT, r5.row, cLink), "http://other.test/a");
        assert.notEqual(port.cell(QT, r5.row, cStatus), "Published");
        port.failReads = { code: 500, message: "boom" };
        const warn5b = await q.publishRequestQuota(ctxQ, r5.id, "https://live.test/p5", () => deps);
        port.failReads = null;
        assert.ok(warn5b?.startsWith("อัปเดตชีทโควต้าไม่สำเร็จ:") && warn5b.endsWith("แก้ที่หน้า Quota เอง"));
        ok("publish refuses to replace another link (warning), and never throws on a sheet error");

        // ปิดงาน: ช่องที่คนเปลี่ยนเป็นลูกค้าอื่น หรือช่องที่ถูกล้างไปแล้ว — ไม่เขียนอะไรลงชีทเลย
        const r6 = await bookByRequest("https://q.test/6");
        port.tab(QT).grid[r6.row - 1][cClient] = "Other Corp";
        const w3 = port.writes.length;
        const warn6 = await q.publishRequestQuota(ctxQ, r6.id, "https://live.test/p6", () => deps);
        assert.ok(warn6?.includes('"Other Corp"') && warn6.includes("ไม่ตรงกับโปรเจกต์ของคำขอ"), String(warn6));
        assert.equal(port.writes.length, w3);
        assert.ok(!port.cell(QT, r6.row, cLink));
        assert.equal(port.cell(QT, r6.row, cStatus), "On Process");
        wipe(r6.slot);
        const warn6b = await q.publishRequestQuota(ctxQ, r6.id, "https://live.test/p6", () => deps);
        assert.ok(warn6b?.includes("ในชีทว่างอยู่"), String(warn6b));
        assert.equal(port.writes.length, w3);
        for (const c of [cLink, cDate, cStatus]) assert.ok(!port.cell(QT, r6.row, c));
        await q.applyRequestQuotaRelease(ctxQ, await q.planRequestQuotaRelease(ctxQ, r6.id, () => deps), () => deps);
        assert.equal((await resOf(r6.id)).length, 0);
        ok("publish writes nothing into a slot that now belongs to another client or was wiped");

        // ปิดงาน + dropdown ของ Status: ใช้ตัวสะกด Published ของชีท / dropdown แบบเข้มที่ไม่มีตัวเลือก = ไม่เขียน Status (ลิงก์กับวันที่ยังลง)
        const NO_OPTION_WARNING = 'dropdown ของ Status ในชีทไม่มีตัวเลือก "Published"';
        const resetFake = () => { port.cellOptions = {}; port.failOptions = null; port.failWrites = null; port.beforeWrite = null; };
        /** ล้างช่องในชีทแล้วคืนโควต้าของคำขอ (ช่องที่ปิดงานแล้วจะไม่คืนเอง) เพื่อให้เคสถัดไปมีช่องว่างเท่าเดิม */
        const freeSlot = async (r: { id: string; slot: number }) => {
          wipe(r.slot);
          await q.applyRequestQuotaRelease(ctxQ, await q.planRequestQuotaRelease(ctxQ, r.id, () => deps), () => deps);
          assert.equal((await resOf(r.id)).length, 0);
        };
        try {
          // (a) dropdown มี PUBLISHED = เขียน Status ตามตัวสะกดของชีท ไม่มีคำเตือน
          const r7a = await bookByRequest("https://q.test/7a");
          port.cellOptions["*"] = { options: ["On Process", "PUBLISHED"], strict: true };
          const warn7a = await q.publishRequestQuota(ctxQ, r7a.id, "https://live.test/p7a", () => deps);
          resetFake();
          assert.equal(warn7a, undefined, String(warn7a));
          assert.equal(port.cell(QT, r7a.row, cStatus), "PUBLISHED");
          assert.equal(port.cell(QT, r7a.row, cLink), "https://live.test/p7a");
          assert.ok(String(port.cell(QT, r7a.row, cDate) ?? "").length > 0);
          await freeSlot(r7a);
          ok("publish: a Published option in the Status dropdown is written in the sheet's own spelling, no warning");

          // (b) dropdown แบบเข้มไม่มี Published = ไม่แตะ Status, ลิงก์ + วันที่ลง, มีคำเตือน
          const r7b = await bookByRequest("https://q.test/7b");
          port.cellOptions["*"] = { options: ["On Process", "Done"], strict: true };
          const warn7b = await q.publishRequestQuota(ctxQ, r7b.id, "https://live.test/p7b", () => deps);
          resetFake();
          assert.equal(port.cell(QT, r7b.row, cStatus), "On Process");
          assert.equal(port.cell(QT, r7b.row, cLink), "https://live.test/p7b");
          assert.ok(String(port.cell(QT, r7b.row, cDate) ?? "").length > 0);
          assert.ok(warn7b?.includes(NO_OPTION_WARNING), String(warn7b));
          await freeSlot(r7b);
          ok("publish: a strict Status dropdown without Published leaves Status alone, still writes link + date, and warns");

          // (c) ไม่มีข้อมูล dropdown แต่ชีทปฏิเสธค่า Status ตอนเขียน = เขียนซ้ำครั้งเดียวโดยไม่มี Status + คำเตือนเดียวกัน
          const r7c = await bookByRequest("https://q.test/7c");
          port.cellOptions = {};
          let writeCalls = 0;
          port.beforeWrite = () => {
            writeCalls++;
            port.failWrites = writeCalls === 1 ? new Error("Invalid data validation: input must be one of the list") : null;
          };
          const warn7c = await q.publishRequestQuota(ctxQ, r7c.id, "https://live.test/p7c", () => deps);
          const calls7c = writeCalls;
          resetFake();
          assert.equal(calls7c, 2);
          assert.equal(port.cell(QT, r7c.row, cStatus), "On Process");
          assert.equal(port.cell(QT, r7c.row, cLink), "https://live.test/p7c");
          assert.ok(String(port.cell(QT, r7c.row, cDate) ?? "").length > 0);
          assert.ok(warn7c?.includes(NO_OPTION_WARNING), String(warn7c));
          await freeSlot(r7c);
          ok("publish: a sheet that rejects the Status value is retried once without Status (link + date kept, warning added)");

          // (d) โปรเจกต์ถูกเปลี่ยนชื่อหลังจอง: Clients ในชีทยังเป็นชื่อเดิมที่ระบบเขียน (projectName ของแถวจอง) = ยังเป็นช่องของคำขอนี้
          const projD = { id: `itest-projd-${stamp}`, name: "Qrenamed Original", clientName: "" };
          await prisma.blmProject.create({ data: { ...projD, organizationId: orgId, createdById: userId } });
          const renameD = (name: string) => prisma.blmProject.update({ where: { id: projD.id }, data: { name } });
          try {
            const r7d1 = await bookByRequest("https://q.test/7d1", projD);
            assert.equal(port.cell(QT, r7d1.row, cClient), projD.name);
            assert.equal((await resOf(r7d1.id))[0].projectName, projD.name);
            await renameD("Qrenamed Brand New");
            const warn7d1 = await q.publishRequestQuota(ctxQ, r7d1.id, "https://live.test/p7d1", () => deps);
            assert.equal(warn7d1, undefined, String(warn7d1));
            assert.equal(port.cell(QT, r7d1.row, cLink), "https://live.test/p7d1");
            assert.equal(port.cell(QT, r7d1.row, cStatus), "Published");
            await freeSlot(r7d1);
            await renameD(projD.name);
            ok("publish: a slot whose Clients is the project's name at booking time still counts as the request's after the project is renamed");

            const r7d2 = await bookByRequest("https://q.test/7d2", projD);
            await renameD("Qrenamed Brand New");
            const rel7d2 = await q.planRequestQuotaRelease(ctxQ, r7d2.id, () => deps);
            assert.equal(await q.applyRequestQuotaRelease(ctxQ, rel7d2, () => deps), undefined);
            for (const c of [cBooker, cClient, cStatus]) assert.ok(!port.cell(QT, r7d2.row, c));
            assert.equal((await resOf(r7d2.id)).length, 0);
            ok("release: the sheet cells are cleared when Clients is the project's name at booking time, even after the project is renamed");
          } finally {
            resetFake();
            await prisma.blmRequest.deleteMany({ where: { organizationId: orgId, projectId: projD.id } });
            await prisma.blmProject.deleteMany({ where: { id: projD.id } });
          }
        } finally {
          resetFake();
        }
        await reload();

        // เปลี่ยนผู้จอง: ชื่อที่คนพิมพ์เองในชีทไม่ถูกเขียนทับ ; เซลล์ว่างหรือยังเป็นชื่อผู้จองคนเดิม = เขียนชื่อใหม่
        await reload();
        const reservedBefore = new Set(qpkg().slots.filter((x) => x.reservation).map((x) => x.index));
        view = (await q.createReservation(ctx, { packageId: qid, reservedById: userId, client: "Qcoclient" }, deps)).view;
        const bs = qpkg().slots.find((x) => x.reservation && !reservedBefore.has(x.index))!;
        const [bRow, bid] = [rowOf(bs.index), bs.reservation!.id];
        assert.equal(port.cell(QT, bRow, cBooker), "ผู้ทดสอบ");
        port.tab(QT).grid[bRow - 1][cBooker] = "คนพิมพ์เอง";
        const w4 = port.writes.length;
        const ch1 = await q.updateReservation(ctx, bid, { reservedById: userId2 }, deps);
        assert.ok(ch1.warning?.includes("ไม่ใช่ชื่อผู้จองคนเดิมในระบบ"), String(ch1.warning));
        assert.equal(port.writes.length, w4);
        assert.equal(port.cell(QT, bRow, cBooker), "คนพิมพ์เอง");
        assert.equal((await prisma.blmQuotaReservation.findUnique({ where: { id: bid } }))?.reservedById, userId2);
        port.tab(QT).grid[bRow - 1][cBooker] = "";
        const ch2 = await q.updateReservation(ctx, bid, { reservedById: userId }, deps);
        assert.equal(ch2.warning, undefined);
        assert.equal(port.cell(QT, bRow, cBooker), "ผู้ทดสอบ");
        const ch3 = await q.updateReservation(ctx, bid, { reservedById: userId2 }, deps);
        assert.equal(ch3.warning, undefined);
        assert.equal(port.cell(QT, bRow, cBooker), "คนใหม่");
        const w5 = port.writes.length;
        const ch4 = await q.updateReservation(ctx, bid, { reservedById: userId2, note: "same booker" }, deps);
        assert.equal(ch4.warning, undefined);
        assert.equal(port.writes.length, w5);
        view = (await confirmed(deps, (d) => q.cancelReservation(ctx, bid, d))).view;
        for (const c of [cBooker, cClient, cStatus]) assert.ok(!port.cell(QT, bRow, c));
        ok("changing the booker never replaces a name a person typed; blank or the old booker's name is replaced");
        await reload();
      }

      // (b2) dropdown ของคอลัมน์ Clients: ชื่อที่อยู่ในรายการ = เขียนตามตัวสะกดของชีท ; ไม่อยู่ = จองต่อ + คำเตือนพร้อมลิงก์เปิดชีท ;
      //      dropdown แบบเข้ม (ปฏิเสธค่านอกรายการ) = ไม่จอง ไม่เขียนอะไร ; ระบบไม่แก้ rule ของชีทเอง
      {
        await reload();
        const gid = port.tab(QT).sheetId;
        const setDropdown = (options: string[], strict = false) => {
          port.cellOptions = {};
          for (let i = 0; i < (qpkg().units ?? 6) + 3; i++) port.cellOptions[`${QT}!J${rowOf(i)}`] = { options, strict };
        };
        const clearDropdown = () => { port.cellOptions = {}; port.failOptions = null; };
        const bookDirect = async (client: string) => {
          const before = new Set(qpkg().slots.filter((x) => x.reservation).map((x) => x.index));
          const res = await q.createReservation(ctx, { packageId: qid, reservedById: userId, client }, deps);
          view = res.view;
          const s = qpkg().slots.find((x) => x.reservation && !before.has(x.index))!;
          return { res, index: s.index, row: rowOf(s.index), rid: s.reservation!.id };
        };
        const cancel = async (rid: string) => { view = (await confirmed(deps, (d) => q.cancelReservation(ctx, rid, d))).view; };
        const linkTo = (row: number) => `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/edit#gid=${gid}&range=J${row}`;
        try {
          // ชื่อเดียวกันแต่สะกดต่าง = ใช้ตัวสะกดของ dropdown ไม่มีคำเตือน ไม่มีลิงก์
          setDropdown(["Other", "DropCo"]);
          const d1 = await bookDirect("dropco");
          assert.equal(d1.res.warning, undefined, String(d1.res.warning));
          assert.equal(d1.res.warningLink, undefined);
          assert.equal(port.cell(QT, d1.row, cClient), "DropCo");
          // แก้ Clients ของช่อง: ใช้ตัวสะกดของ dropdown เหมือนกัน
          const up = await confirmed(deps, (d) => q.updateSlot(ctx, qid, d1.index, { client: "other" }, d));
          view = up.view;
          assert.equal(up.warning, undefined, String(up.warning));
          assert.equal(port.cell(QT, d1.row, cClient), "Other");
          // แก้ Clients เป็นชื่อที่ไม่มีใน dropdown = เขียนต่อ + คำเตือนพร้อมลิงก์ไปเซลล์นั้น
          const up2 = await confirmed(deps, (d) => q.updateSlot(ctx, qid, d1.index, { client: "Brandnew Edit" }, d));
          view = up2.view;
          assert.ok(up2.warning?.includes("ยังไม่มีใน dropdown ของคอลัมน์ Clients"), String(up2.warning));
          assert.deepEqual(up2.warningLink, { url: linkTo(d1.row), label: "เปิดชีท" });
          assert.equal(port.cell(QT, d1.row, cClient), "Brandnew Edit");
          await cancel(d1.rid);
          ok("Clients dropdown: a client in the list is written in the sheet's own spelling, no warning (booking and slot edit)");

          // ลูกค้าใหม่ที่ไม่มีใน dropdown (ไม่เข้ม) = จองสำเร็จ + คำเตือน + ลิงก์ไปเซลล์ Clients ของช่องนั้น
          setDropdown(["Other", "DropCo"]);
          const d2 = await bookDirect("Brandnew Co");
          assert.ok(d2.res.warning?.includes('ลูกค้า "Brandnew Co" ยังไม่มีใน dropdown ของคอลัมน์ Clients'), String(d2.res.warning));
          assert.deepEqual(d2.res.warningLink, { url: linkTo(d2.row), label: "เปิดชีท" });
          assert.equal(port.cell(QT, d2.row, cClient), "Brandnew Co");
          assert.equal(port.cell(QT, d2.row, cBooker), "ผู้ทดสอบ");
          assert.equal(port.other.some((r) => JSON.stringify(r).includes("setDataValidation")), false, "the validation rule is never rewritten");
          await cancel(d2.rid);
          ok("Clients dropdown: a brand-new client is still booked, with a warning and a link to the Clients cell; the rule is not touched");

          // คำขอ (ระบบจองให้): แผนพกคำเตือน + ลิงก์ และชื่อที่จะเขียน ; ชื่อที่มีใน dropdown ใช้ตัวสะกดของชีท
          const freeRow = rowOf(qpkg().slots.find((x) => !x.used && !x.reservation)!.index);
          const planNew = await q.planRequestQuota(ctxQ, { packageId: qid, project: { id: "p-new", name: "Brandnew Site", clientName: "Brandnew Co" }, website: "" }, deps);
          assert.equal(planNew.client, "Brandnew Co");
          assert.ok(planNew.warning?.includes("ยังไม่มีใน dropdown ของคอลัมน์ Clients"), String(planNew.warning));
          assert.deepEqual(planNew.warningLink, { url: linkTo(freeRow), label: "เปิดชีท" });
          const planOld = await q.planRequestQuota(ctxQ, { packageId: qid, project: { id: "p-old", name: "Drop Site", clientName: "dropco" }, website: "" }, deps);
          assert.equal(planOld.client, "DropCo");
          assert.equal(planOld.warningLink, undefined);
          assert.ok(!planOld.warning?.includes("dropdown"), String(planOld.warning));
          ok("Clients dropdown: a request booking plan carries the warning and link, or the dropdown's spelling");

          // เซลล์ไม่มี dropdown / อ่าน dropdown ไม่ได้ = จองตามเดิม ไม่มีคำเตือน
          clearDropdown();
          const d3 = await bookDirect("Brandnew Co");
          assert.equal(d3.res.warning, undefined, String(d3.res.warning));
          assert.equal(d3.res.warningLink, undefined);
          assert.equal(port.cell(QT, d3.row, cClient), "Brandnew Co");
          await cancel(d3.rid);
          setDropdown(["Other"], true);
          port.failOptions = new Error("options read failed");
          const d4 = await bookDirect("Brandnew Co");
          assert.equal(d4.res.warning, undefined, String(d4.res.warning));
          assert.equal(port.cell(QT, d4.row, cClient), "Brandnew Co");
          port.failOptions = null;
          clearDropdown();
          await cancel(d4.rid);
          ok("Clients dropdown: no dropdown, or a dropdown that cannot be read, never blocks or warns");

          // dropdown แบบเข้มที่ไม่มีชื่อนี้ = 400 พร้อมลิงก์ในข้อความ ; ยังไม่มีอะไรถูกเขียน ไม่มีแถวจองค้าง
          setDropdown(["Other", "DropCo"], true);
          const [w0, n0] = [port.writes.length, await prisma.blmQuotaReservation.count({ where: { organizationId: orgId } })];
          await assert.rejects(
            () => q.createReservation(ctx, { packageId: qid, reservedById: userId, client: "Brandnew Co" }, deps),
            (e) => e instanceof q.QuotaError && e.status === 400 && e.message.includes("ไม่อยู่ใน dropdown ของคอลัมน์ Clients") && e.message.includes(linkTo(freeRow)),
          );
          await assert.rejects(
            () => q.planRequestQuota(ctxQ, { packageId: qid, project: { id: "p-new", name: "Brandnew Site", clientName: "Brandnew Co" }, website: "" }, deps),
            (e) => e instanceof q.QuotaError && e.status === 400,
          );
          assert.equal(port.writes.length, w0);
          assert.equal(await prisma.blmQuotaReservation.count({ where: { organizationId: orgId } }), n0);
          assert.ok(!port.cell(QT, freeRow, cClient));
          // ชื่อที่อยู่ในรายการแบบเข้ม = จองได้ตามปกติ
          const d5 = await bookDirect("DROPCO");
          assert.equal(port.cell(QT, d5.row, cClient), "DropCo");
          await cancel(d5.rid);
          ok("Clients dropdown: a strict list without the client refuses the booking before anything is written");
        } finally {
          clearDropdown();
        }
        await reload();
      }

      // (c) ผูกช่องที่จองไว้ก่อนกับคำขอ — ไม่เขียนชีท ; ลบคำขอ = คืนสภาพเดิม ไม่แตะชีท
      {
        const free = qpkg().slots.filter((x) => !x.used && !x.reservation).map((x) => x.index);
        assert.ok(free.length >= 2, "package Q needs two free slots here");
        const [iRes, iSheet] = free;
        const setBooked = (i: number) => { port.tab(QT).grid[rowOf(i) - 1][cClient] = "Qcoclient"; port.tab(QT).grid[rowOf(i) - 1][cStatus] = "On Process"; };
        setBooked(iRes);
        setBooked(iSheet);
        await prisma.blmQuotaReservation.create({
          data: { organizationId: orgId, packageId: qid, slotIndex: iRes, reservedById: userId, website: "q.com", projectId: projQ.id, projectName: projQ.name, note: "ต้นฉบับ", createdById: userId },
        });
        await reload();
        const w0 = port.writes.length;
        const link = await q.planRequestSlotLink(ctxQ, { packageId: qid, slotIndex: iRes, project: projQ });
        assert.equal(link.kind, "reserved");
        assert.ok(link.reservationId);
        const linkS = await q.planRequestSlotLink(ctxQ, { packageId: qid, slotIndex: iSheet, project: projQ });
        assert.equal(linkS.kind, "sheet");
        assert.equal(linkS.reservationId, null);
        await assert.rejects(() => q.planRequestSlotLink(ctxQ, { packageId: qid, slotIndex: 0, project: projQ }), (e) => e instanceof q.QuotaError && e.status === 400);
        await assert.rejects(() => q.planRequestSlotLink(ctxQ, { packageId: "nope", slotIndex: 0, project: projQ }), (e) => e instanceof q.QuotaError && e.status === 404);

        const claim = (l: typeof link, targetUrl: string) =>
          prisma.$transaction(async (tx) => {
            const r = await newRequest(tx as unknown as typeof prisma, targetUrl);
            await q.claimRequestSlotLink(tx, ctxQ, l, { id: r.id, targetUrl }, projQ);
            return r;
          });
        const rReq = await claim(link, "https://q.test/res");
        const sReq = await claim(linkS, "https://q.test/sheet");
        const { requestLinkKind } = await import("./quota-request");
        const rRow = (await resOf(rReq.id))[0];
        const sRow = (await resOf(sReq.id))[0];
        assert.equal(rRow.note, `[คำขอ ${rReq.id}] [จองไว้ก่อน] ต้นฉบับ`);
        assert.equal(requestLinkKind(rRow.note), "reserved");
        assert.equal(sRow.note, `[คำขอ ${sReq.id}] [จองจากชีท] https://q.test/sheet`);
        assert.equal(sRow.projectId, projQ.id);
        assert.equal(sRow.reservedById, userId);
        assert.equal(port.writes.length, w0);
        // ช่องที่ถูกผูกแล้วผูกซ้ำไม่ได้ (ทั้งตอนวางแผน และตอน claim ที่วางแผนไว้ก่อน)
        for (const i of [iRes, iSheet]) {
          await assert.rejects(() => q.planRequestSlotLink(ctxQ, { packageId: qid, slotIndex: i, project: projQ }), (e) => e instanceof q.QuotaError && e.status === 409);
        }
        for (const l of [link, linkS]) {
          const lost = await claim(l, "https://q.test/late").then(() => null, (e: unknown) => q.requestQuotaClaimError(e));
          assert.ok(lost instanceof q.QuotaError && lost.status === 409 && lost.message === "ช่องนี้เพิ่งถูกจอง — โหลดใหม่แล้วลองอีกครั้ง");
        }
        assert.equal(await prisma.blmRequest.count({ where: { organizationId: orgId, targetUrl: "https://q.test/late" } }), 0);
        // ลบคำขอ: ช่องที่จองไว้ก่อนกลับเป็นของเดิม ช่องที่จองจากชีทเหลือแต่ในชีท — ไม่เรียกชีทเลย
        let sheetCalls = 0;
        const noSheet = () => { sheetCalls++; return deps; };
        assert.equal(await q.applyRequestQuotaRelease(ctxQ, await q.planRequestQuotaRelease(ctxQ, rReq.id, noSheet), noSheet), undefined);
        assert.equal(await q.applyRequestQuotaRelease(ctxQ, await q.planRequestQuotaRelease(ctxQ, sReq.id, noSheet), noSheet), undefined);
        assert.equal(sheetCalls, 0);
        assert.equal(port.writes.length, w0);
        assert.equal((await prisma.blmQuotaReservation.findUnique({ where: { id: rRow.id } }))?.note, "ต้นฉบับ");
        assert.equal(await prisma.blmQuotaReservation.count({ where: { id: sRow.id } }), 0);
        assert.equal(port.cell(QT, rowOf(iRes), cClient), "Qcoclient");
        assert.equal(port.cell(QT, rowOf(iSheet), cClient), "Qcoclient");
        await reload();
        assert.equal((await q.planRequestSlotLink(ctxQ, { packageId: qid, slotIndex: iRes, project: projQ })).kind, "reserved");
        assert.equal((await q.planRequestSlotLink(ctxQ, { packageId: qid, slotIndex: iSheet, project: projQ })).kind, "sheet");
        ok("pre-booked slots link to a request without touching the sheet and go back when the request is deleted");
      }
      await prisma.blmRequest.deleteMany({ where: { organizationId: orgId } });
    }

    // 8c) one vendor, several websites in ONE write: Type + Vendor once, merged over the whole group;
    //     Website / Price / Unit belong to each website (a website with n Unit takes n rows)
    {
      const VT = "Contracts";
      const HEAD = ["Type", "Vendor", "Website", "Price", "Unit", "Start Date", "Expire", "Link URL", "Published Date", "ชื่อผู้จอง", "Clients", "Status", "REMARK"];
      // แท็บมีแถวไม่พอ: กลุ่ม 7 แถวต้องขยายแท็บเองก่อนเขียน
      const vt = port.addTab(VT, [HEAD], 6);
      await q.pullSource(orgId, sourceId, deps);
      type Merge = Record<string, { range: Record<string, number> }>;
      const mergesSince = (mark: number, col: number) => (port.other.slice(mark) as Merge[])
        .filter((r) => r.mergeCells && r.mergeCells.range.sheetId === vt.sheetId && r.mergeCells.range.startColumnIndex === col)
        .map((r) => [r.mergeCells.range.startRowIndex + 1, r.mergeCells.range.endRowIndex]);
      const base = { sourceId, tabTitle: VT, type: "News", websiteText: "PI Rich" };
      // แพ็กเกจเดี่ยว (sites 1 รายการ = รูปแบบเดิม): vendor กับ URL อยู่แถวเดียวกัน
      let mark = port.other.length;
      await q.createPackage(ctx, { ...base, websiteText: "Solo", sites: [{ siteUrl: "https://solo.example.com", priceText: "1000", units: 3 }] }, deps);
      assert.equal(port.cell(VT, 2, 1), "Solo");
      assert.equal(port.cell(VT, 2, 2), "https://solo.example.com");
      assert.equal(port.cell(VT, 2, 4), 3);
      assert.deepEqual(mergesSince(mark, 1), [[2, 4]]);

      const sites = [
        { siteUrl: "https://a.example.com/", priceText: "5,500 THB", units: 1 },
        { siteUrl: "https://b.example.com/", priceText: "11,000 THB", units: 2 },
        { siteUrl: "https://c.example.com/", units: 3 },
        { siteUrl: "https://d.example.com/", priceText: "4,000 THB", units: 1 },
      ];
      mark = port.other.length;
      const made = await q.createPackage(ctx, { ...base, sites }, deps);
      assert.equal(made.warning, undefined, "group written and read back without a warning");
      assert.ok(vt.rowCount >= 11, "tab grew to hold the group");
      // แถว 5-11: Type + Vendor เซลล์เดียวที่แถวแรก
      assert.equal(port.cell(VT, 5, 0), "News");
      assert.equal(port.cell(VT, 5, 1), "PI Rich");
      for (let r = 6; r <= 11; r++) {
        assert.equal(port.cell(VT, r, 0) ?? "", "", `Type not repeated on row ${r}`);
        assert.equal(port.cell(VT, r, 1) ?? "", "", `vendor not repeated on row ${r}`);
      }
      // Website / Price / Unit ของแต่ละเว็บที่แถวแรกของเว็บนั้น: 5 (1), 6-7 (2), 8-10 (3), 11 (1)
      assert.deepEqual([5, 6, 7, 8, 9, 10, 11].map((r) => port.cell(VT, r, 2) ?? ""), [sites[0].siteUrl, sites[1].siteUrl, "", sites[2].siteUrl, "", "", sites[3].siteUrl]);
      assert.deepEqual([5, 6, 7, 8, 9, 10, 11].map((r) => port.cell(VT, r, 3) ?? ""), ["5,500 THB", "11,000 THB", "", "", "", "", "4,000 THB"]);
      assert.deepEqual([5, 6, 7, 8, 9, 10, 11].map((r) => port.cell(VT, r, 4) ?? ""), [1, 2, "", 3, "", "", 1]);
      assert.equal(port.cell(VT, 12, 2) ?? "", "", "nothing below the group");
      // รวมเซลล์: Type / Vendor / Start / Expire ทั้งกลุ่ม, Website / Price / Unit รายเว็บ
      for (const c of [0, 1, 5, 6]) assert.deepEqual(mergesSince(mark, c), [[5, 11]], `group merge col ${c}`);
      for (const c of [2, 3, 4]) assert.deepEqual(mergesSince(mark, c), [[6, 7], [8, 10]], `site merge col ${c}`);
      // แถวเดิมข้างบนไม่ถูกแตะ
      assert.equal(port.cell(VT, 2, 1), "Solo");
      assert.equal(port.cell(VT, 2, 4), 3);

      const inTab = () => made.view.packages.filter((p) => p.tabTitle === VT).sort((x, y) => x.rowNumber - y.rowNumber);
      assert.deepEqual(inTab().map((p) => [p.rowNumber, p.websiteText, p.vendorName, p.siteUrl, p.units, p.type]), [
        [2, "Solo", "Solo", "https://solo.example.com", 3, "News"],
        [5, "PI Rich", "PI Rich", sites[0].siteUrl, 1, "News"],
        [6, "", "PI Rich", sites[1].siteUrl, 2, "News"],
        [8, "", "PI Rich", sites[2].siteUrl, 3, "News"],
        [11, "", "PI Rich", sites[3].siteUrl, 1, "News"],
      ]);
      assert.deepEqual(inTab().slice(1).map((p) => [p.totalPrice, p.pricePerLink]), [[5500, 5500], [11000, 5500], [null, null], [4000, 4000]]);
      ok("vendor group: one write, vendor cell once, Unit / Price / Website per website");

      // แก้เว็บตาม: ชื่อ vendor อยู่ใต้เซลล์รวม — ปฏิเสธก่อนแตะชีท
      const follower = inTab()[2];
      const snap = JSON.stringify(vt.grid);
      await assert.rejects(() => q.updatePackage(ctx, follower.id, { websiteText: "Other" }, deps), (e) => e instanceof q.QuotaError && e.status === 400);
      await assert.rejects(() => q.updatePackage(ctx, follower.id, { siteUrl: "" }, deps), (e) => e instanceof q.QuotaError && e.status === 400);
      await assert.rejects(() => q.updatePackage(ctx, follower.id, { type: "PR" }, deps), (e) => e instanceof q.QuotaError && e.status === 400);
      assert.equal(JSON.stringify(vt.grid), snap, "refused edits write nothing");
      ok("vendor group: a follower cannot overwrite the cells it shares with the group");

      // เพิ่ม Unit ของเว็บตาม 2 -> 4: แถวแทรกในก้อน, เซลล์ร่วมของกลุ่มยืดคลุม 5-13, ช่องของเว็บรวม 6-9
      mark = port.other.length;
      const grown = (await confirmed(deps, (d) => q.updatePackage(ctx, follower.id, { units: 4 }, d))).view;
      for (const c of [0, 1, 5, 6]) assert.deepEqual(mergesSince(mark, c).at(-1), [5, 13], `shared col ${c} re-merged over the grown group`);
      for (const c of [2, 3, 4]) assert.deepEqual(mergesSince(mark, c), [[6, 9]], `site col ${c} merged over its own rows only`);
      // ช่วงรวมของคอลัมน์ร่วมต้องไม่มีคำสั่งรวมรายแพ็กเกจที่ทับบางส่วน (Google ปฏิเสธทั้งชุด)
      for (const c of [0, 1, 5, 6]) assert.ok(mergesSince(mark, c).every(([f, l]) => f === 5 && l === 13), `no partial merge in shared col ${c}`);
      assert.equal(port.cell(VT, 5, 1), "PI Rich");
      assert.equal(port.cell(VT, 6, 4), 4);
      assert.equal(port.cell(VT, 10, 2), sites[2].siteUrl);
      assert.equal(port.cell(VT, 13, 2), sites[3].siteUrl);
      assert.deepEqual(
        grown.packages.filter((p) => p.tabTitle === VT).sort((x, y) => x.rowNumber - y.rowNumber).map((p) => [p.rowNumber, p.vendorName, p.units]),
        [[2, "Solo", 3], [5, "PI Rich", 1], [6, "PI Rich", 4], [10, "PI Rich", 3], [13, "PI Rich", 1]],
      );
      ok("vendor group: growing one website keeps the shared cells merged over the whole group");

      // กลุ่มถัดไปของ vendor อื่นต่อท้าย: ไม่ถูกดูดเข้ากลุ่มบน
      mark = port.other.length;
      const second = await q.createPackage(ctx, { ...base, websiteText: "Other", sites: [{ siteUrl: "https://e.example.com", units: 1 }, { siteUrl: "https://f.example.com", units: 1 }] }, deps);
      assert.equal(port.cell(VT, 14, 1), "Other");
      assert.equal(port.cell(VT, 15, 1) ?? "", "");
      assert.deepEqual(mergesSince(mark, 1), [[14, 15]]);
      assert.deepEqual(mergesSince(mark, 2), [], "one Unit each: no site merge");
      assert.deepEqual(
        second.view.packages.filter((p) => p.tabTitle === VT && p.rowNumber >= 13).sort((x, y) => x.rowNumber - y.rowNumber).map((p) => [p.rowNumber, p.vendorName, p.units]),
        [[13, "PI Rich", 1], [14, "Other", 1], [15, "Other", 1]],
      );

      // ไม่มีชื่อ vendor = ปฏิเสธก่อนเขียน
      const snap2 = JSON.stringify(vt.grid);
      await assert.rejects(() => q.createPackage(ctx, { ...base, websiteText: " ", sites: sites.slice(0, 2) }, deps), (e) => e instanceof q.QuotaError && e.status === 400);
      assert.equal(JSON.stringify(vt.grid), snap2);

      // แท็บที่ไม่มีคอลัมน์ Vendor กับ Website แยกกัน: ตอบ groupUnsupported โดยไม่เขียนอะไร (หน้าจอถอยไปส่งทีละแถว)
      const OT = "OneColumn";
      const ot = port.addTab(OT, [["Type", "Website", "Price / Link", "Unit", "Start", "EXP.", "Link URL", "Published Date", "Clients", "Status", "REMARK"]], 20);
      await q.pullSource(orgId, sourceId, deps);
      const snap3 = JSON.stringify(ot.grid);
      await assert.rejects(
        () => q.createPackage(ctx, { ...base, tabTitle: OT, sites: sites.slice(0, 2) }, deps),
        (e) => e instanceof q.QuotaError && e.status === 400 && e.groupUnsupported === true,
      );
      assert.equal(JSON.stringify(ot.grid), snap3, "unsupported tab: nothing written");
      ok("vendor group: other vendor stays separate; missing vendor and one-column tabs are refused before any write");
    }

    // 8d) sheet-write safety of the vendor group layout
    {
      const HEAD = ["Type", "Vendor", "Website", "Price", "Unit", "Start Date", "Expire", "Link URL", "Published Date", "ชื่อผู้จอง", "Clients", "Status", "REMARK"];
      type Merge = Record<string, { range: Record<string, number> }>;
      const mergesOf = (sheetId: number, mark: number, col: number) => (port.other.slice(mark) as Merge[])
        .filter((r) => r.mergeCells && r.mergeCells.range.sheetId === sheetId && r.mergeCells.range.startColumnIndex === col)
        .map((r) => [r.mergeCells.range.startRowIndex + 1, r.mergeCells.range.endRowIndex]);
      const rowsOf = (view: Awaited<ReturnType<typeof q.loadQuotaView>>, tab: string) =>
        view.packages.filter((p) => p.tabTitle === tab).sort((x, y) => x.rowNumber - y.rowNumber).map((p) => [p.rowNumber, p.vendorName, p.units]);

      // แพ็กเกจสุดท้ายถูกลด Unit เหลือ 1 แต่เซลล์รวมในชีทยังยาว 3 แถว (2-4): แพ็กเกจใหม่ต้องเริ่มที่แถว 5 ไม่ใช่แถว 3 ใต้เซลล์รวม
      const MT = "Leftover";
      const mt = port.addTab(MT, [HEAD, ["News", "Solo", "https://solo.example.com", "1000", 1]], 30);
      mt.merges = [0, 1, 2, 3, 4, 5, 6].map((c) => ({ startRowIndex: 1, endRowIndex: 4, startColumnIndex: c, endColumnIndex: c + 1 }));
      await q.pullSource(orgId, sourceId, deps);
      const two = [{ siteUrl: "https://a.example.com/", units: 1 }, { siteUrl: "https://b.example.com/", units: 2 }];
      let mark = port.other.length;
      const below = await q.createPackage(ctx, { sourceId, tabTitle: MT, type: "News", websiteText: "PI Rich", sites: two }, deps);
      assert.equal(port.cell(MT, 3, 1) ?? "", "", "row 3 sits under the old merge: nothing written");
      assert.equal(port.cell(MT, 4, 2) ?? "", "", "row 4 sits under the old merge: nothing written");
      assert.equal(port.cell(MT, 5, 1), "PI Rich");
      assert.deepEqual([5, 6, 7].map((r) => port.cell(MT, r, 2) ?? ""), [two[0].siteUrl, two[1].siteUrl, ""]);
      assert.deepEqual(mergesOf(mt.sheetId, mark, 1), [[5, 7]]);
      assert.match(below.warning ?? "", /แถว 3 ถึง 4/);
      assert.deepEqual(rowsOf(below.view, MT), [[2, "Solo", 1], [5, "PI Rich", 1], [6, "PI Rich", 2]]);
      // แพ็กเกจเดี่ยวใช้กฎเดียวกัน
      mt.merges = [...mt.merges, { startRowIndex: 7, endRowIndex: 9, startColumnIndex: 0, endColumnIndex: 2 }];
      const single = await q.createPackage(ctx, { sourceId, tabTitle: MT, type: "PR", websiteText: "Lone", sites: [{ siteUrl: "https://lone.example.com", units: 1 }] }, deps);
      assert.equal(port.cell(MT, 8, 1) ?? "", "");
      assert.equal(port.cell(MT, 10, 1), "Lone");
      assert.match(single.warning ?? "", /แถว 8 ถึง 9/);
      ok("create below leftover merges: rows under an existing merged cell are skipped, with a note");

      // แพ็กเกจเดี่ยวมี Website แต่ไม่มีชื่อ Vendor ต่อท้ายกลุ่ม: อ่านกลับจะกลายเป็นเว็บของ vendor ก้อนบน — ปฏิเสธก่อนเขียน
      const snap = JSON.stringify(mt.grid);
      const writesBefore = port.writes.length;
      await assert.rejects(
        () => q.createPackage(ctx, { sourceId, tabTitle: MT, type: "News", websiteText: "", sites: [{ siteUrl: "https://stray.example.com", units: 1 }] }, deps),
        (e) => e instanceof q.QuotaError && e.status === 400 && /Vendor/.test(e.message),
      );
      assert.equal(JSON.stringify(mt.grid), snap);
      assert.equal(port.writes.length, writesBefore);
      ok("single package with a Website but no Vendor name is refused before any write");

      // เพิ่ม Unit ของเว็บสุดท้ายในกลุ่ม เข้าแถวว่างที่แท็บมีอยู่แล้ว (ไม่ต้องเพิ่มแถว): ต้องรวมเซลล์ของเว็บ + ยืดเซลล์ร่วมของกลุ่ม
      const GT = "GrowLast";
      const gt = port.addTab(GT, [HEAD], 30);
      await q.pullSource(orgId, sourceId, deps);
      const g1 = await q.createPackage(ctx, { sourceId, tabTitle: GT, type: "News", websiteText: "PI Rich", sites: [{ siteUrl: "https://a.example.com/", units: 2 }, { siteUrl: "https://b.example.com/", units: 1 }] }, deps);
      const last = g1.view.packages.filter((p) => p.tabTitle === GT).sort((x, y) => x.rowNumber - y.rowNumber).at(-1)!;
      assert.equal(last.rowNumber, 4);
      const rowsBefore = gt.rowCount;
      mark = port.other.length;
      const g2 = await confirmed(deps, (d) => q.updatePackage(ctx, last.id, { units: 3 }, d));
      assert.equal(gt.rowCount, rowsBefore, "no row added: the tab already had blank rows");
      assert.equal(g2.warning, undefined);
      for (const c of [2, 3, 4]) assert.deepEqual(mergesOf(gt.sheetId, mark, c), [[4, 6]], `site col ${c} merged over the grown website`);
      for (const c of [0, 1, 5, 6]) assert.deepEqual(mergesOf(gt.sheetId, mark, c), [[2, 6]], `shared col ${c} stretched over the grown group`);
      assert.deepEqual(rowsOf(g2.view, GT), [[2, "PI Rich", 2], [4, "PI Rich", 3]]);
      ok("vendor group: the last website growing into existing blank rows still gets its merges");

      // เซลล์ร่วมของกลุ่มมีสูตรค้างนอกแถวของเว็บที่กำลังโต: ไม่รวมเซลล์ (การรวมจะลบสูตรนั้น) แจ้งเตือนแทน
      // (ค่าธรรมดาในคอลัมน์ร่วมทำให้ตัวอ่านแยกเป็นแพ็กเกจใหม่ จึงอยู่นอกกลุ่มเอง — เหลือแต่สูตรที่ผลลัพธ์ว่าง)
      const head = g2.view.packages.filter((p) => p.tabTitle === GT).sort((x, y) => x.rowNumber - y.rowNumber)[0];
      port.setFormula(GT, 5, 0, '=IF(1=2,"x","")', ""); // แถว 5 คอลัมน์ Type (คอลัมน์ที่รวมทั้งกลุ่ม) = แถวที่ 2 ของเว็บสุดท้าย
      mark = port.other.length;
      const g3 = await confirmed(deps, (d) => q.updatePackage(ctx, head.id, { units: 3 }, d));
      assert.equal(port.formula(GT, 6, 0), '=IF(1=2,"x","")', "the row moved down with the insert and kept its formula");
      assert.equal((port.other.slice(mark) as Merge[]).filter((r) => r.mergeCells).length, 0, "no merge sent");
      assert.ok(g3.warning, "merge skipped with a warning");
      assert.deepEqual(rowsOf(g3.view, GT), [[2, "PI Rich", 3], [5, "PI Rich", 3]]);
      ok("vendor group: a formula left in a shared column anywhere in the group blocks the merge");

      // เขียนชีทสำเร็จแต่โหลดผลกลับไม่ได้: ข้อความต้องบอกชัดว่าเขียนแล้ว ห้ามบันทึกซ้ำ
      const FT = "FinishFail";
      port.addTab(FT, [HEAD], 30);
      await q.pullSource(orgId, sourceId, deps);
      port.beforeWrite = () => { port.failReads = { code: 500, message: "backend error" }; };
      try {
        await assert.rejects(
          () => q.createPackage(ctx, { sourceId, tabTitle: FT, type: "News", websiteText: "Solo", sites: [{ siteUrl: "https://solo.example.com", units: 1 }] }, deps),
          (e) => e instanceof q.QuotaError && e.status !== 409 && /เพิ่มแพ็กเกจลงชีทแล้ว/.test(e.message) && /อย่ากดบันทึกซ้ำ/.test(e.message),
        );
      } finally {
        port.beforeWrite = null;
        port.failReads = null;
      }
      assert.equal(port.cell(FT, 2, 1), "Solo", "the sheet was written");
      ok("create: a failed reload after the sheet write says the package is already in the sheet");
    }

    // 9) pull failure keeps cache + records lastError
    const before = await prisma.blmQuotaPackage.count({ where: { organizationId: orgId } });
    const real = port.getSpreadsheet.bind(port);
    port.getSpreadsheet = async () => { throw { code: 403, message: "no" }; };
    await assert.rejects(() => q.pullSource(orgId, sourceId, deps), (e) => e instanceof q.QuotaError);
    port.getSpreadsheet = real;
    assert.equal(await prisma.blmQuotaPackage.count({ where: { organizationId: orgId } }), before);
    const src = await prisma.blmSheetSource.findFirst({ where: { id: sourceId } });
    assert.ok(src && src.lastError.includes("svc@example.test"));
    await q.pullStaleSources(orgId, { maxAgeMs: 0, budgetMs: 5000, force: true }, deps);
    assert.equal((await prisma.blmSheetSource.findFirst({ where: { id: sourceId } }))?.lastError, "");
    ok("pull failure keeps cache and stores Thai lastError; pullStaleSources recovers");

    // 10) remove source
    const gone = await q.removeSource(ctx, sourceId, deps);
    assert.equal(gone.sources.length, 0);
    assert.equal(await prisma.blmQuotaPackage.count({ where: { organizationId: orgId } }), 0);
    assert.equal(await prisma.blmQuotaReservation.count({ where: { organizationId: orgId } }), 0);
    await assert.rejects(() => q.removeSource(ctx, sourceId, deps), (e) => e instanceof q.QuotaError && e.status === 404);
    ok("remove source (DB only)");
    console.log(`\n${n} passed`);
  } finally {
    await prisma.blmRequest.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
    await prisma.blmProject.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
    await prisma.blmQuotaReservation.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
    await prisma.blmQuotaPackage.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
    await prisma.blmSheetSource.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: [userId, userId2] } } }).catch(() => {});
    await prisma.organization.deleteMany({ where: { id: orgId } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
