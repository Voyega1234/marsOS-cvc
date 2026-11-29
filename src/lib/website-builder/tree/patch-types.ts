/**
 * Patch types. Spec: docs/COMPONENT_SCHEMA.md §7.
 * A patch is the only way the visual editor and the AI change a page. The engine (patch.ts) is pure.
 */
import type { ValidateOptions } from "./validate-tree";
import type { AssetRef, JsonObject, NodeId, PropertyPath, Responsive, TokenId, TreeIssue, WbDocument } from "./types";

export type PatchActor = "editor" | "ai" | "import";

/**
 * A node to insert: a WbNode minus id, parentId, children and the derived fields.
 * Nested structures are built by several `insert` ops that name an earlier tempId as `parentId`.
 * Every field is optional; the catalogue decides what is required (V-020, V-041).
 */
export interface NewNode {
  type: string;
  content?: JsonObject;
  style?: JsonObject;
  advanced?: JsonObject;
  responsive?: Responsive;
  tokens?: Record<PropertyPath, TokenId>;
  assets?: Record<PropertyPath, AssetRef>;
}

/** Any id field may be an existing node id or the tempId of an earlier `insert` in the same patch. */
export type NodeRef = string;

export type PatchOp =
  /** `index` is a position in the parent's children (roots when parentId is null), 0..length. */
  | { op: "insert"; tempId: string; parentId: NodeRef | null; index: number; node: NewNode }
  | { op: "remove"; id: NodeRef; expectHash?: string }
  /** `index` is a position in the destination list after the node has left its old place. */
  | { op: "move"; id: NodeRef; parentId: NodeRef | null; index: number; expectHash?: string }
  /** Setting a literal removes a token at the same path (V-042). */
  | { op: "set"; id: NodeRef; path: PropertyPath; value: unknown; expectHash?: string }
  | { op: "unset"; id: NodeRef; path: PropertyPath; expectHash?: string }
  /** `tokenId: null` removes the token reference. A token clears the literal at the same path. */
  | { op: "setToken"; id: NodeRef; path: PropertyPath; tokenId: TokenId | null; expectHash?: string }
  /** `ref: null` removes the asset reference. */
  | { op: "setAsset"; id: NodeRef; path: PropertyPath; ref: AssetRef | null; expectHash?: string }
  /** P1, rejected with E-PATCH-OP. */
  | { op: "replaceSubtree"; id: NodeRef; nodes: NewNode[]; rootTempId: string; expectSubtreeHash: string }
  /** Not in the P0 scope, rejected with E-PATCH-OP. */
  | { op: "setSettings"; value: JsonObject; expectTreeHash: string };

/** `expectHash` is required for every existing node an op targets, and ignored for a tempId. */
export interface WbPatch {
  pageId: string;
  baseRevision: number;
  origin: PatchActor;
  reason?: string; // <= 200 chars
  ops: PatchOp[]; // 1..200, applied atomically
}

export const MAX_PATCH_OPS = 200;
export const MAX_REASON_LENGTH = 200;

/**
 * Inputs of applyPatch besides the document and the patch.
 *
 * Stale patches (CS-7, CS-8): the engine needs nothing but `current`. A patch whose baseRevision is older
 * than current.revision is applied only if the `expectHash` of every existing node it targets equals the
 * node's hash in `current` (node-level rebase). A mismatch, or a targeted node that no longer exists, is an
 * E-CONFLICT. Revision history is therefore not needed to decide; it only fills the UI.
 */
export interface ApplyPatchOptions extends Omit<ValidateOptions, "otherIds" | "textMode"> {
  /** Who wrote the patch. Must equal patch.origin. editor: unsafe text is E-051. ai/import: it is removed (W-051). */
  actor: PatchActor;
  /**
   * Every id taken in the project: all documents, plus ids of deleted nodes (an id is never reused).
   * It may include this document's own ids.
   */
  takenIds: ReadonlySet<string>;
  /** Injectable id source for tests. Default: generateNodeId (CSPRNG). Must return an id that is not in `taken`. */
  generateId?: (taken: ReadonlySet<string>) => NodeId;
}

export interface PatchSuccess {
  ok: true;
  /** New validated document; revision is current.revision + 1. */
  doc: WbDocument;
  revision: number;
  /** tempId -> new node id, for every `insert` op. */
  idMap: Record<string, NodeId>;
  /** Ids that exist in `doc` and are new or whose `h` changed (this includes parents whose child list changed). */
  changed: NodeId[];
  /** Ids that were in the old document and are gone (removed nodes and their descendants). */
  removed: NodeId[];
  /** Current `h` of every changed node. */
  hashes: Record<NodeId, string>;
  /** Warnings only (W-051 for removed markup, W-034, ...). */
  issues: TreeIssue[];
}

export interface PatchRejection {
  ok: false;
  /** E-CONFLICT (HTTP 409), otherwise E-INVALID (HTTP 422); the specific reasons are in `issues`. */
  code: "E-CONFLICT" | "E-INVALID";
  status: 409 | 422;
  /** Revision of the document the patch was applied against. */
  revision: number;
  issues: TreeIssue[];
  /** E-CONFLICT only: current hash of every existing node the patch refers to. */
  hashes?: Record<NodeId, string>;
  /** E-CONFLICT only: referenced nodes that no longer exist. */
  missing?: NodeId[];
}

export type PatchResult = PatchSuccess | PatchRejection;

/** Op-level error codes (the spec has none for these; validation errors keep their E-0nn code). */
export const PATCH_ERROR_CODES = {
  shape: "E-PATCH-SHAPE", // malformed patch or op
  op: "E-PATCH-OP", // unknown or unsupported op name
  target: "E-PATCH-TARGET", // node or tempId not found
  revision: "E-PATCH-REVISION", // baseRevision ahead of the document
  page: "E-PATCH-PAGE", // pageId differs
  origin: "E-PATCH-ORIGIN", // patch.origin differs from the actor
  index: "E-PATCH-INDEX", // insert/move position out of range
  id: "E-PATCH-ID", // id generator returned a taken or malformed id
} as const;
