// Pure checks of the KOWA slip rule; no database is used.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AUTO_PAID_MAX_AMOUNT, KOWA_BOOKING_AMOUNT, kowaSlipTargetStatus } from "./salesDocumentService";

test("the booking amount books, other amounts up to the limit close the deal", () => {
  assert.equal(kowaSlipTargetStatus("CONTACTED", KOWA_BOOKING_AMOUNT, false), "BOOKED");
  assert.equal(kowaSlipTargetStatus("CONTACTED", 15_000, false), "PAID");
  assert.equal(kowaSlipTargetStatus("CONTACTED", AUTO_PAID_MAX_AMOUNT, false), "PAID");
});

test("an amount above the limit changes no status", () => {
  assert.equal(AUTO_PAID_MAX_AMOUNT, 200_000);
  assert.equal(kowaSlipTargetStatus("CONTACTED", AUTO_PAID_MAX_AMOUNT + 0.01, false), null);
  assert.equal(kowaSlipTargetStatus("BOOKED", 5_000_000, false), null);
});

test("a suspicious, empty or backwards slip changes no status", () => {
  assert.equal(kowaSlipTargetStatus("CONTACTED", 15_000, true), null);
  assert.equal(kowaSlipTargetStatus("CONTACTED", 0, false), null);
  assert.equal(kowaSlipTargetStatus("PAID", KOWA_BOOKING_AMOUNT, false), null);
});
