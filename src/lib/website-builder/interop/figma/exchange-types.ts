/**
 * Figma hand-off types. Spec: docs/REA_RESEARCH/FIGMA/INTEROP_SPEC.md §3.2 to §3.4, on the real tree model.
 * Pure types plus a few constants. No runtime dependency, so the file can be copied into a Figma plugin.
 */

import type { ResolvedDesignSystem } from "../../elementor/types";

export type Bp = "desktop" | "tablet" | "mobile";
export const BREAKPOINTS: readonly Bp[] = ["desktop", "tablet", "mobile"];
export const BREAKPOINT_WIDTH: Readonly<Record<Bp, number>> = { desktop: 1440, tablet: 768, mobile: 390 };

export const PAGE_FRAME_ID = "$page";
export const EXCHANGE_FORMAT = "marsos.figma-exchange" as const;
export const EDITS_FORMAT = "marsos.figma-edits" as const;

export type SizeMode = "fixed" | "hug" | "fill";
export type TextAlign = "start" | "center" | "end" | "justify";

/**
 * Flat, Figma-oriented props of one node at one breakpoint. Every key is optional: a node type only gets the
 * keys it has a tree field for. Lengths are px. Colours are lower-case #rrggbb (or #rrggbbaa when translucent).
 * Keys ending in `Token` carry the design token id a value came from; they are informational and excluded
 * from the hash and from the diff.
 */
export interface FigmaProps {
  visible?: boolean;
  // auto layout (container)
  direction?: "row" | "column";
  justify?: "start" | "center" | "end" | "space-between";
  align?: "start" | "center" | "end" | "stretch";
  gap?: number;
  wrap?: boolean;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  // size
  widthMode?: SizeMode;
  heightMode?: SizeMode;
  width?: number;
  height?: number;
  minHeight?: number;
  // paint
  background?: string;
  backgroundToken?: string;
  borderColor?: string;
  borderColorToken?: string;
  borderWidth?: number;
  radius?: number;
  /** Not in the tree model: never exported, any edit is rejected (NO_TREE_FIELD). */
  opacity?: number;
  // text-like nodes
  text?: string;
  description?: string;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: number;
  lineHeight?: number;
  letterSpacing?: number;
  textAlign?: TextAlign;
  typographyToken?: string;
  color?: string;
  colorToken?: string;
}

export type FigmaPropKey = keyof FigmaProps;

/** Read-only facts the plugin may use but that never come back as edits (not hashed, not diffed). */
export interface FigmaNodeMeta {
  tag?: string;
  assetId?: string;
  alt?: string;
  icon?: string;
}

export interface FigmaTypeToken {
  fontFamily?: string;
  fontWeight?: number;
  fontSize?: number;
  lineHeight?: number;
  letterSpacing?: number;
}
/** color.* -> "#rrggbb", space.* -> px number, type.* -> resolved typography at desktop. */
export type FigmaTokenValue = string | number | FigmaTypeToken;

export interface FigmaFrameNode {
  id: string;
  type: string;
  name: string;
  /** True for a type without a Figma meaning: exported as an empty placeholder frame, round-trips untouched. */
  opaque?: true;
  props: FigmaProps;
  meta?: FigmaNodeMeta;
  children: FigmaFrameNode[];
}

export interface FigmaExchange {
  format: typeof EXCHANGE_FORMAT;
  version: 1;
  docId: string;
  exportId: string;
  baseRevision: number;
  breakpoints: { name: Bp; width: number }[];
  tokens: Record<string, FigmaTokenValue>;
  /** One synthetic page frame per breakpoint (id PAGE_FRAME_ID, type "page"); its children are the tree roots. */
  frames: Record<Bp, FigmaFrameNode>;
}

export interface SnapshotBp {
  props: FigmaProps;
  parentId: string | null;
  index: number;
  hash: string;
}

export interface SnapshotNode {
  type: string;
  opaque: boolean;
  bps: Record<Bp, SnapshotBp>;
}

/** Kept server-side per export. Never trusted from Figma. */
export interface FigmaSnapshot {
  exportId: string;
  docId: string;
  baseRevision: number;
  /** Root node ids in order (their parent is null). */
  roots: string[];
  nodes: Record<string, SnapshotNode>;
}

export type FigmaRejectCode =
  | "ABSOLUTE_POSITION"
  | "ROTATION"
  | "VECTOR"
  | "BOOLEAN_OP"
  | "MASK"
  | "BLUR"
  | "GRID_LAYOUT"
  | "CONSTRAINTS"
  | "TEXT_ON_PATH"
  | "UNSUPPORTED_NODE"
  | "LOCKED_NODE"
  | (string & {});

export interface FigmaEditNode {
  figmaId: string;
  marsosId: string;
  bp: Bp;
  hashAtExport: string;
  hashNow: string;
  parentMarsosId: string | null;
  index: number;
  type: string;
  props: FigmaProps;
  rejects: { code: FigmaRejectCode; value?: unknown }[];
}

export type FigmaAddedKind = "container" | "text" | "heading" | "image";

export interface FigmaAddedNode {
  figmaId: string;
  /** Parent that exists in MarsOS, or null when the parent is itself an added node (then parentFigmaId is set). */
  parentMarsosId: string | null;
  parentFigmaId?: string;
  index: number;
  kind: FigmaAddedKind;
  props: FigmaProps;
}

export interface FigmaEdits {
  format: typeof EDITS_FORMAT;
  version: 1;
  docId: string;
  exportId: string;
  nodes: FigmaEditNode[];
  added: FigmaAddedNode[];
  /** MarsOS ids of nodes the designer deleted in Figma. */
  removed: string[];
}

// ---------- classified diff ----------

export type DiffClass = "accept" | "flag" | "reject" | "conflict";
export type DiffKind = "prop" | "move" | "remove" | "add" | "orphan" | "figma-reject";

export interface DiffItem {
  /** Stable key for `selections`: "<nodeId>|<bp>|<prop>", "<nodeId>|move", "<nodeId>|remove", "add|<figmaId>". */
  key: string;
  class: DiffClass;
  kind: DiffKind;
  nodeId: string | null;
  bp: Bp | null;
  prop: string;
  /** Value in the export snapshot (B). */
  before: unknown;
  /** Value read from Figma (F). */
  figma: unknown;
  /** Value in the current MarsOS document (C). */
  current: unknown;
  /** Reason code, e.g. ONLY_FIGMA_CHANGED, BOTH_CHANGED, COLOR_NOT_TOKEN, ROTATION, NO_TREE_FIELD. */
  reason: string;
  note?: string;
  /** Added nodes: the node as read from Figma. */
  added?: FigmaAddedNode;
  /** Move items: where Figma put the node (after `afterId` inside `parentId`, null = first / root level). */
  move?: { parentId: string | null; afterId: string | null };
  /** Prop items: every prop Figma sent for this node and breakpoint (sizing modes and token hints need it). */
  figmaProps?: FigmaProps;
}

export interface FigmaImportPreview {
  /** Design system the preview was computed with; buildFigmaPatch needs it to write tokens back. */
  tokens: ResolvedDesignSystem;
  docId: string;
  exportId: string;
  baseRevision: number;
  currentRevision: number;
  items: DiffItem[];
  /** Nodes whose hash gate said "untouched" (props ignored). */
  untouched: string[];
  counts: Record<DiffClass, number>;
}
