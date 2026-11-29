/** Run: npx tsx src/components/website-builder/reviews/reviews-logic.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import type { ApprovalDecision, CommentDto, PreviewDto, ReviewOverviewRow } from "@/lib/website-builder/reviews-types";
import {
  buildThreads, decisionLabel, filterOverview, isAwaitingApproval, matchesOverviewFilter, pickActivePreview, previewStateLabel,
} from "./reviews-logic";

function comment(id: string, createdAt: string, parentId: string | null = null): CommentDto {
  return {
    id, projectId: "p", previewId: null, pageId: null, pageVersionId: null, componentId: null, parentId,
    authorType: "CLIENT", authorName: "A", authorUserId: null, body: id, status: "OPEN",
    anchor: { pageId: null, versionId: null, componentId: null, nodeType: null, textPreview: null },
    resolvedAt: null, resolvedById: null, createdAt,
  };
}

function preview(id: string, state: PreviewDto["state"], createdAt: string, expiresAt = "2099-01-01T00:00:00.000Z"): PreviewDto {
  return {
    id, projectId: "p", label: null, state, allowComments: true, expiresAt, revokedAt: null, viewCount: 0, lastViewedAt: null,
    pageCount: 1, snapshotHash: "h-" + id, createdById: "u", createdAt,
  };
}

function row(over: Partial<ReviewOverviewRow>): ReviewOverviewRow {
  return {
    projectId: "p", projectName: "Alpha Site", customerName: "Beta Co", status: "IN_REVIEW", locked: false,
    activePreview: null, openComments: 0, lastDecision: null, lastActivityAt: "2026-01-01T00:00:00.000Z", ...over,
  };
}
const ACTIVE = { id: "v", label: null, expiresAt: "2099-01-01T00:00:00.000Z", viewCount: 0, lastViewedAt: null };
const dec = (decision: ApprovalDecision) => ({ decision, approverName: "X", createdAt: "2026-01-02T00:00:00.000Z" });

test("buildThreads: replies under parent, oldest first", () => {
  const t = buildThreads([
    comment("r2", "2026-01-03T00:00:00Z", "a"),
    comment("a", "2026-01-01T00:00:00Z"),
    comment("r1", "2026-01-02T00:00:00Z", "a"),
  ]);
  assert.equal(t.length, 1);
  assert.equal(t[0].root.id, "a");
  assert.deepEqual(t[0].replies.map((c) => c.id), ["r1", "r2"]);
});

test("buildThreads: reply to a reply joins the top-level thread", () => {
  const t = buildThreads([
    comment("a", "2026-01-01T00:00:00Z"),
    comment("r1", "2026-01-02T00:00:00Z", "a"),
    comment("r2", "2026-01-03T00:00:00Z", "r1"),
  ]);
  assert.equal(t.length, 1);
  assert.deepEqual(t[0].replies.map((c) => c.id), ["r1", "r2"]);
});

test("buildThreads: orphan is top-level, newest thread first", () => {
  const t = buildThreads([
    comment("a", "2026-01-01T00:00:00Z"),
    comment("orphan", "2026-01-05T00:00:00Z", "missing"),
  ]);
  assert.deepEqual(t.map((x) => x.root.id), ["orphan", "a"]);
  assert.equal(t[0].replies.length, 0);
});

test("buildThreads: parent cycle does not hang and yields no lost comment", () => {
  const t = buildThreads([comment("x", "2026-01-01T00:00:00Z", "y"), comment("y", "2026-01-02T00:00:00Z", "x")]);
  const all = t.reduce((n, th) => n + 1 + th.replies.length, 0);
  assert.equal(all, 2);
});

test("buildThreads: empty", () => {
  assert.deepEqual(buildThreads([]), []);
});

test("overview filters", () => {
  const none = row({});
  const open = row({ openComments: 3 });
  const waiting = row({ activePreview: ACTIVE });
  const changes = row({ activePreview: ACTIVE, lastDecision: dec("CHANGES_REQUESTED") });
  const approved = row({ locked: true, lastDecision: dec("APPROVED") });
  const approvedWithLink = row({ activePreview: ACTIVE, lastDecision: dec("APPROVED") });
  assert.equal(matchesOverviewFilter(none, "all"), true);
  assert.equal(matchesOverviewFilter(none, "open_comments"), false);
  assert.equal(matchesOverviewFilter(open, "open_comments"), true);
  assert.equal(isAwaitingApproval(none), false);
  assert.equal(isAwaitingApproval(waiting), true);
  assert.equal(isAwaitingApproval(changes), true);
  assert.equal(isAwaitingApproval(approvedWithLink), false);
  assert.equal(matchesOverviewFilter(approved, "awaiting"), false);
  assert.equal(matchesOverviewFilter(approved, "approved"), true);
  assert.equal(matchesOverviewFilter(changes, "approved"), false);
});

test("filterOverview: search by project and customer, combined with the filter", () => {
  const rows = [row({ projectId: "1", projectName: "Alpha Site", customerName: "Beta Co", openComments: 1 }), row({ projectId: "2", projectName: "Gamma", customerName: "Delta" })];
  assert.deepEqual(filterOverview(rows, "alpha", "all").map((r) => r.projectId), ["1"]);
  assert.deepEqual(filterOverview(rows, " DELTA ", "all").map((r) => r.projectId), ["2"]);
  assert.deepEqual(filterOverview(rows, "", "open_comments").map((r) => r.projectId), ["1"]);
  assert.deepEqual(filterOverview(rows, "delta", "open_comments"), []);
});

test("pickActivePreview: newest ACTIVE", () => {
  const list = [
    preview("old", "ACTIVE", "2026-01-01T00:00:00Z"),
    preview("new", "ACTIVE", "2026-02-01T00:00:00Z"),
    preview("rev", "REVOKED", "2026-03-01T00:00:00Z"),
  ];
  assert.equal(pickActivePreview(list)?.id, "new");
  assert.equal(pickActivePreview([preview("e", "EXPIRED", "2026-01-01T00:00:00Z")]), null);
  assert.equal(pickActivePreview([]), null);
});

test("pickActivePreview: link past its expiry is skipped when now is given", () => {
  const list = [preview("late", "ACTIVE", "2026-02-01T00:00:00Z", "2026-02-05T00:00:00Z"), preview("ok", "ACTIVE", "2026-01-01T00:00:00Z")];
  assert.equal(pickActivePreview(list, new Date("2026-03-01T00:00:00Z"))?.id, "ok");
});

test("Thai labels", () => {
  assert.equal(decisionLabel("APPROVED"), "อนุมัติ");
  assert.equal(decisionLabel("CHANGES_REQUESTED"), "ขอแก้ไข");
  assert.equal(decisionLabel("UNLOCKED"), "ปลดล็อก");
  assert.equal(previewStateLabel("ACTIVE"), "ใช้งานอยู่");
  assert.equal(previewStateLabel("REVOKED"), "ยกเลิกแล้ว");
  assert.equal(previewStateLabel("EXPIRED"), "หมดอายุ");
});
