import { test } from "node:test";
import assert from "node:assert/strict";
import { conversionPercent, stagesReached } from "./funnelStages";

const flags = (s: ReturnType<typeof stagesReached>) => [s.contacted, s.qualified, s.quoted, s.booked, s.purchased];

test("stagesReached: a status counts for every stage before it", () => {
  assert.deepEqual(flags(stagesReached("NEW")), [false, false, false, false, false]);
  assert.deepEqual(flags(stagesReached("QUALIFIED")), [true, true, false, false, false]);
  assert.deepEqual(flags(stagesReached("PAID")), [true, true, true, true, true]);
});

test("stagesReached: a LOST lead keeps the stages it had reached", () => {
  assert.deepEqual(flags(stagesReached("LOST", ["CONTACTED", "QUALIFIED", "LOST"])), [true, true, false, false, false]);
  assert.deepEqual(flags(stagesReached("LOST")), [false, false, false, false, false]);
});

test("stagesReached: a LOST lead is never a purchase", () => {
  assert.equal(stagesReached("LOST", ["WON", "LOST"]).purchased, false);
  assert.equal(stagesReached("LOST", ["WON", "LOST"]).quoted, true);
});

test("stagesReached: moving a lead back is a correction, history is ignored", () => {
  assert.deepEqual(flags(stagesReached("CONTACTED", ["WON", "CONTACTED"])), [true, false, false, false, false]);
});

test("conversionPercent: no figure without visitors or above 100%", () => {
  assert.equal(conversionPercent(1, 4), 25);
  assert.equal(conversionPercent(4, 4), 100);
  assert.equal(conversionPercent(3, 0), null);
  assert.equal(conversionPercent(5, 4), null);
});
