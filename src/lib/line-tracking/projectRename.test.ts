import assert from "node:assert/strict";
import { test } from "node:test";
import { PROJECT_NAME_MAX, planProjectRename, projectNameFeatures, featuresToKeepOnRename } from "./projectRename";

test("a typo fix is a plain rename, trimmed", () => {
  const plan = planProjectRename("Projct Q3", "  Project Q3  ");
  assert.deepEqual(plan, { kind: "rename", name: "Project Q3" });
});

test("an empty or missing name is refused", () => {
  assert.deepEqual(planProjectRename("Project Q3", "   "), { kind: "error", code: "empty" });
  assert.deepEqual(planProjectRename("Project Q3", null), { kind: "error", code: "empty" });
  assert.deepEqual(planProjectRename("Project Q3", undefined), { kind: "error", code: "empty" });
});

test("the length limit counts characters, Thai included", () => {
  assert.equal(planProjectRename("x", "ก".repeat(PROJECT_NAME_MAX)).kind, "rename");
  assert.deepEqual(planProjectRename("x", "ก".repeat(PROJECT_NAME_MAX + 1)), { kind: "error", code: "too_long" });
});

test("the same name (after trimming) changes nothing", () => {
  assert.deepEqual(planProjectRename("Project Q3", "Project Q3"), { kind: "unchanged" });
  assert.deepEqual(planProjectRename("Project Q3", " Project Q3 "), { kind: "unchanged" });
});

test("a change of letter case only is still a rename", () => {
  assert.deepEqual(planProjectRename("project q3", "Project Q3"), { kind: "rename", name: "Project Q3" });
});

test("name-keyed features are read from the name", () => {
  assert.deepEqual(projectNameFeatures("KOWA  CCTV"), ["AUTO_PAID"]);
  assert.deepEqual(projectNameFeatures("Mfactors"), ["STATUS_IMPORT"]);
  assert.deepEqual(projectNameFeatures("Convert Cake"), ["CONVERT_CAKE_SHEET"]);
  assert.deepEqual(projectNameFeatures("Project Q3"), []);
});

test("fixing a typo into a special name does not turn the feature on", () => {
  assert.deepEqual(featuresToKeepOnRename("KOWA CTV", "KOWA CCTV", null), []);
});

test("renaming away from a special name keeps the feature", () => {
  for (const [from, feature] of [["Kowa CCTV", "AUTO_PAID"], ["MFactors", "STATUS_IMPORT"], ["ConvertCake", "CONVERT_CAKE_SHEET"]] as const) {
    assert.deepEqual(featuresToKeepOnRename(from, `${from} (old)`, null), [feature]);
  }
});

test("a rename between two special names keeps the old feature only", () => {
  assert.deepEqual(featuresToKeepOnRename("Mfactors", "Convert Cake", null), ["STATUS_IMPORT"]);
});

test("a saved list wins over both names, also when empty", () => {
  assert.deepEqual(featuresToKeepOnRename("Kowa CCTV", "Project Q3", []), []);
  assert.deepEqual(featuresToKeepOnRename("Project Q3", "Mfactors", ["AUTO_PAID"]), ["AUTO_PAID"]);
});

test("nothing is saved when neither name is special and nothing is saved yet", () => {
  assert.equal(featuresToKeepOnRename("Projct Q3", "Project Q3", null), null);
});
