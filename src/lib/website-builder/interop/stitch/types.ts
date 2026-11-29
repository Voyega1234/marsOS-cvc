/**
 * Google Stitch hand-off types. File based only: the user pastes a prompt + DESIGN.md into Stitch and uploads
 * Stitch's HTML export back. There is no Stitch API call anywhere in this folder.
 * Spec: docs/REA_RESEARCH/GOOGLE_STITCH/INTEROP_SPEC.md.
 */
import type { ResolvedDesignSystem } from "../../elementor/types";
import type { NewNode, WbPatch } from "../../tree/patch-types";
import type { NodeId } from "../../tree/types";

export type StitchTokens = ResolvedDesignSystem;

/** What MarsOS gives the user to take to Stitch. No secrets, no node ids except the outline. */
export interface StitchHandoff {
  format: "marsos.stitch-handoff";
  version: 1;
  prompt: string;
  designMd: string;
  outline: StitchOutlineItem[];
}

export interface StitchOutlineItem {
  id: NodeId;
  type: string;
  text?: string;
}

export interface StitchExportOptions {
  projectName: string;
  pageTitle: string;
  language: "th" | "en" | "both";
}

export type StitchIssueSeverity = "info" | "warning" | "error";

export interface StitchIssue {
  code: string;
  severity: StitchIssueSeverity;
  message: string;
  /** Structural path of the HTML element, for example "body/div[0]/section[1]". "" when not tied to an element. */
  path: string;
  /** Only for IMAGE_NEEDS_UPLOAD: the remote image URL the user has to upload. */
  url?: string;
}

/** One node of the imported subtree. `tempId` is the patch tempId ("n1", "n2", ...). */
export interface StitchNewNode {
  tempId: string;
  node: NewNode;
  children: StitchNewNode[];
}

export interface StitchImportStats {
  elementsSeen: number;
  nodesCreated: number;
  byType: Record<string, number>;
  skippedElements: number;
  droppedAttributes: number;
  maxDepth: number;
}

export interface StitchImportResult {
  /** Exactly one top-level container (the new section), as a NewNode subtree. Empty only when the HTML had no content. */
  nodes: StitchNewNode[];
  issues: StitchIssue[];
  stats: StitchImportStats;
  /** tempId -> planned node id (generated with tree/ids.ts rules, never in `existingIds`). */
  idMap: Record<string, NodeId>;
  /** Planned ids in insert-op order. Feed to `stitchIdGenerator` when applying the patch. */
  plannedIds: NodeId[];
  /** Remote images that need uploading before the page can ship. */
  pendingImages: { tempId: string; url: string; alt: string }[];
}

export interface StitchImportContext {
  tokens: StitchTokens;
  /** Every id already taken in the project. */
  existingIds: ReadonlySet<string>;
  /** Same seed + same HTML + same context gives the same ids. Without a seed ids come from the CSPRNG. */
  idSeed?: string;
  /** Depth of the node the section will be inserted under (0 = document root). Default 0. */
  baseDepth?: number;
  /**
   * Maps a remote image URL to an uploaded asset id. Unmapped images get a placeholder and IMAGE_NEEDS_UPLOAD.
   * Return the object form when the asset already exists in the library: WordPress renders the alt stored on the
   * attachment, so the library alt replaces the alt written in the HTML (the compiler refuses a node whose alt
   * differs from its asset, E-071). A plain string keeps the HTML alt (use it for a file uploaded with that alt).
   */
  assetIdForUrl?: (url: string) => string | StitchMappedAsset | undefined;
  /** Node cap for the imported section. Default 199 (a patch has at most 200 ops). */
  maxNodes?: number;
}

export interface StitchMappedAsset {
  assetId: string;
  /** Alt text stored on the library asset. */
  alt?: string;
  /** True when the library marks the asset decorative (rendered with an empty alt). */
  decorative?: boolean;
}

export interface StitchPatchOptions {
  parentId: NodeId | null;
  index: number;
  reason?: string;
}

export type StitchPatch = WbPatch;

export type StitchTokenChangeKind = "color" | "type" | "space";

export interface StitchTokenChange {
  kind: StitchTokenChangeKind;
  /** "color.primary" ... or null when the file names no known token. */
  tokenId: string | null;
  /** Name or role as written in the DESIGN.md. */
  name: string;
  /** For type tokens: which property differs (fontSize, fontWeight, lineHeight, letterSpacing, fontFamily). */
  field?: string;
  before: string | null;
  after: string;
  status: "changed" | "added";
}

export interface StitchDesignMdDiff {
  changes: StitchTokenChange[];
  /** Same value as the project already has. */
  unchanged: number;
  issues: StitchIssue[];
  /** True when the file gave at least one colour or one type row. */
  recognised: boolean;
}
