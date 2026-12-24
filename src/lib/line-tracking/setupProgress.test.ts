import { test } from "node:test";
import assert from "node:assert/strict";
import { CONNECTION_TYPES } from "./enums";
import { setupProgress } from "./setupProgress";

const rows = (changed: Record<string, string>) =>
  CONNECTION_TYPES.map((type) => ({ type: type as string, status: changed[type] ?? "NOT_CONNECTED" }));

test("setupProgress: a new project owes LINE and one platform", () => {
  assert.deepEqual(setupProgress(rows({})), { done: 0, total: 2, percent: 0 });
  assert.deepEqual(setupProgress([]), { done: 0, total: 2, percent: 0 });
});

test("setupProgress: LINE and one platform is 100%", () => {
  assert.deepEqual(setupProgress(rows({ LINE: "CONNECTED", GA4: "CONNECTED" })), { done: 2, total: 2, percent: 100 });
  assert.equal(setupProgress(rows({ LINE: "CONNECTED" })).percent, 50);
});

test("setupProgress: a started connector is needed until it connects", () => {
  const got = setupProgress(rows({ LINE: "CONNECTED", META_ADS: "CONNECTED", GOOGLE_SHEET: "ERROR" }));
  assert.deepEqual(got, { done: 2, total: 3, percent: 67 });
});

test("setupProgress: the sheet alone is not an ad or analytics platform", () => {
  const got = setupProgress(rows({ LINE: "CONNECTED", GOOGLE_SHEET: "CONNECTED" }));
  assert.deepEqual(got, { done: 2, total: 3, percent: 67 });
});

test("setupProgress: rows that are not connectors are ignored", () => {
  const extra = ["PROJECT_LOGO", "CHAT_INSIGHTS", "OVERVIEW_SETTINGS"].map((type) => ({ type, status: "CONNECTED" }));
  assert.deepEqual(setupProgress([...rows({}), ...extra]), { done: 0, total: 2, percent: 0 });
});
