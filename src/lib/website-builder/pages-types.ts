/** Page storage types. Client-safe: no server imports. */
import type { SeoInput } from "./elementor/site-types";
import type { WbPatch } from "./tree/patch-types";
import type { TreeIssue, WbDocument } from "./tree/types";

export type { SeoInput };

export const PAGE_TYPES = ["PAGE", "POST"] as const;
export type PageType = (typeof PAGE_TYPES)[number];

export const PAGE_STATUSES = ["DRAFT", "READY", "PUBLISHED"] as const;
export type PageStatus = (typeof PAGE_STATUSES)[number];

export const VERSION_REASONS = ["MANUAL", "RESTORE", "AUTO"] as const;
export type VersionReason = (typeof VERSION_REASONS)[number];

export const SEO_LIMITS = { title: 300, metadesc: 320, focuskw: 100 } as const;
export const SLUG_MAX = 120;
export const PAGE_TITLE_MAX = 120;
export const MAX_BODY_BYTES = 2 * 1024 * 1024;

/** A page without its tree. */
export interface PageDto {
  id: string;
  projectId: string;
  title: string;
  slug: string;
  pageType: PageType;
  sortOrder: number;
  isHome: boolean;
  status: PageStatus;
  seo: SeoInput;
  settings: Record<string, unknown>;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface PageWithDoc {
  page: PageDto;
  doc: WbDocument;
  seo: SeoInput;
}

export interface PageVersionDto {
  id: string;
  pageId: string;
  versionNo: number;
  label: string | null;
  reason: string;
  treeHash: string;
  immutable: boolean;
  createdById: string;
  createdAt: string;
}

export interface PageVersionWithDoc {
  version: PageVersionDto;
  doc: WbDocument;
  seo: SeoInput;
  settings: Record<string, unknown>;
}

export interface CreatePageInput {
  title: string;
  slug: string;
  pageType?: PageType;
  isHome?: boolean;
  /** Any pageId inside is replaced by the new row id. */
  doc?: unknown;
  seo?: unknown;
}

export interface UpdatePageMetaInput {
  title?: string;
  slug?: string;
  isHome?: boolean;
  sortOrder?: number;
  status?: PageStatus;
  seo?: unknown;
  settings?: Record<string, unknown>;
}

export interface ApplyPatchInput {
  baseRevision: number;
  patch: WbPatch;
}

export interface ApplyPatchOutput {
  doc: WbDocument;
  revision: number;
  /** tempId -> new node id. */
  idMap: Record<string, string>;
  changed: string[];
  removed: string[];
  hashes: Record<string, string>;
  issues: TreeIssue[];
}

export interface ReplaceTreeInput {
  baseRevision: number;
  doc: unknown;
}

export interface ReplaceTreeOutput {
  doc: WbDocument;
  revision: number;
  issues: TreeIssue[];
}

export interface SaveVersionInput {
  label?: string | null;
  reason?: VersionReason;
}
