import assert from "node:assert/strict";
import { test } from "node:test";
import { LEAD_STATUS } from "./enums";
import { isSheetMoveAllowed, STATUS_RANK } from "./statusRank";

test("ranks follow the sales path", () => {
  assert.deepEqual(STATUS_RANK, { LOST: -1, NEW: 0, CONTACTED: 1, QUALIFIED: 2, QUOTED: 3, BOOKED: 4, WON: 5, PAID: 6 });
});

test("a sheet only moves a lead forward", () => {
  assert.equal(isSheetMoveAllowed("NEW", "QUOTED"), true);
  assert.equal(isSheetMoveAllowed("QUOTED", "CONTACTED"), false);
  assert.equal(isSheetMoveAllowed("WON", "PAID"), true);
  assert.equal(isSheetMoveAllowed("QUOTED", "QUOTED"), false);
});

test("WON and PAID are never lowered", () => {
  for (const to of LEAD_STATUS) {
    assert.equal(isSheetMoveAllowed("PAID", to), false, `PAID -> ${to}`);
    if (to !== "PAID") assert.equal(isSheetMoveAllowed("WON", to), false, `WON -> ${to}`);
  }
});

test("LOST only before booking; a lost lead may come back", () => {
  assert.equal(isSheetMoveAllowed("QUOTED", "LOST"), true);
  assert.equal(isSheetMoveAllowed("BOOKED", "LOST"), false);
  for (const to of LEAD_STATUS) assert.equal(isSheetMoveAllowed("LOST", to), to !== "LOST");
});
