import test from "node:test";
import assert from "node:assert/strict";
import { nextRunAt } from "./schedule";

const weekly = (weekday: number, hour = 9) => ({ frequency: "weekly", weekday, hour });
const iso = (d: Date) => d.toISOString();

test("weekly Monday 09:00 Bangkok is Monday 02:00 UTC", () => {
  // 2026-01-05 is a Monday. Sunday 2026-01-04 12:00 UTC -> next is Monday 2026-01-05 02:00 UTC.
  assert.equal(iso(nextRunAt(weekly(1), new Date("2026-01-04T12:00:00Z"))), "2026-01-05T02:00:00.000Z");
});

test("strictly after: exactly at the slot gives the next week", () => {
  assert.equal(iso(nextRunAt(weekly(1), new Date("2026-01-05T02:00:00Z"))), "2026-01-12T02:00:00.000Z");
  assert.equal(iso(nextRunAt(weekly(1), new Date("2026-01-05T01:59:59Z"))), "2026-01-05T02:00:00.000Z");
});

test("the UTC+7 offset moves the weekday: Sunday 18:00 UTC is already Monday in Bangkok", () => {
  // Sunday 2026-01-04 18:00 UTC = Monday 01:00 Bangkok, before 09:00: the slot is that same Monday.
  assert.equal(iso(nextRunAt(weekly(1), new Date("2026-01-04T18:00:00Z"))), "2026-01-05T02:00:00.000Z");
  // Sunday 2026-01-04 20:00 UTC = Monday 03:00 Bangkok, still before 09:00.
  assert.equal(iso(nextRunAt(weekly(1), new Date("2026-01-04T20:00:00Z"))), "2026-01-05T02:00:00.000Z");
  // Monday 2026-01-05 03:00 UTC = Monday 10:00 Bangkok, after the slot: next Monday.
  assert.equal(iso(nextRunAt(weekly(1), new Date("2026-01-05T03:00:00Z"))), "2026-01-12T02:00:00.000Z");
});

test("a late hour in Bangkok falls on the previous UTC day", () => {
  // Monday 02:00 Bangkok = Sunday 19:00 UTC.
  assert.equal(iso(nextRunAt(weekly(1, 2), new Date("2026-01-01T00:00:00Z"))), "2026-01-04T19:00:00.000Z");
  // hour 0 on a Sunday = Saturday 17:00 UTC.
  assert.equal(iso(nextRunAt(weekly(0, 0), new Date("2026-01-01T00:00:00Z"))), "2026-01-03T17:00:00.000Z");
});

test("weekly crosses the week boundary and the year", () => {
  // Saturday 2026-12-26 12:00 UTC, weekday Sunday 09:00 Bangkok -> Sunday 2026-12-27 02:00 UTC.
  assert.equal(iso(nextRunAt(weekly(0), new Date("2026-12-26T12:00:00Z"))), "2026-12-27T02:00:00.000Z");
  // Wednesday 2026-12-30 -> Monday 2027-01-04.
  assert.equal(iso(nextRunAt(weekly(1), new Date("2026-12-30T12:00:00Z"))), "2027-01-04T02:00:00.000Z");
});

test("daily gives today's slot when it is still ahead, otherwise tomorrow's", () => {
  const daily = { frequency: "daily", weekday: 1, hour: 9 };
  assert.equal(iso(nextRunAt(daily, new Date("2026-01-05T01:00:00Z"))), "2026-01-05T02:00:00.000Z");
  assert.equal(iso(nextRunAt(daily, new Date("2026-01-05T02:00:00Z"))), "2026-01-06T02:00:00.000Z");
  assert.equal(iso(nextRunAt(daily, new Date("2026-01-05T23:00:00Z"))), "2026-01-06T02:00:00.000Z");
});
