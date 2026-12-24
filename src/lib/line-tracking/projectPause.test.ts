import { test } from "node:test";
import assert from "node:assert/strict";
import { isTrackingPaused } from "./projectPause";

test("only PAUSED stops tracking", () => {
  assert.equal(isTrackingPaused({ status: "PAUSED" }), true);
  for (const status of ["DRAFT", "SETUP", "LIVE"]) assert.equal(isTrackingPaused({ status }), false);
});
