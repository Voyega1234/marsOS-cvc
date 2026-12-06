import assert from "node:assert/strict";
import { test } from "node:test";
import { FLOW_STAGES, firstOpenStage, flowStages, nextStage, prevStage, safeReturnTo, stageForPath, stageHref } from "./flow-logic";
import type { ProjectProgress } from "./types";

const EMPTY: ProjectProgress = {
  hasProfile: false, variantCount: 0, critiqueCount: 0, hasSelectedVariant: false, hasDesignMd: false,
  pageCount: 0, pageVersionCount: 0, previewCount: 0, approved: false, deployedCount: 0, handoverCompleted: false,
};

test("there are seven stages in order and hrefs sit under the project", () => {
  assert.deepEqual(FLOW_STAGES.map((s) => s.number), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(stageHref("p1", "profile"), "/website-builder/projects/p1/profile");
  assert.equal(stageHref("p1", "pages"), "/website-builder/projects/p1/pages");
  assert.equal(stageHref("a/b", "push"), "/website-builder/projects/a%2Fb/push");
});

test("flowStages derives done from progress", () => {
  assert.ok(flowStages(EMPTY).every((s) => !s.done));
  const s = flowStages({ ...EMPTY, hasProfile: true, hasDesignMd: true, pageCount: 2, approved: true });
  assert.deepEqual(s.map((x) => x.done), [true, true, true, false, true, false, false]);
  assert.equal(flowStages({ ...EMPTY, hasSelectedVariant: true })[1].done, true);
  assert.equal(flowStages({ ...EMPTY, pageVersionCount: 1 })[3].done, true);
});

test("stageForPath maps paths and flags the editor", () => {
  assert.equal(stageForPath("/website-builder/projects/p1", "p1"), null);
  assert.equal(stageForPath("/website-builder/projects/p1/", "p1"), null);
  assert.deepEqual(stageForPath("/website-builder/projects/p1/design", "p1"), { key: "design", isEditor: false });
  assert.deepEqual(stageForPath("/website-builder/projects/p1/pages", "p1"), { key: "pages", isEditor: false });
  assert.deepEqual(stageForPath("/website-builder/projects/p1/pages/x", "p1"), { key: "pages", isEditor: true });
  assert.deepEqual(stageForPath("/website-builder/projects/p1/pages/x/handoff", "p1"), { key: "pages", isEditor: true });
  assert.equal(stageForPath("/website-builder/projects/p2/design", "p1"), null);
  assert.equal(stageForPath("/website-builder/projects/p10/design", "p1"), null);
  assert.equal(stageForPath("/website-builder/projects/p1/unknown", "p1"), null);
});

test("next, prev and firstOpenStage", () => {
  assert.equal(nextStage("profile"), "design");
  assert.equal(nextStage("handover"), null);
  assert.equal(prevStage("profile"), null);
  assert.equal(prevStage("review"), "pages");
  assert.equal(firstOpenStage(flowStages(EMPTY)), "profile");
  assert.equal(firstOpenStage(flowStages({ ...EMPTY, hasProfile: true })), "design");
  const all = flowStages({ ...EMPTY, hasProfile: true, hasDesignMd: true, pageCount: 1, pageVersionCount: 1, approved: true, deployedCount: 1, handoverCompleted: true });
  assert.equal(firstOpenStage(all), "handover");
});

test("safeReturnTo accepts only short in-module paths", () => {
  assert.equal(safeReturnTo("/website-builder/projects/p1/design"), "/website-builder/projects/p1/design");
  assert.equal(safeReturnTo("/website-builder/projects/p1/design?a=b:c"), "/website-builder/projects/p1/design?a=b:c");
  for (const bad of [undefined, null, 5, "", "/", "/other", "https://evil.com", "//evil.com", "/website-builder//x", "/website-builder/a\\b", "/website-builder/a:b", "/website-builder/" + "a".repeat(300)]) {
    assert.equal(safeReturnTo(bad), null, String(bad));
  }
  assert.equal(safeReturnTo("/website-builder/" + "a".repeat(283)), "/website-builder/" + "a".repeat(283));
});
