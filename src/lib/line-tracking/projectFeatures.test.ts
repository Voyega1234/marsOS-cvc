import assert from "node:assert/strict";
import { test } from "node:test";
import { featuresFromConfig, normalizeProjectFeatures } from "./projectFeatures";
import { isAutoPaidProject, projectLeadStatuses } from "./services/autoPaidProjects";
import { isConvertCakeProject } from "./services/convertCakeSheetPlan";
import { isStatusImportProject } from "./services/statusImportProjects";

test("the stored list is read, unknown and repeated entries dropped", () => {
  assert.deepEqual(featuresFromConfig('{"features":["STATUS_IMPORT","X","AUTO_PAID","AUTO_PAID",3]}'), ["AUTO_PAID", "STATUS_IMPORT"]);
  assert.deepEqual(normalizeProjectFeatures([]), []);
});

test("anything unexpected reads as no features", () => {
  for (const bad of [null, undefined, "", "{", "null", "[]", '"AUTO_PAID"', '{"features":"AUTO_PAID"}', "{}"]) {
    assert.deepEqual(featuresFromConfig(bad), [], String(bad));
  }
});

test("given features decide over the name, also when empty", () => {
  assert.equal(isAutoPaidProject({ name: "KOWA CCTV", features: [] }), false);
  assert.equal(isStatusImportProject({ name: "Mfactors", features: [] }), false);
  assert.equal(isConvertCakeProject({ name: "Convert Cake", features: [] }), false);
  assert.equal(isAutoPaidProject({ name: "Renamed", features: ["AUTO_PAID"] }), true);
  assert.equal(isStatusImportProject({ name: "Renamed", features: ["STATUS_IMPORT"] }), true);
  assert.equal(isConvertCakeProject({ name: "Renamed", features: ["CONVERT_CAKE_SHEET"] }), true);
  assert.equal(projectLeadStatuses({ name: "Renamed", features: ["AUTO_PAID"] }).includes("BOOKED"), true);
});

test("without features the name decides", () => {
  assert.equal(isAutoPaidProject({ name: "KOWA CCTV" }), true);
  assert.equal(isStatusImportProject({ name: "Mfactors", features: null }), true);
  assert.equal(isConvertCakeProject({ name: "Convert Cake" }), true);
});
