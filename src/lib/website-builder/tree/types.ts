/** Canonical component tree types. Spec: docs/COMPONENT_SCHEMA.md §1. */

export type NodeId = string; // /^[0-9a-f]{7}$/, equals the Elementor element id
export type TokenId = string; // e.g. "color.primary", "type.h1", "space.section"
export type PropertyPath = string; // e.g. "style.color", "responsive.mobile.style.typography"

export type JsonObject = Record<string, unknown>;

export const DOCUMENT_KINDS = ["page", "header", "footer", "section-template"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const TEMPLATES = ["elementor_header_footer", "elementor_canvas"] as const;
export type DocumentTemplate = (typeof TEMPLATES)[number];

export const SCHEMA_VERSION = 1 as const;

/** V-010 limits. A root container is depth 1. */
export const TREE_LIMITS = {
  maxDepth: 8,
  maxChildren: 40,
  maxNodes: 1200,
  maxDocumentBytes: 2 * 1024 * 1024,
  maxIssuesPerNode: 50,
  maxOpaqueBytes: 200 * 1024,
  maxCssClasses: 5,
} as const;

export const MIN_ELEMENTOR = "3.25.0" as const;

export type Severity = "error" | "warning";

export interface TreeIssue {
  code: string; // "E-041", "W-044", ...
  path: string;
  severity: Severity;
}

export interface ElMapping {
  elType: "container" | "widget";
  widgetType?: string;
}

export type CompatRequirement = "container" | "nested-elements" | "pro" | `plugin:${string}`;

export interface Compat {
  requires: CompatRequirement[];
  minElementor: string;
}

export interface NodeValidation {
  status: "ok" | "warning" | "error";
  issues: TreeIssue[];
}

export interface AssetRef {
  assetId: string;
  alt?: string;
  decorative?: boolean;
}

export interface ResponsiveOverrides {
  style?: JsonObject;
  advanced?: JsonObject;
  content?: JsonObject;
}

export interface Responsive {
  tablet?: ResponsiveOverrides;
  mobile?: ResponsiveOverrides;
  hidden?: { desktop?: true; tablet?: true; mobile?: true };
}

export interface OpaquePayload {
  elType: string;
  widgetType?: string;
  settings: JsonObject;
  elements: unknown[];
}

/** Fields a client may send. Derived fields are optional and always recomputed. */
export interface WbNodeInput {
  id: NodeId;
  type: string;
  parentId: NodeId | null;
  children: NodeId[];
  content: JsonObject;
  style: JsonObject;
  advanced: JsonObject;
  responsive: Responsive;
  tokens: Record<PropertyPath, TokenId>;
  assets: Record<PropertyPath, AssetRef>;
  opaque?: OpaquePayload;
  el?: ElMapping;
  compat?: Compat;
  validation?: NodeValidation;
  h?: string;
}

/** A node as stored: all 13 fields, derived ones filled by the validator. */
export interface WbNode extends WbNodeInput {
  el: ElMapping;
  compat: Compat;
  validation: NodeValidation;
  h: string;
}

export interface DocumentSettings {
  title: string;
  slug: string;
  template: DocumentTemplate;
  hideTitle: boolean;
  bodyBackgroundToken?: TokenId;
}

export interface WbDocumentInput {
  schemaVersion: 1;
  pageId: string;
  kind: DocumentKind;
  revision: number;
  roots: NodeId[];
  nodes: Record<NodeId, WbNodeInput>;
  settings: DocumentSettings;
  treeHash?: string;
}

export interface WbDocument extends Omit<WbDocumentInput, "nodes" | "treeHash"> {
  nodes: Record<NodeId, WbNode>;
  treeHash: string; // "sha256:<64 hex>"
}
