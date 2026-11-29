/**
 * Website Builder hand-off (Figma and Google Stitch) shapes shared by the server layer, the routes and the screen.
 * File based only: nothing here talks to Figma or Stitch.
 */
import type { StitchDesignMdDiff, StitchImportStats, StitchIssue, StitchOutlineItem } from "./interop/stitch/types";
import type { WbDocument } from "./tree/types";

export const MAX_EDITS_BYTES = 2 * 1024 * 1024;
export const MAX_DESIGN_MD_CHARS = 200000;
export const INTERCHANGE_TARGETS = ["figma", "stitch"] as const;
export type InterchangeTarget = (typeof INTERCHANGE_TARGETS)[number];
export type InterchangeDirection = "export" | "import";
export type InterchangeStatus = "DONE" | "FAILED";

// ---------- history ----------

export interface InterchangeDto {
  id: string;
  pageId: string | null;
  target: InterchangeTarget;
  direction: InterchangeDirection;
  status: string;
  baseRevision: number;
  /** Counts of what was exported or applied. */
  summary: Record<string, unknown>;
  /** Import rows: the applied change summary. Always null for export rows (they hold the server-side snapshot). */
  diff: Record<string, unknown> | null;
  error: string | null;
  createdById: string;
  createdAt: string;
}

// ---------- Figma ----------

export interface FigmaExportDto {
  interchangeId: string;
  /** "<slug>.marsos-figma.json" */
  fileName: string;
  /** The marsos.figma-exchange v1 object, to be saved as the file. */
  file: unknown;
}

export type FigmaChangeStatus = "accept" | "flag" | "conflict" | "reject";

export interface FigmaChangeDto {
  /** Stable id, pass it in acceptFlagged to take the change. Example "2b7d4f1|desktop|text". */
  id: string;
  kind: string;
  status: FigmaChangeStatus;
  /** Engine reason code (ONLY_FIGMA_CHANGED, COLOR_NOT_TOKEN, BOTH_CHANGED, ...). */
  reason: string;
  /** Thai explanation of the reason code (the code itself when it has no translation). */
  reasonText: string;
  bp: string | null;
  prop: string;
  /** Value at export time. */
  before: unknown;
  /** Value read from Figma. */
  after: unknown;
  /** Value in the page right now. */
  current: unknown;
  /** True for flag and conflict: needs a tick to be applied. */
  flagged: boolean;
  /** True when the box can be ticked (flag or conflict). Accept changes are applied without a tick. */
  selectable: boolean;
  note: string | null;
}

export interface FigmaNodeChangesDto {
  /** Page node id; null for a node that is added in Figma. */
  nodeId: string | null;
  /** Node type and short text, e.g. "heading: ยินดีต้อนรับ". */
  label: string;
  changes: FigmaChangeDto[];
}

export interface FigmaRejectedDto {
  id: string;
  nodeId: string | null;
  label: string;
  bp: string | null;
  /** Engine code, e.g. ROTATION. */
  prop: string;
  reason: string;
  reasonText: string;
  value: unknown;
  note: string | null;
}

export interface FigmaPreviewDto {
  exportId: string;
  baseRevision: number;
  currentRevision: number;
  /** The page revision moved on since the export. */
  revisionChanged: boolean;
  /** The tree hash differs from the one recorded at export. null when the export recorded none. */
  treeChanged: boolean | null;
  pageChanged: boolean;
  counts: { accept: number; flag: number; reject: number; conflict: number };
  /** Nodes Figma sent back unchanged. */
  untouchedCount: number;
  /** Changes grouped by node; accept, flag and conflict only. */
  nodes: FigmaNodeChangesDto[];
  /** Things that cannot exist in the page (rotation, vectors, absolute position, ...). Never applied. */
  rejected: FigmaRejectedDto[];
}

export interface FigmaApplyInput {
  baseRevision: number;
  editsFile: unknown;
  /** Change ids (FigmaChangeDto.id) of flag or conflict changes the user ticked. */
  acceptFlagged: string[];
}

export interface FigmaApplyDto {
  doc: WbDocument;
  revision: number;
  /** Change ids that went into the patch. */
  applied: string[];
  /** Changes left out, with why. */
  skipped: { id: string; status: FigmaChangeStatus; reason: string }[];
  opCount: number;
  interchangeId: string;
}

// ---------- Stitch ----------

export interface StitchExportDto {
  interchangeId: string;
  prompt: string;
  designMd: string;
  outline: StitchOutlineItem[];
}

export interface StitchOutlineNodeDto {
  tempId: string;
  type: string;
  text?: string;
  pendingImage?: boolean;
  children: StitchOutlineNodeDto[];
}

export interface StitchPreviewInput {
  html: string;
  designMd?: string;
}

export interface StitchPreviewDto {
  stats: StitchImportStats;
  issues: StitchIssue[];
  pendingImages: { tempId: string; url: string; alt: string }[];
  /** Light outline of the section that would be inserted. */
  newNodes: StitchOutlineNodeDto[];
  designMdDiff: StitchDesignMdDiff | null;
}

export interface StitchApplyInput {
  baseRevision: number;
  html: string;
  position: { parentId: string | null; index: number };
  /** Leave image nodes that still need an upload out of the page instead of refusing. */
  dropPendingImages?: boolean;
}

export interface StitchApplyDto {
  doc: WbDocument;
  revision: number;
  /** Id of the inserted section. */
  rootId: string | null;
  insertedIds: string[];
  issues: StitchIssue[];
  /** Images left out because dropPendingImages was true. */
  droppedImages: { url: string; alt: string }[];
  interchangeId: string;
}
