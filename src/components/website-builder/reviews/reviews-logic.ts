/** Pure helpers of the client-review screens (no React, no I/O). */
import type {
  ApprovalDecision, CommentDto, PreviewDto, PreviewState, ReviewOverviewRow,
} from "@/lib/website-builder/reviews-types";

export const DECISION_LABEL: Record<ApprovalDecision, string> = {
  APPROVED: "อนุมัติ",
  CHANGES_REQUESTED: "ขอแก้ไข",
  UNLOCKED: "ปลดล็อก",
};

export const PREVIEW_STATE_LABEL: Record<PreviewState, string> = {
  ACTIVE: "ใช้งานอยู่",
  REVOKED: "ยกเลิกแล้ว",
  EXPIRED: "หมดอายุ",
};

export function decisionLabel(d: ApprovalDecision): string {
  return DECISION_LABEL[d] ?? d;
}

export function previewStateLabel(s: PreviewState): string {
  return PREVIEW_STATE_LABEL[s] ?? s;
}

// ---------- comment threads ----------

export interface CommentThread {
  root: CommentDto;
  /** Oldest first. */
  replies: CommentDto[];
}

function byCreatedAsc(a: CommentDto, b: CommentDto): number {
  if (a.createdAt < b.createdAt) return -1;
  if (a.createdAt > b.createdAt) return 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Groups a flat list into threads. A reply goes under its top-level ancestor (a reply to a reply is flattened into the
 * same thread), replies are oldest first. A comment whose parent is not in the list (orphan) is a top-level comment.
 * Top-level comments are returned newest thread first.
 */
export function buildThreads(comments: CommentDto[]): CommentThread[] {
  const byId: Record<string, CommentDto> = {};
  comments.forEach((c) => { byId[c.id] = c; });

  /** Top-level ancestor id of a comment; cycles and missing parents end the walk. */
  function rootIdOf(c: CommentDto): string {
    let cur = c;
    const seen: Record<string, true> = {};
    seen[cur.id] = true;
    while (cur.parentId && byId[cur.parentId] && !seen[cur.parentId]) {
      cur = byId[cur.parentId];
      seen[cur.id] = true;
    }
    return cur.id;
  }

  const threads: Record<string, CommentThread> = {};
  const order: string[] = [];
  comments.forEach((c) => {
    if (rootIdOf(c) === c.id) {
      threads[c.id] = { root: c, replies: [] };
      order.push(c.id);
    }
  });
  comments.forEach((c) => {
    const rid = rootIdOf(c);
    if (rid === c.id) return;
    if (threads[rid]) {
      threads[rid].replies.push(c);
    } else {
      // Only a parent cycle gets here: show the comment top-level rather than lose it.
      threads[c.id] = { root: c, replies: [] };
      order.push(c.id);
    }
  });
  const list = order.map((id) => threads[id]);
  list.forEach((t) => t.replies.sort(byCreatedAsc));
  list.sort((a, b) => byCreatedAsc(b.root, a.root));
  return list;
}

// ---------- overview filters ----------

export type OverviewFilter = "all" | "open_comments" | "awaiting" | "approved";

export const OVERVIEW_FILTER_LABEL: Record<OverviewFilter, string> = {
  all: "ทั้งหมด",
  open_comments: "มีความคิดเห็นค้าง",
  awaiting: "รออนุมัติ",
  approved: "อนุมัติแล้ว",
};

export const OVERVIEW_FILTERS: OverviewFilter[] = ["all", "open_comments", "awaiting", "approved"];

/** Waiting for the client: an active link and (no decision yet, or the last decision asked for changes). */
export function isAwaitingApproval(r: ReviewOverviewRow): boolean {
  if (!r.activePreview) return false;
  return !r.lastDecision || r.lastDecision.decision === "CHANGES_REQUESTED";
}

export function matchesOverviewFilter(r: ReviewOverviewRow, f: OverviewFilter): boolean {
  switch (f) {
    case "open_comments": return r.openComments > 0;
    case "awaiting": return isAwaitingApproval(r);
    case "approved": return r.lastDecision?.decision === "APPROVED";
    default: return true;
  }
}

export function matchesOverviewSearch(r: ReviewOverviewRow, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return r.projectName.toLowerCase().includes(needle) || r.customerName.toLowerCase().includes(needle);
}

export function filterOverview(rows: ReviewOverviewRow[], q: string, f: OverviewFilter): ReviewOverviewRow[] {
  return rows.filter((r) => matchesOverviewFilter(r, f) && matchesOverviewSearch(r, q));
}

// ---------- previews ----------

/** Newest ACTIVE link (by createdAt). When `now` is given, a link past its expiry is not counted. */
export function pickActivePreview(previews: PreviewDto[], now?: Date): PreviewDto | null {
  let best: PreviewDto | null = null;
  previews.forEach((p) => {
    if (p.state !== "ACTIVE") return;
    if (now && new Date(p.expiresAt).getTime() <= now.getTime()) return;
    if (!best || p.createdAt > best.createdAt) best = p;
  });
  return best;
}
