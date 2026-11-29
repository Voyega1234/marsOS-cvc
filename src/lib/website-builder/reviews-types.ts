/**
 * Client review (preview links, comments, approval): the contract between the server functions, the API routes and
 * the screens. Client-safe: no imports from server code.
 */

export const CLIENT_REVIEW_LIMITS = {
  /** Preview link lifetime in days. */
  expiresInDaysMin: 1,
  expiresInDaysMax: 90,
  expiresInDaysDefault: 14,
  labelMax: 120,
  /** Comment text, in characters, after normalisation. */
  commentBodyMax: 2000,
  /** Author / approver display name. */
  nameMax: 80,
  emailMax: 200,
  noteMax: 2000,
  userAgentMax: 300,
  reasonMax: 1000,
  /** At most this many comments per preview inside the window below. */
  commentsPerWindow: 20,
  commentWindowMinutes: 10,
  commentsPerPreview: 300,
  openCommentsPerProject: 1000,
  textPreviewMax: 80,
  overviewMax: 200,
  /** Staff routes cap the JSON body at this many bytes. */
  bodyMaxBytes: 64 * 1024,
} as const;

export const COMMENT_STATUSES = ["OPEN", "RESOLVED"] as const;
export type CommentStatus = (typeof COMMENT_STATUSES)[number];
export type CommentStatusFilter = CommentStatus | "ALL";

export const APPROVAL_DECISIONS = ["APPROVED", "CHANGES_REQUESTED"] as const;
export type ApprovalDecisionInput = (typeof APPROVAL_DECISIONS)[number];
/** UNLOCKED is written by unlockProject only. */
export type ApprovalDecision = ApprovalDecisionInput | "UNLOCKED";

export type PreviewState = "ACTIVE" | "REVOKED" | "EXPIRED";

// ---------- snapshot (stored verbatim in WbPreview.snapshot and WbApproval.snapshot) ----------

export interface SnapshotPage {
  pageId: string;
  versionId: string;
  versionNo: number;
  title: string;
  slug: string;
  isHome: boolean;
  sortOrder: number;
  /** "sha256:<64 hex>" of the page document in that version. */
  treeHash: string;
  seoTitle: string;
}

export interface ReviewSnapshot {
  format: 1;
  project: { id: string; name: string; language: string };
  pages: SnapshotPage[];
  designSystem: { tokens: unknown; overrides: unknown; revision: number };
  /** deriveNavigation(...) output at the time the link was made. */
  navigation: unknown[];
  /** Every asset id the pages (and their og:image) use. The public asset route serves only these. */
  assetIds: string[];
  /** sha256 hex of the canonical JSON of this object without this field. */
  snapshotHash: string;
}

// ---------- DTOs ----------

export interface PreviewDto {
  id: string;
  projectId: string;
  label: string | null;
  state: PreviewState;
  allowComments: boolean;
  expiresAt: string;
  revokedAt: string | null;
  viewCount: number;
  lastViewedAt: string | null;
  pageCount: number;
  snapshotHash: string;
  createdById: string;
  createdAt: string;
}

export interface CreatePreviewInput {
  label?: string | null;
  /** 1-90, default 14. */
  expiresInDays?: number;
  /** Default true. */
  allowComments?: boolean;
  /** Default true: revoke the project's other active previews. */
  replaceEarlier?: boolean;
}

export interface CreatePreviewOutput {
  preview: PreviewDto;
  /** The only place the token ever appears. */
  token: string;
  /** "/share/wb/<token>" */
  path: string;
}

export interface CommentAnchor {
  pageId: string | null;
  versionId: string | null;
  componentId: string | null;
  nodeType: string | null;
  textPreview: string | null;
}

export interface CommentDto {
  id: string;
  projectId: string;
  previewId: string | null;
  pageId: string | null;
  pageVersionId: string | null;
  componentId: string | null;
  parentId: string | null;
  authorType: "STAFF" | "CLIENT";
  authorName: string;
  /** For a CLIENT comment typed in by staff: the staff user who typed it. */
  authorUserId: string | null;
  body: string;
  status: CommentStatus;
  anchor: CommentAnchor;
  resolvedAt: string | null;
  resolvedById: string | null;
  createdAt: string;
}

export interface StaffCommentInput {
  body: string;
  pageId?: string | null;
  componentId?: string | null;
  parentId?: string | null;
  previewId?: string | null;
  /** 1-80 characters: records a client's words typed in by staff. */
  onBehalfOf?: string | null;
}

export interface ClientCommentInput {
  body: string;
  authorName: string;
  pageId: string;
  componentId?: string | null;
  parentId?: string | null;
}

export interface ApprovalDto {
  id: string;
  projectId: string;
  previewId: string | null;
  decision: ApprovalDecision;
  approverName: string;
  approverEmail: string | null;
  note: string | null;
  snapshotHash: string;
  createdAt: string;
}

export interface SubmitApprovalInput {
  decision: ApprovalDecisionInput;
  approverName: string;
  approverEmail?: string | null;
  note?: string | null;
  snapshotHash: string;
}

export interface UnlockInput {
  /** Must equal the project name exactly. */
  confirm: string;
  reason: string;
}

export interface ReviewOverviewRow {
  projectId: string;
  projectName: string;
  customerName: string;
  status: string;
  locked: boolean;
  activePreview: {
    id: string;
    label: string | null;
    expiresAt: string;
    viewCount: number;
    lastViewedAt: string | null;
  } | null;
  openComments: number;
  lastDecision: { decision: ApprovalDecision; approverName: string; createdAt: string } | null;
  /** Newest activity (preview, comment or decision), ISO. */
  lastActivityAt: string;
}
