/** Run: npx tsx src/lib/backlink-management/quota-server.test.ts */
import assert from "node:assert/strict";
import { parseQuotaTab } from "./quota-sheet";
import {
  QuotaError, mayGrow, newPackageStartRow, packageUpdates, planBlockGrowth, planSlot, readPackageInput, readReservationInput,
  readSlotInput, reservationClearUpdates, slotUpdates, standardHeaderUpdate, mergePackageRequests, isBlankGrid,
  findOverwrites, assertOverwritesApproved, readConfirmOverwrite,
  MERGE_SKIPPED_MSG, blockLastRow, matchPackages, packageCellsHaveData, packageFingerprint, startRowBelowMerges,
  BOOKER_COLUMN_MISSING_MSG, bookerUpdate, publishSlotUpdates, publishedStatusSpelling, publishedStatusFromOptions, releaseOverwritesNeedingApproval,
  vendorBlock, vendorMergeRequests,
  MAX_GROUP_SITES, groupUnits, guardPackageEdit, vendorBlockSharedFields, vendorGroupMergeRequests, vendorGroupUpdates, verifyVendorGroup,
  type CellUpdate,
} from "./quota-write";
import { QUOTA_FIELD_ORDER, QUOTA_HEADERS, type QuotaColumns, type QuotaOverwrite } from "./quota-types";
import { FakeSheetsPort, FAKE_HEADER } from "./quota-fake-port";

let n = 0;
async function t(name: string, fn: () => void | Promise<void>) { await fn(); n++; console.log("ok -", name); }

const TAB = "Pkg A";
const COLS = { type: 0, website: 1, price: 2, unit: 3, start: 4, expire: 5, linkUrl: 6, publishedDate: 7, client: 8, status: 9, remark: 10 };

/** แท็บ 2 แพ็กเกจ: A = 3 แถว (ใช้ 1), B = 2 แถว (สุดท้าย) */
function sample(): FakeSheetsPort {
  const p = new FakeSheetsPort();
  p.addTab(TAB, [
    FAKE_HEADER,
    ["Guest", "a.com", "฿1000", 3, "", "", "http://x/1", "", "Acme", "Published", ""],
    [],
    [],
    ["PR", "b.com", "฿500", 2, "", ""],
    [],
  ], 6);
  return p;
}
async function parse(p: FakeSheetsPort) {
  const rows = (await p.readTabs("id", [TAB]))[TAB];
  const parsed = parseQuotaTab(TAB, rows);
  assert.ok(parsed);
  return parsed;
}

async function main() {
  await t("slotUpdates: modes + only provided fields", () => {
    const u = slotUpdates(TAB, COLS, 5, { linkUrl: "http://a", publishedDate: "2026-11-03", client: "C", status: "On Process", remark: "" });
    assert.equal(u.length, 5);
    const by = Object.fromEntries(u.map((x) => [x.range, x]));
    assert.equal(by["'Pkg A'!G5"].mode, "RAW");
    assert.equal(by["'Pkg A'!H5"].mode, "USER_ENTERED");
    assert.deepEqual(by["'Pkg A'!H5"].values, [["3 November 2026"]]);
    assert.deepEqual(by["'Pkg A'!K5"].values, [[""]]);
    assert.equal(slotUpdates(TAB, COLS, 5, { client: "x" }).length, 1);
    assert.deepEqual(slotUpdates(TAB, COLS, 5, { publishedDate: "" })[0].values, [[""]]);
  });
  await t("packageUpdates: units number, short dates, null clears", () => {
    const u = packageUpdates(TAB, COLS, 2, { units: 5, startDate: "2026-11-01", expireDate: "", type: "Guest" });
    const by = Object.fromEntries(u.map((x) => [x.range, x]));
    assert.deepEqual(by["'Pkg A'!D2"].values, [[5]]);
    assert.equal(by["'Pkg A'!D2"].mode, "RAW");
    assert.deepEqual(by["'Pkg A'!E2"].values, [["1 Nov 2026"]]);
    assert.equal(by["'Pkg A'!E2"].mode, "USER_ENTERED");
    assert.deepEqual(by["'Pkg A'!F2"].values, [[""]]);
    assert.deepEqual(packageUpdates(TAB, COLS, 2, { units: null })[0].values, [[""]]);
  });
  await t("bad date -> 400; missing column -> 400 with header name", () => {
    assert.throws(() => slotUpdates(TAB, COLS, 5, { publishedDate: "03/11/2026" }), (e) => e instanceof QuotaError && e.status === 400);
    const { remark: _r, ...noRemark } = COLS; void _r;
    assert.throws(() => slotUpdates(TAB, noRemark, 5, { remark: "x" }), (e) => e instanceof QuotaError && e.status === 400 && e.message === "ชีทนี้ไม่มีคอลัมน์ REMARK");
    assert.equal(reservationClearUpdates(TAB, noRemark, 5).length, 3);
  });
  await t("readers reject wrong types and trim/cap", () => {
    assert.throws(() => readSlotInput({ linkUrl: 5 }), QuotaError);
    assert.throws(() => readPackageInput({ units: "5" }), QuotaError);
    assert.equal(readPackageInput({ units: null }).units, null);
    assert.equal(readSlotInput({ remark: "  hi  " }).remark, "hi");
    assert.equal(readSlotInput({ remark: "x".repeat(5000) }).remark?.length, 2000);
    assert.throws(() => readReservationInput({ slotIndex: -1 }), QuotaError);
    assert.deepEqual(readSlotInput(null), {});
  });
  await t("new package start row / header", async () => {
    const parsed = await parse(sample());
    assert.equal(newPackageStartRow(parsed.headerRow, parsed.packages), 7);
    assert.equal(newPackageStartRow(1, []), 2);
    const h = standardHeaderUpdate(TAB);
    assert.equal(h.update.range, "'Pkg A'!A1:M1");
    assert.equal(h.update.values[0][6], "EXP.");
    assert.equal(h.columns.remark, 12);
    assert.equal(h.columns.siteUrl, 2);
    assert.equal(h.columns.booker, 9);
    assert.deepEqual(h.update.values[0], ["Type", "Website", "URL", "Price / Link", "Unit", "Start", "EXP.", "Link URL", "Published Date", "ชื่อผู้จอง", "Clients", "Status", "REMARK"]);
    assert.equal(QUOTA_FIELD_ORDER.length, 13);
    assert.ok(isBlankGrid([[], ["", null]]));
    assert.ok(!isBlankGrid([[], ["x"]]));
  });
  await t("planSlot: middle package insert row targets next package", async () => {
    const parsed = await parse(sample());
    const [a, b] = parsed.packages;
    assert.equal(a.slots.length, 3);
    assert.equal(planSlot(a, b, 1, 6)?.row, 3);
    assert.equal(planSlot(a, b, 3, 6), null); // เต็ม Unit แล้ว
    assert.equal(mayGrow(b, true), false);
    // ขยาย Unit ของ A เป็น 4 แล้ว (จำลอง) -> ต้องแทรกก่อนแพ็กเกจ B (แถว 5 -> index 4)
    const grown = { ...a, units: 4 };
    assert.deepEqual(planSlot(grown, b, 3, 6), { row: 5, appendRows: 0, insertAt0: 4 });
    assert.equal(planSlot(a, b, 9, 6), null);
  });
  await t("planSlot: last package beyond grid appends rows", async () => {
    const parsed = await parse(sample());
    const b = parsed.packages[1];
    assert.deepEqual(planSlot(b, null, 1, 5), { row: 6, appendRows: 1, insertAt0: null });
    assert.deepEqual(planSlot({ ...b, units: null }, null, 2, 6), { row: 7, appendRows: 1, insertAt0: null });
  });
  await t("planBlockGrowth", async () => {
    const parsed = await parse(sample());
    const [a, b] = parsed.packages;
    assert.deepEqual(planBlockGrowth(a, b, 6, 5), { appendRows: 0, insertAt0: 4, insertCount: 2, newRowCount: 5 });
    assert.deepEqual(planBlockGrowth(b, null, 6, 4), { appendRows: 2, insertAt0: null, insertCount: 0, newRowCount: 4 });
    assert.equal(planBlockGrowth(a, b, 6, 2).insertCount, 0);
  });
  await t("mergePackageRequests: 6 columns, none for 1 row", () => {
    const r = mergePackageRequests(100, COLS, 7, 4) as { mergeCells: { range: { startRowIndex: number; endRowIndex: number }; mergeType: string } }[];
    assert.equal(r.length, 6);
    assert.equal(r[0].mergeCells.range.startRowIndex, 6);
    assert.equal(r[0].mergeCells.range.endRowIndex, 10);
    assert.equal(r[0].mergeCells.mergeType, "MERGE_ALL");
    assert.equal(mergePackageRequests(100, COLS, 7, 1).length, 0);
  });
  await t("fake port: A1 writes, insert/append rows, other requests recorded", async () => {
    const p = sample();
    await p.writeCells("id", [{ range: "'Pkg A'!I3", values: [["Beta"]], mode: "RAW" }]);
    assert.equal(p.cell(TAB, 3, 8), "Beta");
    await p.batchUpdate("id", [{ insertDimension: { range: { sheetId: p.tab(TAB).sheetId, dimension: "ROWS", startIndex: 4, endIndex: 5 }, inheritFromBefore: true } }]);
    assert.equal(p.tab(TAB).rowCount, 7);
    assert.equal(p.cell(TAB, 6, 0), "PR"); // แพ็กเกจ B ถูกดันลง 1 แถว
    await p.batchUpdate("id", [{ appendDimension: { sheetId: p.tab(TAB).sheetId, dimension: "ROWS", length: 3 } }, { mergeCells: {} }]);
    assert.equal(p.tab(TAB).rowCount, 10);
    assert.equal(p.other.length, 1);
    const q = parseQuotaTab(TAB, (await p.readTabs("id", [TAB]))[TAB]);
    assert.equal(q?.packages[1].rowNumber, 6);
  });
  const rawRows = async (p: FakeSheetsPort) => (await p.readTabs("id", [TAB]))[TAB];
  const cellUpd = (range: string, v: string | number) => ({ range, values: [[v]], mode: "RAW" as const });
  const serial = (y: number, m: number, d: number) => Math.round(Date.UTC(y, m - 1, d) / 86400000) + 25569;

  await t("findOverwrites: changing a filled cell is detected", async () => {
    const rows = await rawRows(sample());
    const o = findOverwrites(TAB, COLS, rows, [cellUpd("'Pkg A'!I2", "Beta")]);
    assert.equal(o.length, 1);
    assert.equal(o[0].cell, "I2");
    assert.equal(o[0].tabTitle, TAB);
    assert.equal(o[0].oldValue, "Acme");
    assert.equal(o[0].newValue, "Beta");
    assert.equal(o[0].header, "Clients");
    assert.ok(o[0].key.includes("Acme") && o[0].key.includes("Beta"));
  });
  await t("findOverwrites: same value -> none", async () => {
    const rows = await rawRows(sample());
    assert.deepEqual(findOverwrites(TAB, COLS, rows, [cellUpd("'Pkg A'!I2", "Acme")]), []);
  });
  await t("findOverwrites: filling a blank cell -> none", async () => {
    const rows = await rawRows(sample());
    assert.deepEqual(findOverwrites(TAB, COLS, rows, [cellUpd("'Pkg A'!I3", "Beta"), cellUpd("'Pkg A'!K2", "note")]), []);
  });
  await t("findOverwrites: clearing a filled cell -> overwrite with empty newValue", async () => {
    const rows = await rawRows(sample());
    const o = findOverwrites(TAB, COLS, rows, [cellUpd("'Pkg A'!I2", "")]);
    assert.equal(o.length, 1);
    assert.equal(o[0].newValue, "");
    assert.equal(o[0].oldValue, "Acme");
  });
  await t("findOverwrites: date column compares by calendar day", async () => {
    const rows = await rawRows(sample());
    rows[1][7] = serial(2026, 11, 3); // Published Date เป็นเลข serial
    const same = findOverwrites(TAB, COLS, rows, [{ range: "'Pkg A'!H2", values: [["3 November 2026"]], mode: "USER_ENTERED" }]);
    assert.deepEqual(same, []);
    const diff = findOverwrites(TAB, COLS, rows, [{ range: "'Pkg A'!H2", values: [["4 November 2026"]], mode: "USER_ENTERED" }]);
    assert.equal(diff.length, 1);
    assert.equal(diff[0].cell, "H2");
    rows[1][4] = serial(2026, 11, 1); // Start
    assert.deepEqual(findOverwrites(TAB, COLS, rows, [{ range: "'Pkg A'!E2", values: [["1 Nov 2026"]], mode: "USER_ENTERED" }]), []);
  });
  await t("findOverwrites: unit compared numerically", async () => {
    const rows = await rawRows(sample());
    assert.deepEqual(findOverwrites(TAB, COLS, rows, [cellUpd("'Pkg A'!D2", 3)]), []);
    const o = findOverwrites(TAB, COLS, rows, [cellUpd("'Pkg A'!D2", 5)]);
    assert.equal(o.length, 1);
    assert.equal(o[0].oldValue, "3");
    assert.equal(o[0].newValue, "5");
  });
  await t("findOverwrites: multi-cell range is skipped", async () => {
    const rows = await rawRows(sample());
    assert.deepEqual(findOverwrites(TAB, COLS, rows, [standardHeaderUpdate(TAB).update]), []);
    assert.deepEqual(findOverwrites(TAB, COLS, rows, [{ range: "'Pkg A'!A1:K1", values: [["x"]], mode: "RAW" }]), []);
  });
  await t("assertOverwritesApproved: empty / approved / partial / stale", async () => {
    const rows = await rawRows(sample());
    assertOverwritesApproved([], undefined);
    assertOverwritesApproved([], []);
    const list = findOverwrites(TAB, COLS, rows, [cellUpd("'Pkg A'!I2", "Beta"), cellUpd("'Pkg A'!D2", 9)]);
    assert.equal(list.length, 2);
    assert.throws(() => assertOverwritesApproved(list, undefined), (e) => e instanceof QuotaError && e.status === 409 && e.overwrites?.length === 2);
    assert.throws(() => assertOverwritesApproved(list, []), (e) => e instanceof QuotaError && e.status === 409);
    assertOverwritesApproved(list, list.map((o) => o.key));
    assert.throws(() => assertOverwritesApproved(list, [list[0].key]), (e) => e instanceof QuotaError && e.status === 409 && e.overwrites === list);
    // key เก่า (คำนวณจากค่าเดิมอีกค่า) ต้องใช้ไม่ได้
    rows[1][8] = "Changed";
    const fresh = findOverwrites(TAB, COLS, rows, [cellUpd("'Pkg A'!I2", "Beta")]);
    assert.notEqual(fresh[0].key, list[0].key);
    assert.throws(() => assertOverwritesApproved(fresh, [list[0].key]), (e) => e instanceof QuotaError && e.status === 409 && e.overwrites?.[0].oldValue === "Changed");
  });
  await t("readConfirmOverwrite: non-array, mixed types, cap 500", () => {
    assert.deepEqual(readConfirmOverwrite(undefined), []);
    assert.deepEqual(readConfirmOverwrite("a"), []);
    assert.deepEqual(readConfirmOverwrite({ 0: "a" }), []);
    assert.deepEqual(readConfirmOverwrite(["a", 1, null, "b", {}, ["c"]]), ["a", "b"]);
    assert.equal(readConfirmOverwrite(Array.from({ length: 600 }, (_, i) => `k${i}`)).length, 500);
  });

  // ── ตัวตนของแพ็กเกจ (ลายนิ้วมือ + จับคู่ cache กับชีท) ──
  await t("packageFingerprint: type/website/price/dates only — not position, not units", async () => {
    const [a, b] = (await parse(sample())).packages;
    const fa = packageFingerprint(a);
    assert.equal(packageFingerprint({ ...a, rowNumber: 99, rowCount: 7, ordinal: 5, key: "x#5", units: 40, unitText: "40", slots: [] }), fa);
    assert.notEqual(packageFingerprint(b), fa);
    assert.notEqual(packageFingerprint({ ...a, type: "Guest2" }), fa);
    assert.notEqual(packageFingerprint({ ...a, websiteText: "z.com" }), fa);
    assert.notEqual(packageFingerprint({ ...a, priceText: "฿1" }), fa);
    assert.notEqual(packageFingerprint({ ...a, startDate: "2026-11-01" }), fa);
    assert.notEqual(packageFingerprint({ ...a, expireDate: "2027-11-01" }), fa);
    assert.equal(packageFingerprint({ ...a, type: `  ${a.type} ` }), fa); // เว้นวรรคหัวท้ายไม่นับ
    // ข้อมูล cache ที่พัง/ว่าง ไม่ throw
    assert.equal(packageFingerprint(null), packageFingerprint({}));
    assert.equal(packageFingerprint("junk"), packageFingerprint(undefined));
  });
  await t("matchPackages: a package inserted above keeps the old rows (matched by fingerprint)", () => {
    const old = [{ key: "T#1", fingerprint: "A" }, { key: "T#2", fingerprint: "B" }];
    const fresh = [{ key: "T#1", fingerprint: "X" }, { key: "T#2", fingerprint: "A" }, { key: "T#3", fingerprint: "B" }];
    const m = matchPackages(old, fresh);
    assert.deepEqual(m.pairs.slice().sort((x, y) => x[0] - y[0]), [[0, 1], [1, 2]]);
    assert.deepEqual(m.unmatchedOld, []);
    assert.deepEqual(m.unmatchedNew, [0]);
  });
  await t("matchPackages: swapped keys, removed package, edit in place, identical twins", () => {
    // สลับตำแหน่งกัน
    const swap = matchPackages([{ key: "T#1", fingerprint: "A" }, { key: "T#2", fingerprint: "B" }], [{ key: "T#1", fingerprint: "B" }, { key: "T#2", fingerprint: "A" }]);
    assert.deepEqual(swap.pairs.slice().sort((x, y) => x[0] - y[0]), [[0, 1], [1, 0]]);
    // ก้อนแรกถูกลบ: ก้อนถัดไปเลื่อนขึ้น ก้อนที่หายไม่ถูกจับคู่ด้วย key
    const removed = matchPackages([{ key: "T#1", fingerprint: "A" }, { key: "T#2", fingerprint: "B" }, { key: "T#3", fingerprint: "C" }], [{ key: "T#1", fingerprint: "B" }, { key: "T#2", fingerprint: "C" }]);
    assert.deepEqual(removed.pairs.slice().sort((x, y) => x[0] - y[0]), [[1, 0], [2, 1]]);
    assert.deepEqual(removed.unmatchedOld, [0]);
    assert.deepEqual(removed.unmatchedNew, []);
    // แก้ข้อมูลแพ็กเกจที่เดิม: จับคู่ด้วย key
    const edited = matchPackages([{ key: "T#1", fingerprint: "A" }, { key: "T#2", fingerprint: "B" }], [{ key: "T#1", fingerprint: "A2" }, { key: "T#2", fingerprint: "B" }]);
    assert.deepEqual(edited.pairs.slice().sort((x, y) => x[0] - y[0]), [[0, 0], [1, 1]]);
    // ลายนิ้วมือซ้ำกัน 2 ก้อน: key เดิมมาก่อน
    const twins = matchPackages([{ key: "T#1", fingerprint: "A" }, { key: "T#2", fingerprint: "A" }], [{ key: "T#1", fingerprint: "A" }, { key: "T#2", fingerprint: "A" }]);
    assert.deepEqual(twins.pairs.slice().sort((x, y) => x[0] - y[0]), [[0, 0], [1, 1]]);
  });
  await t("matchPackages: a stale row is never adopted by key alone, but comes back by fingerprint", () => {
    const notAdopted = matchPackages([{ key: "T#1", fingerprint: "A", stale: true }], [{ key: "T#1", fingerprint: "Z" }]);
    assert.deepEqual(notAdopted.pairs, []);
    assert.deepEqual(notAdopted.unmatchedOld, [0]);
    assert.deepEqual(notAdopted.unmatchedNew, [0]);
    const back = matchPackages([{ key: "~stale~abc", fingerprint: "A", stale: true }], [{ key: "T#2", fingerprint: "A" }]);
    assert.deepEqual(back.pairs, [[0, 0]]);
  });

  // ── แพ็กเกจสุดท้ายที่ไม่ระบุ Unit และยังไม่มีช่องถูกใช้ ──
  await t("newPackageStartRow / planBlockGrowth: empty-unit last package still occupies its own row", async () => {
    const p = new FakeSheetsPort();
    p.addTab(TAB, [
      FAKE_HEADER,
      ["Guest", "a.com", "฿1000", 3, "", "", "http://x/1", "", "Acme", "Published", ""],
      [],
      [],
      ["PR", "b.com", "฿500", "", "", ""],
    ], 5);
    const parsed = await parse(p);
    const last = parsed.packages[1];
    assert.equal(last.rowNumber, 5);
    assert.equal(last.rowCount, 0);
    assert.equal(last.slots.length, 0);
    assert.equal(blockLastRow(last), 5);
    assert.equal(newPackageStartRow(parsed.headerRow, parsed.packages), 6); // เดิมได้ 5 = เขียนทับแถวของแพ็กเกจ PR
    // ตั้ง Unit = 2 ให้ก้อนนี้: ต้องต่อท้าย 1 แถว (แถว 5-6) ไม่ใช่ 0
    assert.deepEqual(planBlockGrowth(last, null, 5, 2), { appendRows: 1, insertAt0: null, insertCount: 0, newRowCount: 2 });
    // ก้อนกลางที่ rowCount/slots เป็น 0 (ข้อมูล cache เก่า) นับว่ามี 1 แถว
    assert.equal(planBlockGrowth({ ...parsed.packages[0], rowCount: 0, slots: [] }, last, 5, 3).insertCount, 2);
  });

  // ── สูตรในเซลล์ ──
  await t("fake port: FORMULA render returns formula text; writing a value drops the formula; inserts shift formulas", async () => {
    const p = sample();
    p.setFormula(TAB, 3, 8, '=IF(1=2,"x","")', "");
    p.setFormula(TAB, 3, 10, "=A2", "Guest");
    const values = (await p.readTabs("id", [TAB]))[TAB];
    const formulas = (await p.readTabs("id", [TAB], { render: "FORMULA" }))[TAB];
    assert.ok(!values[2][8]);
    assert.equal(values[2][10], "Guest");
    assert.equal(formulas[2][8], '=IF(1=2,"x","")');
    assert.equal(formulas[2][10], "=A2");
    assert.equal(formulas[1][8], "Acme"); // เซลล์ที่ไม่ใช่สูตร ได้ค่าปกติ
    assert.equal(p.reads, 2);
    await p.batchUpdate("id", [{ insertDimension: { range: { sheetId: p.tab(TAB).sheetId, dimension: "ROWS", startIndex: 1, endIndex: 2 }, inheritFromBefore: true } }]);
    assert.equal(p.formula(TAB, 4, 8), '=IF(1=2,"x","")');
    await p.writeCells("id", [{ range: "'Pkg A'!I4", values: [["Beta"]], mode: "RAW" }]);
    assert.equal(p.formula(TAB, 4, 8), undefined);
    assert.equal(p.formula(TAB, 4, 10), "=A2");
  });
  await t("findOverwrites: a formula cell always needs confirmation, even when it shows blank or the same value", async () => {
    const p = sample();
    p.setFormula(TAB, 3, 8, '=IF(1=2,"x","")', "");
    p.setFormula(TAB, 2, 9, '="Published"', "Published");
    const rows = await rawRows(p);
    const formulas = (await p.readTabs("id", [TAB], { render: "FORMULA" }))[TAB];
    // ไม่ส่งตารางสูตร = พฤติกรรมเดิม (เซลล์ที่แสดงว่าง ไม่ต้องยืนยัน)
    assert.deepEqual(findOverwrites(TAB, COLS, rows, [cellUpd("'Pkg A'!I3", "Beta")]), []);
    const o = findOverwrites(TAB, COLS, rows, [cellUpd("'Pkg A'!I3", "Beta")], formulas);
    assert.equal(o.length, 1);
    assert.equal(o[0].cell, "I3");
    assert.equal(o[0].oldValue, '=IF(1=2,"x","")');
    assert.equal(o[0].newValue, "Beta");
    assert.ok(o[0].key.includes('=IF(1=2,"x","")'));
    // ค่าที่แสดงเท่ากับค่าใหม่ ก็ยังต้องยืนยัน เพราะสูตรจะหาย
    const same = findOverwrites(TAB, COLS, rows, [cellUpd("'Pkg A'!J2", "Published")], formulas);
    assert.equal(same.length, 1);
    assert.equal(same[0].oldValue, '="Published"');
    // สูตรเปลี่ยน = key เปลี่ยน (คำยืนยันเก่าใช้ไม่ได้)
    p.setFormula(TAB, 3, 8, "=A2", "Guest");
    const o2 = findOverwrites(TAB, COLS, await rawRows(p), [cellUpd("'Pkg A'!I3", "Beta")], (await p.readTabs("id", [TAB], { render: "FORMULA" }))[TAB]);
    assert.notEqual(o2[0].key, o[0].key);
    assert.throws(() => assertOverwritesApproved(o2, [o[0].key]), (e) => e instanceof QuotaError && e.status === 409);
    // เซลล์ธรรมดาในตารางสูตร ทำงานเหมือนเดิม
    assert.deepEqual(findOverwrites(TAB, COLS, rows, [cellUpd("'Pkg A'!I2", "Acme"), cellUpd("'Pkg A'!K3", "note")], formulas), []);
    assert.equal(findOverwrites(TAB, COLS, rows, [cellUpd("'Pkg A'!I2", "Other")], formulas)[0].oldValue, "Acme");
  });
  await t("packageCellsHaveData: values or formulas in package columns of rows 2..n block the merge", async () => {
    const p = sample();
    const rows = await rawRows(p);
    assert.equal(packageCellsHaveData(COLS, 3, 4, rows), false);
    assert.equal(packageCellsHaveData(COLS, 3, 2, rows), false); // ช่วงว่าง (ก้อน 1 แถว)
    assert.equal(packageCellsHaveData(COLS, 30, 40, rows), false); // เลยตารางที่อ่านมา
    assert.equal(packageCellsHaveData(COLS, 2, 4, rows), true); // แถวหัวของแพ็กเกจเองมีข้อมูล
    // ข้อมูลในคอลัมน์ช่อง (G-K) ไม่นับ
    p.tab(TAB).grid[2][8] = "Beta";
    assert.equal(packageCellsHaveData(COLS, 3, 4, await rawRows(p)), false);
    // สูตรที่ผลว่างในคอลัมน์แพ็กเกจ: ค่าอย่างเดียวมองไม่เห็น ต้องดูตารางสูตร
    p.setFormula(TAB, 4, 2, '=IF(1=2,"x","")', "");
    const v = await rawRows(p);
    const f = (await p.readTabs("id", [TAB], { render: "FORMULA" }))[TAB];
    assert.equal(packageCellsHaveData(COLS, 3, 4, v), false);
    assert.equal(packageCellsHaveData(COLS, 3, 4, v, f), true);
    assert.equal(packageCellsHaveData(COLS, 3, 3, v, f), false);
    assert.ok(MERGE_SKIPPED_MSG.startsWith("ไม่ได้รวมเซลล์ของแพ็กเกจ"));
  });

  await t("setting Type on a header-less package keeps the same package (same key, matched in place)", () => {
    const rows: unknown[][] = [
      FAKE_HEADER,
      ["", "", "", "", "", "", "http://x/1", "", "Acme", "Published", ""],
      ["", "", "", "", "", "", "http://x/2", "", "Beta", "On Process", ""],
    ];
    const before = parseQuotaTab(TAB, rows);
    assert.ok(before);
    const pkg = before.packages[0];
    assert.equal(pkg.type, "");
    const ups = packageUpdates(TAB, before.columns, pkg.rowNumber, { type: "Guest Post" });
    assert.deepEqual(ups.map((u) => [u.range, u.values]), [[`'${TAB}'!A${pkg.rowNumber}`, [["Guest Post"]]]]);
    const after = parseQuotaTab(TAB, [rows[0], ["Guest Post", ...rows[1].slice(1)], rows[2]]);
    assert.ok(after);
    assert.equal(after.packages.length, 1);
    assert.equal(after.packages[0].type, "Guest Post");
    assert.equal(after.packages[0].key, pkg.key);
    assert.equal(after.packages[0].slots.length, 2);
    const m = matchPackages([{ key: pkg.key, fingerprint: packageFingerprint(pkg) }], [{ key: after.packages[0].key, fingerprint: packageFingerprint(after.packages[0]) }]);
    assert.deepEqual(m.pairs, [[0, 0]]);
  });

  // ── ชีทรูปแบบใหม่ A..M: ชื่อผู้จอง + URL ──
  const COLS13: QuotaColumns = { type: 0, website: 1, siteUrl: 2, price: 3, unit: 4, start: 5, expire: 6, linkUrl: 7, publishedDate: 8, booker: 9, client: 10, status: 11, remark: 12 };

  await t("slotUpdates / packageUpdates: booker and siteUrl are RAW cells", () => {
    const u = slotUpdates(TAB, COLS13, 5, { booker: "Somchai" });
    assert.deepEqual(u, [{ range: "'Pkg A'!J5", values: [["Somchai"]], mode: "RAW" }]);
    const pu = packageUpdates(TAB, COLS13, 2, { siteUrl: " a.example.com " });
    assert.deepEqual(pu, [{ range: "'Pkg A'!C2", values: [["a.example.com"]], mode: "RAW" }]);
    assert.throws(() => slotUpdates(TAB, COLS, 5, { booker: "x" }), (e) => e instanceof QuotaError && e.status === 400 && e.message === "ชีทนี้ไม่มีคอลัมน์ ชื่อผู้จอง");
    assert.throws(() => packageUpdates(TAB, COLS, 2, { siteUrl: "x" }), (e) => e instanceof QuotaError && e.status === 400);
  });
  await t("readers accept booker and siteUrl", () => {
    assert.equal(readSlotInput({ booker: "  Somchai " }).booker, "Somchai");
    assert.equal(readPackageInput({ siteUrl: " a.example.com " }).siteUrl, "a.example.com");
    assert.throws(() => readSlotInput({ booker: 1 }), QuotaError);
    assert.throws(() => readPackageInput({ siteUrl: 1 }), QuotaError);
  });
  await t("reservationClearUpdates: clears booker when the column exists, skips it when missing", () => {
    const withBooker = reservationClearUpdates(TAB, COLS13, 4);
    assert.deepEqual(withBooker.map((u) => u.range), ["'Pkg A'!J4", "'Pkg A'!K4", "'Pkg A'!L4", "'Pkg A'!M4", "'Pkg A'!I4"]);
    assert.ok(withBooker.every((u) => u.values[0][0] === ""));
    assert.equal(withBooker.find((u) => u.range === "'Pkg A'!I4")?.mode, "USER_ENTERED");
    assert.equal(withBooker.find((u) => u.range === "'Pkg A'!J4")?.mode, "RAW");
    const without = reservationClearUpdates(TAB, COLS, 4);
    assert.equal(without.length, 4);
    assert.deepEqual(without.map((u) => u.range), ["'Pkg A'!I4", "'Pkg A'!J4", "'Pkg A'!K4", "'Pkg A'!H4"]); // Clients, Status, REMARK, Published Date
  });
  await t("reservationClearUpdates: a field list limits the cells — REMARK, Published Date and Link URL are left alone", () => {
    const three = reservationClearUpdates(TAB, COLS13, 4, ["client", "status", "booker"]);
    assert.deepEqual(three.map((u) => u.range), ["'Pkg A'!K4", "'Pkg A'!L4", "'Pkg A'!J4"]);
    assert.ok(three.every((u) => u.values[0][0] === "" && u.mode === "RAW"));
    assert.deepEqual(reservationClearUpdates(TAB, COLS13, 4, ["status"]).map((u) => u.range), ["'Pkg A'!L4"]);
    assert.deepEqual(reservationClearUpdates(TAB, COLS13, 4, []), []);
    // sheet without the booker column: the field is skipped, nothing else is added
    assert.deepEqual(reservationClearUpdates(TAB, COLS, 4, ["client", "booker"]).map((u) => u.range), ["'Pkg A'!I4"]);
  });
  await t("bookerUpdate: null without the column, one RAW cell with the cleaned name otherwise", () => {
    assert.equal(bookerUpdate(TAB, COLS, 5, "Somchai"), null);
    assert.deepEqual(bookerUpdate(TAB, COLS13, 5, "  Somchai  "), { range: "'Pkg A'!J5", values: [["Somchai"]], mode: "RAW" });
    assert.equal(bookerUpdate(TAB, COLS13, 5, "x".repeat(500))?.values[0][0].toString().length, 200);
    assert.deepEqual(bookerUpdate(TAB, COLS13, 5, "")?.values, [[""]]);
    assert.ok(BOOKER_COLUMN_MISSING_MSG.includes("ชื่อผู้จอง"));
  });
  await t("packageFingerprint: siteUrl is the sixth part; missing key equals empty string", () => {
    const base = { type: "Guest", websiteText: "V", priceText: "1", startDate: "2026-11-01", expireDate: "2027-11-01" };
    assert.equal(packageFingerprint(base), packageFingerprint({ ...base, siteUrl: "" }));
    assert.equal(packageFingerprint({ ...base, siteUrl: "  " }), packageFingerprint(base));
    assert.notEqual(packageFingerprint({ ...base, siteUrl: "a.example.com" }), packageFingerprint(base));
    assert.equal(packageFingerprint({ ...base, siteUrl: " a.example.com " }), packageFingerprint({ ...base, siteUrl: "a.example.com" }));
    assert.equal(packageFingerprint(base).split("\u0001").length, 6);
  });
  await t("mergePackageRequests: siteUrl column is merged too", () => {
    assert.equal(mergePackageRequests(100, COLS13, 7, 4).length, 7);
  });

  await t("publishedStatusSpelling: keeps the sheet's own spelling", () => {
    assert.equal(publishedStatusSpelling([]), "Published");
    assert.equal(publishedStatusSpelling(["On Process", "Done"]), "Published");
    assert.equal(publishedStatusSpelling(["On Process", "PUBLISHED"]), "PUBLISHED");
    assert.equal(publishedStatusSpelling(["published ", "Published"]), "published");
    assert.equal(publishedStatusSpelling(["Pub lished"]), "Pub lished");
    assert.equal(publishedStatusSpelling(["Un-published"]), "Published"); // unpublished != published
  });

  await t("publishedStatusFromOptions: the dropdown's own Published spelling, or null", () => {
    assert.equal(publishedStatusFromOptions(["On Process", "Published"]), "Published");
    assert.equal(publishedStatusFromOptions([" PUBLISHED "]), "PUBLISHED");
    assert.equal(publishedStatusFromOptions(["Publish"]), "Publish");
    assert.equal(publishedStatusFromOptions(["On Process", "Done"]), null);
    assert.equal(publishedStatusFromOptions([]), null);
    assert.equal(publishedStatusFromOptions(["Un-published"]), null); // letters-only form is "unpublished"
  });

  const live = { liveUrl: "https://a.example.com/post", today: "2026-12-09", publishedStatus: "Published" };
  const emptyCur = { linkUrl: "", publishedText: "", status: "On Process" };
  const byRange = (u: CellUpdate[]) => Object.fromEntries(u.map((x) => [x.range, x]));

  await t("publishSlotUpdates: empty cells -> link, date (long, USER_ENTERED) and status are written", () => {
    const r = publishSlotUpdates(TAB, COLS13, 5, emptyCur, live);
    assert.deepEqual(r.skipped, []);
    const by = byRange(r.updates);
    assert.equal(r.updates.length, 3);
    assert.deepEqual(by["'Pkg A'!H5"], { range: "'Pkg A'!H5", values: [["https://a.example.com/post"]], mode: "RAW" });
    assert.deepEqual(by["'Pkg A'!I5"], { range: "'Pkg A'!I5", values: [["9 December 2026"]], mode: "USER_ENTERED" });
    assert.deepEqual(by["'Pkg A'!L5"], { range: "'Pkg A'!L5", values: [["Published"]], mode: "RAW" });
  });
  await t("publishSlotUpdates: same link is left alone, filled date is kept, status already Published is kept", () => {
    const r = publishSlotUpdates(TAB, COLS13, 5, { linkUrl: "https://a.example.com/post", publishedText: "3 November 2026", status: "published" }, live);
    assert.deepEqual(r, { updates: [], skipped: [] });
    const r2 = publishSlotUpdates(TAB, COLS13, 5, { linkUrl: "https://a.example.com/post", publishedText: "", status: "On Process" }, live);
    assert.deepEqual(r2.updates.map((u) => u.range), ["'Pkg A'!I5", "'Pkg A'!L5"]);
  });
  await t("publishSlotUpdates: a status a person typed is never replaced; blank and On Process are", () => {
    for (const status of ["Waiting", "Cancelled", "รอตรวจ", "Hold"]) {
      const r = publishSlotUpdates(TAB, COLS13, 5, { linkUrl: "", publishedText: "", status }, live);
      assert.ok(!r.updates.some((u) => u.range === "'Pkg A'!L5"), status);
      assert.deepEqual(r.skipped, [`Status เป็น "${status}" ระบบไม่เปลี่ยนให้`]);
      assert.ok(r.updates.some((u) => u.range === "'Pkg A'!H5"));
    }
    for (const status of ["", "  ", "On Process", "on process", "In Process"]) {
      const r = publishSlotUpdates(TAB, COLS13, 5, { linkUrl: "", publishedText: "", status }, live);
      assert.deepEqual(byRange(r.updates)["'Pkg A'!L5"]?.values, [["Published"]], JSON.stringify(status));
      assert.deepEqual(r.skipped, []);
    }
  });
  await t("publishSlotUpdates: another link in the cell -> nothing at all is written", () => {
    const r = publishSlotUpdates(TAB, COLS13, 5, { linkUrl: "https://other.example.com/x", publishedText: "", status: "On Process" }, live);
    assert.deepEqual(r, { updates: [], skipped: ["Link URL มีลิงก์อื่นอยู่แล้ว"] });
  });
  await t("publishSlotUpdates: missing columns", () => {
    const { linkUrl: _l, ...noLink } = COLS13; void _l;
    assert.deepEqual(publishSlotUpdates(TAB, noLink, 5, emptyCur, live), { updates: [], skipped: ["ชีทไม่มีคอลัมน์ Link URL"] });
    const { publishedDate: _p, status: _s, ...noDateStatus } = COLS13; void _p; void _s;
    const r = publishSlotUpdates(TAB, noDateStatus, 5, emptyCur, live);
    assert.deepEqual(r.updates.map((u) => u.range), ["'Pkg A'!H5"]);
    assert.deepEqual(r.skipped, []);
  });
  await t("publishSlotUpdates: a formula target cell is not written and is reported", () => {
    const formulas: unknown[][] = [[], [], [], [], []];
    formulas[4][8] = '=IF(1=2,"x","")'; // Published Date แถว 5
    formulas[4][7] = "=A2"; // Link URL แถว 5 (ผลว่าง)
    const r = publishSlotUpdates(TAB, COLS13, 5, emptyCur, live, formulas);
    assert.deepEqual(r.updates.map((u) => u.range), ["'Pkg A'!L5"]);
    assert.deepEqual(r.skipped, ["Link URL เป็นสูตร", "Published Date เป็นสูตร"]);
    const f2: unknown[][] = [[], [], [], [], []];
    f2[4][11] = '="On Process"';
    const r2 = publishSlotUpdates(TAB, COLS13, 5, emptyCur, live, f2);
    assert.deepEqual(r2.updates.map((u) => u.range), ["'Pkg A'!H5", "'Pkg A'!I5"]);
    assert.deepEqual(r2.skipped, ["Status เป็นสูตร"]);
    // สูตรในแถวอื่นไม่เกี่ยว
    const f3: unknown[][] = [[], [], [], [], [], ["", "", "", "", "", "", "", "=A1"]];
    assert.equal(publishSlotUpdates(TAB, COLS13, 5, emptyCur, live, f3).updates.length, 3);
  });

  await t("releaseOverwritesNeedingApproval: only Clients / ชื่อผู้จอง plain values and an On Process Status pass without approval", () => {
    const ov = (header: string, oldValue: string): QuotaOverwrite => ({ tabTitle: TAB, cell: "X1", header, oldValue, newValue: "", key: `${header}|${oldValue}` });
    const list = [
      ov(QUOTA_HEADERS.client, "Acme"), ov(QUOTA_HEADERS.status, "On Process"), ov(QUOTA_HEADERS.booker, "Somchai"),
      ov(QUOTA_HEADERS.remark, "note"), ov(QUOTA_HEADERS.publishedDate, "3 November 2026"), ov(QUOTA_HEADERS.linkUrl, "u"),
      ov(QUOTA_HEADERS.client, '=IF(1=2,"x","")'), ov(QUOTA_HEADERS.status, "  =A2"), ov("Z", "v"),
      // Status ที่ไม่ใช่ On Process (เช่น Published) ระบบแยกไม่ได้ว่าใครเขียน จึงต้องยืนยันก่อนล้าง
      ov(QUOTA_HEADERS.status, "Published"), ov(QUOTA_HEADERS.status, "Unpublished"), ov(QUOTA_HEADERS.status, " on process "),
    ];
    assert.deepEqual(releaseOverwritesNeedingApproval(list).map((o) => o.key), [
      "REMARK|note", "Published Date|3 November 2026", "Link URL|u", 'Clients|=IF(1=2,"x","")', "Status|  =A2", "Z|v",
      "Status|Published", "Status|Unpublished",
    ]);
    assert.deepEqual(releaseOverwritesNeedingApproval([]), []);
  });

  await t("readPackageInput: sites parsed, every row needs a URL and a whole Unit", () => {
    assert.equal(readPackageInput({}).sites, undefined);
    assert.deepEqual(readPackageInput({ sites: [] }).sites, []);
    assert.deepEqual(
      readPackageInput({ sites: [{ siteUrl: " a.example.com ", units: 2, priceText: " 11,000 THB " }, { siteUrl: "b.example.com", units: 1, priceText: "" }] }).sites,
      [{ siteUrl: "a.example.com", units: 2, priceText: "11,000 THB" }, { siteUrl: "b.example.com", units: 1 }],
    );
    const bad = (sites: unknown) => assert.throws(() => readPackageInput({ sites }), (e) => e instanceof QuotaError && e.status === 400);
    bad("x");
    bad([{ siteUrl: "", units: 1 }]);
    bad([{ siteUrl: "a.example.com" }]);
    bad([{ siteUrl: "a.example.com", units: 0 }]);
    bad([{ siteUrl: "a.example.com", units: 1.5 }]);
    bad([{ siteUrl: "a.example.com", units: "2" }]);
    bad([{ siteUrl: "a.example.com", units: 1, priceText: 5 }]);
    bad(Array.from({ length: MAX_GROUP_SITES + 1 }, () => ({ siteUrl: "a.example.com", units: 1 })));
    assert.equal(groupUnits([{ siteUrl: "a", units: 2 }, { siteUrl: "b", units: 5 }]), 7);
  });

  // กลุ่ม vendor ตามตัวอย่างของเจ้าของชีท: Type + Vendor ช่องเดียวคลุมทั้งกลุ่ม, Website / ราคา / Unit แยกรายเว็บ
  const SITES = [
    { siteUrl: "https://a.example.com/", units: 1, priceText: "5,500 THB" },
    { siteUrl: "https://b.example.com/", units: 2, priceText: "11,000 THB" },
    { siteUrl: "https://c.example.com/", units: 3 },
    { siteUrl: "https://d.example.com/", units: 1, priceText: "4,000 THB" },
  ];
  await t("vendorGroupUpdates: vendor once on the first row, Website / price / Unit on each site's first row", () => {
    const u = vendorGroupUpdates(TAB, COLS13, 10, { type: "News", websiteText: " PI Rich ", startDate: "2026-01-01", expireDate: "", sites: SITES });
    const by = Object.fromEntries(u.map((x) => [x.range, x.values[0][0]]));
    assert.equal(by["'Pkg A'!A10"], "News");
    assert.equal(by["'Pkg A'!B10"], "PI Rich");
    assert.equal(by["'Pkg A'!F10"], "1 Jan 2026");
    assert.ok(!("'Pkg A'!G10" in by), "empty EXP. is not written");
    // เว็บ: แถว 10 (1), 11-12 (2), 13-15 (3), 16 (1)
    assert.deepEqual([10, 11, 13, 16].map((r) => by[`'Pkg A'!C${r}`]), SITES.map((s) => s.siteUrl));
    assert.deepEqual([10, 11, 13, 16].map((r) => by[`'Pkg A'!E${r}`]), [1, 2, 3, 1]);
    assert.deepEqual([10, 11, 13, 16].map((r) => by[`'Pkg A'!D${r}`]), ["5,500 THB", "11,000 THB", undefined, "4,000 THB"]);
    // ชื่อ vendor และ Type เขียนเซลล์เดียว ไม่มีแถวอื่น
    assert.deepEqual(u.filter((x) => /!B\d+$/.test(x.range)).map((x) => x.range), ["'Pkg A'!B10"]);
    assert.deepEqual(u.filter((x) => /!A\d+$/.test(x.range)).map((x) => x.range), ["'Pkg A'!A10"]);
    // ไม่มีเซลล์ไหนอยู่นอกแถว 10-16 และไม่มีช่องของคนจอง
    for (const x of u) {
      const m = /!([A-Z]+)(\d+)$/.exec(x.range);
      assert.ok(m && Number(m[2]) >= 10 && Number(m[2]) <= 16 && "ABCDEFG".includes(m[1]), x.range);
    }
    assert.throws(() => vendorGroupUpdates(TAB, COLS13, 10, { websiteText: "  ", sites: SITES }), (e) => e instanceof QuotaError && e.status === 400);
    assert.throws(() => vendorGroupUpdates(TAB, COLS13, 10, { websiteText: "V", sites: [{ siteUrl: " ", units: 1 }, { siteUrl: "b", units: 1 }] }), (e) => e instanceof QuotaError && e.status === 400);
  });

  await t("vendorGroupMergeRequests: group columns over the whole group, site columns per site", () => {
    type M = { mergeCells: { range: { startRowIndex: number; endRowIndex: number; startColumnIndex: number; endColumnIndex: number }; mergeType: string } };
    const r = vendorGroupMergeRequests(100, COLS13, 10, SITES) as M[];
    const of = (col: number) => r.filter((x) => x.mergeCells.range.startColumnIndex === col).map((x) => [x.mergeCells.range.startRowIndex + 1, x.mergeCells.range.endRowIndex]);
    for (const c of [COLS13.type, COLS13.website, COLS13.start, COLS13.expire]) assert.deepEqual(of(c as number), [[10, 16]]);
    for (const c of [COLS13.siteUrl, COLS13.price, COLS13.unit]) assert.deepEqual(of(c as number), [[11, 12], [13, 15]]);
    assert.ok(r.every((x) => x.mergeCells.mergeType === "MERGE_ALL" && x.mergeCells.range.endColumnIndex === x.mergeCells.range.startColumnIndex + 1));
    // ไม่มีช่วงไหนทับกันบางส่วนในคอลัมน์เดียวกัน (Google ปฏิเสธทั้งชุด)
    for (const a of r) for (const b of r) {
      if (a === b || a.mergeCells.range.startColumnIndex !== b.mergeCells.range.startColumnIndex) continue;
      assert.ok(a.mergeCells.range.endRowIndex <= b.mergeCells.range.startRowIndex || b.mergeCells.range.endRowIndex <= a.mergeCells.range.startRowIndex);
    }
    // ทุกเว็บ 1 Unit: รวมเฉพาะช่องของกลุ่ม
    const flat = vendorGroupMergeRequests(100, COLS13, 2, [{ units: 1 }, { units: 1 }, { units: 1 }]) as M[];
    assert.equal(flat.length, 4);
    assert.ok(flat.every((x) => x.mergeCells.range.startRowIndex === 1 && x.mergeCells.range.endRowIndex === 4));
    assert.deepEqual(vendorGroupMergeRequests(100, COLS13, 2, [{ units: 1 }]), []);
  });

  await t("vendor group written by the helpers parses back as one vendor with a Unit per website", async () => {
    const p = new FakeSheetsPort();
    p.addTab(TAB, [["Type", "Vendor", "Website", "Price", "Unit", "Start Date", "Expire", "Link URL", "Published Date", "ชื่อผู้จอง", "Clients", "Status", "REMARK"]], 30);
    const u = vendorGroupUpdates(TAB, COLS13, 2, { type: "News", websiteText: "PI Rich", sites: SITES });
    await p.writeCells("id", u);
    const parsed = await parse(p);
    assert.deepEqual(parsed.columns, COLS13);
    assert.deepEqual(parsed.packages.map((k) => [k.rowNumber, k.websiteText, k.vendorName, k.siteUrl, k.units, k.rowCount, k.type]), [
      [2, "PI Rich", "PI Rich", SITES[0].siteUrl, 1, 1, "News"],
      [3, "", "PI Rich", SITES[1].siteUrl, 2, 2, "News"],
      [5, "", "PI Rich", SITES[2].siteUrl, 3, 3, "News"],
      [8, "", "PI Rich", SITES[3].siteUrl, 1, 1, "News"],
    ]);
    assert.ok(parsed.packages.every((k) => k.groupHeadRow === undefined), "Unit is per website, not a group total");
    assert.deepEqual(parsed.packages.map((k) => k.inheritedFields), [undefined, ["type", "start", "expire"], ["type", "start", "expire"], ["type", "start", "expire"]]);
    assert.deepEqual(vendorBlock(parsed.packages[2], parsed.packages), { firstRow: 2, lastRow: 8 });
    assert.deepEqual(vendorBlockSharedFields(parsed.packages[2], parsed.packages), ["website", "type", "start", "expire"]);
    assert.deepEqual(vendorBlockSharedFields(parsed.packages[0], parsed.packages), ["website", "type", "start", "expire"]);
    assert.equal(verifyVendorGroup(parsed.packages, 2, "pi rich", SITES), undefined);
    // อ่านกลับไม่ตรง = คำเตือนพร้อมช่วงแถวให้ไปตรวจ
    assert.match(verifyVendorGroup(parsed.packages, 2, "Other", SITES) ?? "", /แถว 2 ถึง 8/);
    assert.match(verifyVendorGroup(parsed.packages, 2, "PI Rich", [...SITES.slice(0, 3), { siteUrl: "https://x.example.com/", units: 1 }]) ?? "", /แถว 8/);
    assert.match(verifyVendorGroup(parsed.packages, 2, "PI Rich", [{ ...SITES[0], units: 2 }, ...SITES.slice(1)]) ?? "", /แถว 2 /);
    assert.match(verifyVendorGroup(null, 2, "PI Rich", SITES) ?? "", /แถว 2 /);
    // เว็บตามมีชื่อ vendor ซ้ำในเซลล์ของตัวเอง = ไม่ใช่กลุ่มเดียว
    const dup = parsed.packages.map((k, i) => (i === 1 ? { ...k, websiteText: "PI Rich" } : k));
    assert.match(verifyVendorGroup(dup, 2, "PI Rich", SITES) ?? "", /แถว 3 /);
  });

  await t("guardPackageEdit: cells shared with the vendor group cannot be edited from a follower", () => {
    const head = { groupHeadRow: undefined, inheritedFields: undefined, units: 1, websiteText: "PI Rich", siteUrl: "a.example.com", type: "News", startDate: null, expireDate: null };
    const follower = { ...head, websiteText: "", siteUrl: "b.example.com", units: 2, inheritedFields: ["type", "start", "expire"] as ("type" | "start" | "expire")[] };
    const is400 = (e: unknown) => e instanceof QuotaError && e.status === 400;
    // หัวกลุ่ม: แก้ได้ตามปกติ แต่ล้างชื่อ vendor ไม่ได้เมื่อแพ็กเกจถัดไปสืบชื่อ
    assert.deepEqual(guardPackageEdit(head, follower, { websiteText: "PI RICH", units: 3 }), { websiteText: "PI RICH", units: 3 });
    assert.throws(() => guardPackageEdit(head, follower, { websiteText: " " }), is400);
    assert.deepEqual(guardPackageEdit(head, { websiteText: "Other", siteUrl: "x" }, { websiteText: "" }), { websiteText: "" });
    assert.deepEqual(guardPackageEdit(head, null, { websiteText: "" }), { websiteText: "" });
    // เว็บตาม: Unit / ราคา / URL ของตัวเองแก้ได้
    assert.deepEqual(guardPackageEdit(follower, null, { units: 4, priceText: "9,000 THB", siteUrl: "c.example.com" }), { units: 4, priceText: "9,000 THB", siteUrl: "c.example.com" });
    // ชื่อ vendor / Website ว่าง / Type ที่สืบมา: ปฏิเสธก่อนแตะชีท
    assert.throws(() => guardPackageEdit(follower, null, { websiteText: "New" }), is400);
    assert.throws(() => guardPackageEdit(follower, null, { siteUrl: "" }), is400);
    assert.throws(() => guardPackageEdit(follower, null, { type: "PR" }), is400);
    // ค่าเดิมส่งมาซ้ำ = ตัดออก ไม่เขียนลงเซลล์ใต้เซลล์รวม
    assert.deepEqual(guardPackageEdit(follower, null, { websiteText: "", type: "News", units: 2 }), { units: 2 });
    // กลุ่มที่ช่อง Unit เป็นยอดรวมของกลุ่ม (ชีทที่คนพิมพ์เอง): แก้ Unit ผ่านระบบไม่ได้
    assert.throws(() => guardPackageEdit({ ...follower, groupHeadRow: 10 }, null, { units: 5 }), is400);
    assert.deepEqual(guardPackageEdit({ ...follower, groupHeadRow: 10 }, null, { units: 2, priceText: "1" }), { priceText: "1" });
  });

  await t("mergePackageRequests: skip leaves the vendor column out", () => {
    const r = mergePackageRequests(100, COLS13, 7, 4, ["website"]) as { mergeCells: { range: { startColumnIndex: number } } }[];
    assert.equal(r.length, 6);
    assert.ok(!r.some((x) => x.mergeCells.range.startColumnIndex === COLS13.website));
  });

  await t("vendorMergeRequests: unmerge then merge one column over the whole vendor block", () => {
    const r = vendorMergeRequests(100, 1, 2, 9) as Record<string, { range: Record<string, number>; mergeType?: string }>[];
    assert.equal(r.length, 2);
    assert.deepEqual(r[0].unmergeCells.range, { sheetId: 100, startRowIndex: 1, endRowIndex: 9, startColumnIndex: 1, endColumnIndex: 2 });
    assert.deepEqual(r[1].mergeCells.range, r[0].unmergeCells.range);
    assert.equal(r[1].mergeCells.mergeType, "MERGE_ALL");
    assert.deepEqual(vendorMergeRequests(100, 1, 5, 5), []);
  });

  await t("vendorBlock: one vendor cell merged over several URL packages", () => {
    // Type | Vendor | Website ... : PI Rich คลุม 2 URL (3 + 2 แถว), ถัดไป vendor อื่น
    const p = new FakeSheetsPort();
    const h = ["Type", "Vendor", "Website", "Price", "Unit", "Start Date", "Expire", "Link URL", "Published Date", "ชื่อผู้จอง", "Clients", "Status", "REMARK"];
    p.addTab(TAB, [
      h,
      ["News", "PI Rich", "https://a.example.com", "฿1000", 3],
      [], [],
      ["", "", "https://b.example.com", "฿500", 2],
      [],
      ["News", "Other", "https://c.example.com", "฿700", 1],
    ]);
    const parsed = parseQuotaTab(TAB, p.tab(TAB).grid as unknown[][])!;
    assert.equal(parsed.columns.website, 1);
    assert.equal(parsed.columns.siteUrl, 2);
    const [a, b, c] = parsed.packages;
    assert.equal(b.websiteText, "");
    assert.equal(b.siteUrl, "https://b.example.com");
    assert.deepEqual(vendorBlock(a, parsed.packages), { firstRow: 2, lastRow: 6 });
    assert.deepEqual(vendorBlock(b, parsed.packages), { firstRow: 2, lastRow: 6 });
    assert.equal(vendorBlock(c, parsed.packages), null);
  });

  await t("startRowBelowMerges: a new package starts below merged cells that reach its rows", () => {
    const m = (r0: number, r1: number, c0: number, c1: number) => ({ startRowIndex: r0, endRowIndex: r1, startColumnIndex: c0, endColumnIndex: c1 });
    assert.equal(startRowBelowMerges(3, 2, COLS, undefined), 3);
    assert.equal(startRowBelowMerges(3, 2, COLS, []), 3);
    // merge over sheet rows 2-4 in a quota column: the first free row is 5
    assert.equal(startRowBelowMerges(3, 2, COLS, [m(1, 4, 0, 1)]), 5);
    // a merge that ends above the start row, or sits in a column the quota table does not use, is ignored
    assert.equal(startRowBelowMerges(5, 2, COLS, [m(1, 4, 0, 1)]), 5);
    assert.equal(startRowBelowMerges(3, 2, COLS, [m(1, 4, 20, 22)]), 3);
    // only the last row of the new block touches the merge: still moved below it
    assert.equal(startRowBelowMerges(3, 3, COLS, [m(4, 6, 3, 4)]), 7);
    // chained: the first move lands on another merge
    assert.equal(startRowBelowMerges(3, 3, COLS, [m(1, 4, 0, 1), m(5, 7, 1, 2)]), 8);
    // a wide merge that crosses a quota column counts
    assert.equal(startRowBelowMerges(3, 1, COLS, [m(2, 3, 9, 15)]), 4);
  });

  await t("packageCellsHaveData: column restriction looks only at the listed fields", () => {
    const rows = [[], ["News", "V", "", 1], ["", "", "", "", "2026-01-01"]];
    assert.equal(packageCellsHaveData(COLS, 3, 3, rows), true);
    assert.equal(packageCellsHaveData(COLS, 3, 3, rows, undefined, ["website", "type"]), false);
    assert.equal(packageCellsHaveData(COLS, 3, 3, rows, undefined, ["start"]), true);
    assert.equal(packageCellsHaveData(COLS, 3, 3, rows, [[], [], ["", "=A1"]], ["website"]), true);
  });

  console.log(`\n${n} passed`);
}

main().catch((e) => { console.error(e); process.exit(1); });
