import { test } from "node:test";
import assert from "node:assert/strict";
import { documentMaySetValue, slipSetsValue, type SlipValueInput } from "./leadValueRules";

const lead = (over: Partial<SlipValueInput>): SlipValueInput => ({
  status: "QUOTED",
  value: 0,
  slipAmount: null,
  defaultValue: 990,
  valueFromDocument: false,
  ...over,
});

test("a slip replaces an automatic value of an open lead", () => {
  assert.equal(slipSetsValue(lead({ value: 0 }), 5000), true);
  assert.equal(slipSetsValue(lead({ value: 990 }), 5000), true);
  assert.equal(slipSetsValue(lead({ value: 900, slipAmount: 900 }), 5000), true);
  assert.equal(slipSetsValue(lead({ value: 20000, valueFromDocument: true }), 5000), true);
});

test("a slip never replaces a value a person typed", () => {
  for (const status of ["NEW", "BOOKED", "WON", "PAID"]) {
    assert.equal(slipSetsValue(lead({ status, value: 20000 }), 5000), false, status);
    assert.equal(slipSetsValue(lead({ status, value: 20000, slipAmount: 900 }), 50000), false, status);
  }
});

test("a WON lead takes only a placeholder's replacement or a larger slip", () => {
  const won = (over: Partial<SlipValueInput>) => lead({ status: "WON", ...over });
  assert.equal(slipSetsValue(won({ value: 990 }), 5000), true);
  assert.equal(slipSetsValue(won({ value: 900, slipAmount: 900 }), 50000), true);
  assert.equal(slipSetsValue(won({ value: 50000, slipAmount: 50000 }), 500), false);
  assert.equal(slipSetsValue(won({ value: 50000, valueFromDocument: true }), 5000), false);
});

test("a PAID lead keeps its value unless it has none", () => {
  const paid = (over: Partial<SlipValueInput>) => lead({ status: "PAID", ...over });
  assert.equal(slipSetsValue(paid({ value: 0 }), 5000), true);
  assert.equal(slipSetsValue(paid({ value: 990 }), 5000), false);
  assert.equal(slipSetsValue(paid({ value: 900, slipAmount: 900 }), 50000), false);
});

test("a sales document leaves a closed lead alone, unless it is the purchase record", () => {
  assert.equal(documentMaySetValue("QUOTED", false), true);
  assert.equal(documentMaySetValue("WON", false), false);
  assert.equal(documentMaySetValue("WON", true), true);
  assert.equal(documentMaySetValue("PAID", true), false);
});
