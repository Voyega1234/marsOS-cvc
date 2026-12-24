import { test } from "node:test";
import assert from "node:assert/strict";
import {
  baseSaleId,
  firstSaleId,
  nextSaleId,
  purchaseEventValue,
  saleNumber,
  saleSuffix,
  valueStatusFor,
  type SaleEvent,
} from "./saleId";
import { parseGoogleActionId, withoutAccountIds } from "./platforms";
import { repeatSaleHint } from "./leadValueRules";

const LEAD = "cmabcdefgh12345678";

test("the first sale keeps the order id it always had, later ones get a number", () => {
  const first = firstSaleId(LEAD);
  assert.equal(first, "ord_12345678");
  const second = nextSaleId(first, LEAD);
  assert.equal(second, "ord_12345678_s2");
  assert.equal(nextSaleId(second, LEAD), "ord_12345678_s3");
  assert.equal(nextSaleId(null, LEAD), second);
  assert.equal(baseSaleId(second), first);
  assert.deepEqual([first, second, null, "ord_x_s0"].map(saleNumber), [1, 2, 1, 1]);
  assert.equal(saleSuffix({ purchaseId: first }), "");
  assert.equal(saleSuffix({ purchaseId: second }), ".s2");
});

test("the value goes to PAID unless staff chose WON or the project never uses PAID", () => {
  assert.equal(valueStatusFor(null, true), "PAID");
  assert.equal(valueStatusFor(null, false), "WON");
  assert.equal(valueStatusFor("WON", true), "WON");
  assert.equal(valueStatusFor("LOST", true), "PAID");
});

test("one sale sends its money once per platform", () => {
  const event = (eventName: string, status: string, eventValue: number, platform = "meta"): SaleEvent => ({
    platform, eventName, status, eventValue,
  });
  const won = (valueStatus: "WON" | "PAID", saleEvents: SaleEvent[] = [], otherEventName: string | null = "Purchase") =>
    purchaseEventValue({ status: "WON", valueStatus, value: 500, platform: "meta", otherEventName, saleEvents });
  const paid = (saleEvents: SaleEvent[] = []) =>
    purchaseEventValue({ status: "PAID", valueStatus: "PAID", value: 500, platform: "meta", otherEventName: "Schedule", saleEvents });

  assert.equal(won("PAID"), 0);
  assert.equal(won("WON"), 500);
  assert.equal(won("PAID", [], null), 500, "PAID sends nothing there, so WON brings the money");
  assert.equal(won("WON", [event("Purchase", "SENT", 500)]), 0, "stepped back from PAID");
  assert.equal(paid(), 500);
  assert.equal(paid([event("Schedule", "SENT", 500)]), 0, "WON already delivered it");
  assert.equal(paid([event("Schedule", "SENT", 0)]), 500);
  assert.equal(paid([event("Schedule", "PENDING", 500)]), 500, "the waiting WON event gives it up");
  assert.equal(paid([event("Schedule", "SENT", 500, "tiktok")]), 500, "another platform");
});

test("a Google conversion action id is digits only, and stays with its own project", () => {
  assert.equal(parseGoogleActionId(" 123456 "), "123456");
  for (const bad of ["", null, "abc", "12-3", "1".repeat(21)]) assert.equal(parseGoogleActionId(bad), null);
  const copied = JSON.parse(
    withoutAccountIds(JSON.stringify({ google_ads: { enabled: true, eventName: "purchase", conversionActionId: "99" } }))
  );
  assert.deepEqual(copied, { google_ads: { enabled: true, eventName: "purchase" } });
});

test("a slip with another amount on a closed lead points at the repeat sale button", () => {
  assert.match(repeatSaleHint("PAID", 500, 700), /บันทึกการขายซ้ำ/);
  for (const [status, value, amount] of [["PAID", 500, 500], ["QUOTED", 0, 700], ["WON", 500, null]] as const) {
    assert.equal(repeatSaleHint(status, value, amount), "");
  }
});
