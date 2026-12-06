import assert from "node:assert/strict";
import { test } from "node:test";
import { WORKFLOW_STEPS, computeProjectSteps, earlyStageFor, projectStepHrefs, stageFor } from "./steps";
import type { ProjectProgress } from "./types";

const EMPTY: ProjectProgress = {
  hasProfile: false, variantCount: 0, critiqueCount: 0, hasSelectedVariant: false, hasDesignMd: false,
  pageCount: 0, pageVersionCount: 0, previewCount: 0, approved: false, deployedCount: 0, handoverCompleted: false,
};

test("the first step that is not done is the current one", () => {
  const steps = computeProjectSteps({ ...EMPTY, hasProfile: true, variantCount: 2 });
  assert.deepEqual(steps.map((s) => s.state).slice(0, 4), ["done", "done", "current", "todo"]);
  assert.equal(steps.filter((s) => s.state === "current").length, 1);
});

test("a finished project has no current step", () => {
  const steps = computeProjectSteps({
    hasProfile: true, variantCount: 1, critiqueCount: 1, hasSelectedVariant: true, hasDesignMd: true,
    pageCount: 3, pageVersionCount: 3, previewCount: 1, approved: true, deployedCount: 1, handoverCompleted: true,
  });
  assert.ok(steps.every((s) => s.state === "done"));
});

test("every step gets a link, and the links point inside the module", () => {
  const hrefs = projectStepHrefs({ projectId: "p1", customerId: "c1", firstPageId: "pg1" });
  for (const s of WORKFLOW_STEPS) {
    const href = hrefs[s.key];
    assert.ok(href, s.key);
    assert.ok(String(href).startsWith("/website-builder/"), s.key);
  }
  assert.equal(hrefs.editing, "/website-builder/projects/p1/pages/pg1");
  assert.equal(hrefs.approval, "/website-builder/projects/p1/review");
  assert.equal(hrefs.push, "/website-builder/projects/p1/push");
  assert.equal(hrefs.handover, "/website-builder/projects/p1/handover");
  assert.equal(hrefs.profile, "/website-builder/projects/p1/profile");
  assert.equal(hrefs.generate, "/website-builder/projects/p1/build");
  assert.equal(hrefs.variants, "/website-builder/projects/p1/design");
});

test("without a page the editing step opens the page list, and ids are encoded", () => {
  const hrefs = projectStepHrefs({ projectId: "a/b", customerId: "c d", firstPageId: null });
  assert.equal(hrefs.editing, "/website-builder/projects/a%2Fb/pages");
  assert.equal(hrefs.profile, "/website-builder/projects/a%2Fb/profile");
  const steps = computeProjectSteps(EMPTY, hrefs);
  assert.equal(steps[0].href, "/website-builder/projects/a%2Fb/profile");
});

test("stageFor only moves a project between the three statuses after approval", () => {
  assert.equal(stageFor("APPROVED", { finalLive: true, handedOver: false }), "DEPLOYED");
  assert.equal(stageFor("DEPLOYED", { finalLive: true, handedOver: true }), "HANDED_OVER");
  assert.equal(stageFor("DEPLOYED", { finalLive: false, handedOver: false }), "APPROVED");
  assert.equal(stageFor("APPROVED", { finalLive: false, handedOver: false }), "APPROVED");
  for (const s of ["DRAFT", "DESIGNING", "IN_REVIEW", "ARCHIVED", "", "whatever"]) {
    assert.equal(stageFor(s, { finalLive: true, handedOver: true }), null, s);
  }
});

test("earlyStageFor only moves a project between the three statuses before approval", () => {
  for (const s of ["DRAFT", "DESIGNING", "IN_REVIEW"]) {
    assert.equal(earlyStageFor(s, { hasPages: false, openPreview: false }), "DRAFT", s);
    assert.equal(earlyStageFor(s, { hasPages: false, openPreview: true }), "DRAFT", s);
    assert.equal(earlyStageFor(s, { hasPages: true, openPreview: false }), "DESIGNING", s);
    assert.equal(earlyStageFor(s, { hasPages: true, openPreview: true }), "IN_REVIEW", s);
  }
  for (const s of ["APPROVED", "DEPLOYED", "HANDED_OVER", "ARCHIVED", "", "whatever"]) {
    assert.equal(earlyStageFor(s, { hasPages: true, openPreview: true }), null, s);
  }
});
