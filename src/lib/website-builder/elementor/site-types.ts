/**
 * Types of the site package builder. Spec: docs/BRIDGE_API.md §4 (package and transport),
 * docs/ELEMENTOR_ENGINE_SPEC.md §1 (`compileSite`), §3 (navigation), §4 (kit).
 */
import type { WbDocument } from "../tree/types";
import type { AssetMap, BridgeCapabilities, HelloSettings, LinkMap, ResolvedDesignSystem, ValidationIssue } from "./types";

/** "sha256:<64 hex>". */
export type Sha256Ref = string;

/** One file of the package. `bytes` is the UTF-8 encoding of `text`; `size` is `bytes.length`. */
export interface PackageFile {
  /** Package-relative path: no leading slash, no `..`, no backslash. */
  path: string;
  text: string;
  bytes: Uint8Array;
  sha256: Sha256Ref;
  size: number;
}

export interface ManifestFileEntry {
  path: string;
  sha256: Sha256Ref;
  bytes: number;
}

/** manifest.json, BRIDGE_API §4.1. No timestamps, so it is deterministic. */
export interface Manifest {
  format: "marsos-site-package";
  formatVersion: 1;
  packageId: string;
  projectId: string;
  deploymentId: string;
  generator: { compilerVersion: string };
  target: { siteUrl: string; mode: "preview" | "final" };
  /** Every package file except manifest.json itself, in package order. */
  files: ManifestFileEntry[];
  counts: { pages: number; templates: number; menus: number; assets: number };
  /** sha256 of canonical(files). */
  packageHash: Sha256Ref;
}

/** Per-page Yoast fields (seo.json). Plain text; limits 300 / 320 / 100 characters. */
export interface SeoInput {
  title: string;
  metadesc: string;
  focuskw: string;
  noindex?: boolean;
  /** Absolute http(s) URL. */
  canonical?: string;
  ogImageAssetId?: string;
}

export interface NavItemInput {
  /** Unique within its menu. */
  id: string;
  /** Plain text. */
  label: string;
  /** Exactly one of `pageId` / `url`. */
  pageId?: string;
  url?: string;
  /** Depth is limited to 2: children may not have children. */
  children?: NavItemInput[];
}

export interface NavMenuInput {
  /** `[a-z0-9_-]{1,40}`, unique. Bridge term meta `_marsos_menu_key`. */
  key: string;
  name: string;
  items: NavItemInput[];
}

/** One row of assets/index.json. `attachmentId` comes from `SiteInput.assets`. */
export interface SiteAssetInput {
  assetId: string;
  /** "sha256:<64 hex>" of the original file. */
  sha256: Sha256Ref;
  /** Defaults to the alt of the AssetMap entry, then "". */
  alt?: string;
  /** Default false. */
  decorative?: boolean;
}

export interface SitePageInput {
  doc: WbDocument;
  /** Default "publish". */
  status?: "publish" | "draft";
}

export interface SiteIdentityInput {
  name?: string;
  description?: string;
  /** assetId in `SiteInput.assets`. */
  logoAssetId?: string;
  faviconAssetId?: string;
}

export interface SiteInput {
  projectId: string;
  packageId: string;
  deploymentId: string;
  /** Written to manifest.generator.compilerVersion. */
  compilerVersion: string;
  target: { siteUrl: string; mode: "preview" | "final" };
  /** Any order: the package orders pages by `doc.pageId`. */
  pages: SitePageInput[];
  designSystem: ResolvedDesignSystem;
  hello?: HelloSettings | null;
  /** assetId -> attachment on the target connection. */
  assets: AssetMap;
  /** Rows of assets/index.json (the assets the package may reference). */
  assetFiles: SiteAssetInput[];
  links: LinkMap;
  caps: BridgeCapabilities;
  /** DESIGN.md text, carried for audit. Up to 256 KiB. */
  designMd: string;
  /** marsosPageId of the front page, or null. */
  frontPage: string | null;
  /** Default true. */
  unpublishMissing?: boolean;
  identity?: SiteIdentityInput;
  /** seo.json entries by marsosPageId. */
  seo?: Record<string, SeoInput>;
  navigation?: NavMenuInput[];
}

export type SitePackage =
  | {
      ok: true;
      /** Warnings only (W- codes). */
      issues: ValidationIssue[];
      /** Package files in manifest order, without manifest.json. These are what is sent as parts. */
      files: PackageFile[];
      /** manifest.json as a file (not listed in `manifest.files`). Sent in `begin`, not as a part. */
      manifestFile: PackageFile;
      manifest: Manifest;
      packageHash: Sha256Ref;
    }
  | {
      ok: false;
      issues: ValidationIssue[];
      files: [];
      manifest: null;
    };

/** Limits the package is checked against: `BridgeCapabilities.limits`. */
export interface PackageLimits {
  maxPartBytes: number;
  maxParts: number;
  maxPackageBytes: number;
  maxPages: number;
}

/** One `part` request of `POST /import` (BRIDGE_API §3.4), plus the per-chunk hash used app-side. */
export interface PackagePart {
  path: string;
  /** 0-based. */
  chunk: number;
  chunks: number;
  /** sha256 of the whole file (what the bridge compares with the manifest). */
  sha256: Sha256Ref;
  /** sha256 of this chunk's decoded bytes. App-side check only: not sent. */
  chunkSha256: Sha256Ref;
  /** Decoded size of this chunk. */
  chunkBytes: number;
  /** base64 of this chunk. */
  content: string;
}
