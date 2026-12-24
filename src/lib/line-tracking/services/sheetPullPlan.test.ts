import assert from "node:assert/strict";
import { test } from "node:test";
import { decideSheetRow, readSheetStatusRows } from "./sheetPullPlan";

test("a sheet without the lead_id or status header is refused", () => {
  assert.throws(() => readSheetStatusRows([["id", "status"], ["a", "WON"]]), /lead_id/);
  assert.throws(() => readSheetStatusRows([["lead_id", "state"], ["a", "WON"]]), /status/);
});

test("rows are read by header position; unusable ones are counted", () => {
  const r = readSheetStatusRows([
    ["status", "lead_id"],
    [" won ", "a"],
    ["SOLD", "b"],
    ["WON", ""],
    ["", "c"],
    ["", ""],
  ]);
  assert.deepEqual(r.rows, [{ leadId: "a", status: "WON" }]);
  assert.equal(r.invalid, 3);
});

test("a row never moves a lead backwards", () => {
  assert.equal(decideSheetRow("NEW", "QUALIFIED"), "update");
  assert.equal(decideSheetRow("QUOTED", "NEW"), "backward");
  assert.equal(decideSheetRow("PAID", "LOST"), "backward");
  assert.equal(decideSheetRow("WON", "WON"), "same");
});
