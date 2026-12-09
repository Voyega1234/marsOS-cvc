/** Run: npx tsx --test src/lib/local-seo/schedule.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { WEEKLY_HOUR_BKK } from "./config";
import { bkkDayKey, bkkDayStart, bkkMonthKey, bkkMonthStart, nextWeeklyRun, periodKeyOf } from "./schedule";

const H = 3600_000;
const DAY = 24 * H;
const BKK = 7 * H;
/** Bangkok wall-clock fields of an instant. */
const bkk = (d: Date) => new Date(d.getTime() + BKK);

test("nextWeeklyRun: strictly after, right weekday and hour, within 7 days", () => {
  const start = Date.UTC(2026, 11, 1, 0, 0, 0);
  for (let step = 0; step < 24 * 14; step++) {
    const after = new Date(start + step * H + 12 * 60_000);
    for (let day = 0; day < 7; day++) {
      const r = nextWeeklyRun(after, day);
      assert.ok(r.getTime() > after.getTime());
      assert.ok(r.getTime() - after.getTime() <= 7 * DAY);
      const l = bkk(r);
      assert.equal(l.getUTCDay(), day);
      assert.equal(l.getUTCHours(), WEEKLY_HOUR_BKK);
      assert.equal(l.getUTCMinutes(), 0);
      assert.equal(l.getUTCSeconds(), 0);
    }
  }
});

test("nextWeeklyRun: an input exactly at the slot gives the next week", () => {
  // 2026-12-14 is a Monday; 06:00 Bangkok = 2026-12-13T23:00Z
  const slot = new Date("2026-12-13T23:00:00.000Z");
  assert.equal(bkk(slot).getUTCDay(), 1);
  const next = nextWeeklyRun(slot, 1);
  assert.equal(next.getTime(), slot.getTime() + 7 * DAY);
  // one millisecond before the slot returns the slot itself
  assert.equal(nextWeeklyRun(new Date(slot.getTime() - 1), 1).getTime(), slot.getTime());
});

test("nextWeeklyRun: same day later than the hour moves to next week, earlier stays today", () => {
  const monAfter = new Date("2026-12-14T00:00:00.000Z"); // Mon 07:00 Bangkok
  assert.equal(nextWeeklyRun(monAfter, 1).toISOString(), "2026-12-20T23:00:00.000Z");
  const monBefore = new Date("2026-12-13T22:00:00.000Z"); // Mon 05:00 Bangkok
  assert.equal(nextWeeklyRun(monBefore, 1).toISOString(), "2026-12-13T23:00:00.000Z");
});

test("nextWeeklyRun: the Bangkok day, not the UTC day, decides the weekday", () => {
  // Sun 2026-12-13 20:00Z = Mon 03:00 Bangkok -> Monday slot is 3 hours ahead
  const after = new Date("2026-12-13T20:00:00.000Z");
  assert.equal(nextWeeklyRun(after, 1).toISOString(), "2026-12-13T23:00:00.000Z");
  // Sunday (0) from there is 6 days later
  assert.equal(nextWeeklyRun(after, 0).toISOString(), "2026-12-19T23:00:00.000Z");
});

test("nextWeeklyRun: weekday is normalised modulo 7; custom hour is honoured", () => {
  const after = new Date("2026-12-09T00:00:00.000Z");
  assert.equal(nextWeeklyRun(after, 8).getTime(), nextWeeklyRun(after, 1).getTime());
  assert.equal(nextWeeklyRun(after, -1).getTime(), nextWeeklyRun(after, 6).getTime());
  assert.equal(bkk(nextWeeklyRun(after, 3, 9)).getUTCHours(), 9);
});

test("periodKeyOf: wk:YYYY-MM-DD in Bangkok time, stable inside a Bangkok day", () => {
  const slot = nextWeeklyRun(new Date("2026-12-09T00:00:00.000Z"), 1);
  assert.equal(periodKeyOf(slot), "wk:2026-12-14");
  // whole Bangkok day 2026-12-14: 2026-12-13T17:00Z .. 2026-12-14T16:59:59.999Z
  const from = Date.UTC(2026, 11, 13, 17, 0, 0);
  for (let off = 0; off < DAY; off += 30 * 60_000) {
    assert.equal(periodKeyOf(new Date(from + off)), "wk:2026-12-14");
  }
  assert.equal(periodKeyOf(new Date(from - 1)), "wk:2026-12-13");
  assert.equal(periodKeyOf(new Date(from + DAY)), "wk:2026-12-15");
  assert.match(periodKeyOf(new Date()), /^wk:\d{4}-\d{2}-\d{2}$/);
});

test("bkkDayKey around the UTC / Bangkok midnight boundary", () => {
  assert.equal(bkkDayKey(new Date("2026-12-09T16:59:59.999Z")), "2026-12-09");
  assert.equal(bkkDayKey(new Date("2026-12-09T17:00:00.000Z")), "2026-12-10");
  assert.equal(bkkDayKey(new Date("2026-12-09T00:00:00.000Z")), "2026-12-09");
});

test("bkkMonthKey around the month boundary", () => {
  assert.equal(bkkMonthKey(new Date("2026-12-31T16:59:59.999Z")), "2026-12");
  assert.equal(bkkMonthKey(new Date("2026-12-31T17:00:00.000Z")), "2027-01");
  assert.equal(bkkMonthKey(new Date("2026-02-01T00:00:00.000Z")), "2026-02");
});

test("bkkDayStart", () => {
  assert.equal(bkkDayStart(new Date("2026-12-09T16:59:59.999Z")).toISOString(), "2026-12-08T17:00:00.000Z");
  assert.equal(bkkDayStart(new Date("2026-12-09T17:00:00.000Z")).toISOString(), "2026-12-09T17:00:00.000Z");
  assert.equal(bkkDayStart(new Date("2026-12-09T05:00:00.000Z"), -1).toISOString(), "2026-12-07T17:00:00.000Z");
  assert.equal(bkkDayStart(new Date("2026-12-09T05:00:00.000Z"), 1).toISOString(), "2026-12-09T17:00:00.000Z");
  // crossing a month end
  assert.equal(bkkDayStart(new Date("2026-12-31T05:00:00.000Z"), 1).toISOString(), "2026-12-31T17:00:00.000Z");
});

test("bkkMonthStart", () => {
  assert.equal(bkkMonthStart(new Date("2026-12-15T05:00:00.000Z")).toISOString(), "2026-11-30T17:00:00.000Z");
  // 2026-12-31T17:00Z is already January in Bangkok
  assert.equal(bkkMonthStart(new Date("2026-12-31T17:00:00.000Z")).toISOString(), "2026-12-31T17:00:00.000Z");
  assert.equal(bkkMonthStart(new Date("2026-12-31T16:59:59.999Z")).toISOString(), "2026-11-30T17:00:00.000Z");
  // offsets cross the year
  assert.equal(bkkMonthStart(new Date("2026-12-15T05:00:00.000Z"), 1).toISOString(), "2026-12-31T17:00:00.000Z");
  assert.equal(bkkMonthStart(new Date("2026-12-15T05:00:00.000Z"), -12).toISOString(), "2025-11-30T17:00:00.000Z");
  assert.equal(bkkMonthKey(bkkMonthStart(new Date("2026-01-15T05:00:00.000Z"), -1)), "2025-12");
});
