/**
 * Package files, manifest, limits and part transport. Spec: BRIDGE_API §3.4 (`begin`/`part`) and §4.1.
 * Pure: no clock, no randomness, no environment. The only I/O-like call is base64 through Buffer.
 */
import { createHash } from "node:crypto";
import { canonicalJson, sha256Hex } from "../tree/canonical";
import type {
  Manifest, ManifestFileEntry, PackageFile, PackageLimits, PackagePart, Sha256Ref,
} from "./site-types";
import type { ValidationIssue } from "./types";

/** DESIGN.md is stored for audit only; the bridge checks UTF-8 and size (BRIDGE_API §2.5). */
export const MAX_DESIGN_MD_BYTES = 256 * 1024;
/** `Marsos_Bridge_Validator::MAX_PAGE`. */
export const MAX_PAGE_FILE_BYTES = 2 * 1024 * 1024;
/** `Marsos_Bridge_Package::receive_part`: `chunks` is an integer in 1..1000. */
export const MAX_CHUNKS_PER_FILE = 1000;

/** Fixed (non-page) paths of the package, in package order. */
export const FIXED_PATHS = [
  "DESIGN.md",
  "design-system.json",
  "site-settings.json",
  "navigation.json",
  "seo.json",
  "assets/index.json",
  "required-dependencies.json",
] as const;

const ID_SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;

const encoder = new TextEncoder();

export function sha256Ref(text: string): Sha256Ref {
  return `sha256:${sha256Hex(text)}`;
}

/** Hash of raw bytes. A chunk can end inside a multi-byte character, so it must not go through text. */
function sha256OfBytes(bytes: Uint8Array): Sha256Ref {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

export function makeFile(path: string, text: string): PackageFile {
  const bytes = encoder.encode(text);
  return { path, text, bytes, sha256: sha256Ref(text), size: bytes.length };
}

export function jsonFile(path: string, value: unknown): PackageFile {
  return makeFile(path, canonicalJson(value));
}

/** Path rules: BRIDGE_API §4.1 plus `Marsos_Bridge_Package::path_kind`. manifest.json is never a listed file. */
export function isAllowedPackagePath(path: string): boolean {
  if (typeof path !== "string" || path.length === 0 || path.length > 200) return false;
  if (path.startsWith("/") || path.includes("\\") || path.includes("\0") || path.includes("..")) return false;
  if (path.split("/").some((seg) => seg === "" || seg === "." || seg === "..")) return false;
  if ((FIXED_PATHS as readonly string[]).includes(path)) return true;
  const m = /^(pages|templates)\/([^/]+)\.json$/.exec(path);
  return m !== null && ID_SEGMENT.test(m[2] ?? "");
}

export function isValidPackageId(id: string): boolean {
  return ID_SEGMENT.test(id);
}

const issue = (code: string, path: string): ValidationIssue => ({ code, path, severity: "error" });

/**
 * Limits of BRIDGE_API §2.3 / §4.1 / §5: file count (`maxParts`), package size (`maxPackageBytes`),
 * pages (`maxPages`), DESIGN.md size, page file size, path rules, duplicates.
 */
export function checkPackageLimits(files: readonly PackageFile[], limits: PackageLimits): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  const seen = new Set<string>();
  let total = 0;
  let pages = 0;
  for (const f of files) {
    if (!isAllowedPackagePath(f.path)) out.push(issue("E-S20", f.path));
    if (seen.has(f.path)) out.push(issue("E-S21", f.path));
    seen.add(f.path);
    total += f.size;
    if (f.path.startsWith("pages/")) {
      pages += 1;
      if (f.size > MAX_PAGE_FILE_BYTES) out.push(issue("E-S24", f.path));
    }
    if (f.path === "DESIGN.md" && f.size > MAX_DESIGN_MD_BYTES) out.push(issue("E-S25", f.path));
  }
  if (files.length > limits.maxParts) out.push(issue("E-S22", "package.files"));
  if (total > limits.maxPackageBytes) out.push(issue("E-S23", "package.bytes"));
  if (pages > limits.maxPages) out.push(issue("E-S26", "package.pages"));
  return out;
}

export function packageHashOf(entries: readonly ManifestFileEntry[]): Sha256Ref {
  return sha256Ref(canonicalJson(entries));
}

export function buildManifest(args: {
  packageId: string;
  projectId: string;
  deploymentId: string;
  compilerVersion: string;
  target: { siteUrl: string; mode: "preview" | "final" };
  files: readonly PackageFile[];
  counts: Manifest["counts"];
}): Manifest {
  const files: ManifestFileEntry[] = args.files.map((f) => ({ path: f.path, sha256: f.sha256, bytes: f.size }));
  return {
    format: "marsos-site-package",
    formatVersion: 1,
    packageId: args.packageId,
    projectId: args.projectId,
    deploymentId: args.deploymentId,
    generator: { compilerVersion: args.compilerVersion },
    target: { siteUrl: args.target.siteUrl, mode: args.target.mode },
    files,
    counts: args.counts,
    packageHash: packageHashOf(files),
  };
}

/* ------------------------------------------------------------------------------------------------
 * Transport: `POST /import {action:"part"}` (BRIDGE_API §3.4). One request per chunk of a file; each
 * chunk is at most `maxPartBytes` decoded bytes (default 1 MiB) and carries the whole-file sha256.
 * ---------------------------------------------------------------------------------------------- */

function chunkHash(bytes: Uint8Array): Sha256Ref {
  return sha256OfBytes(bytes);
}

/** Splits one file into chunks of at most `maxPartBytes` bytes. An empty file is one empty chunk. */
export function splitIntoParts(file: PackageFile, maxPartBytes: number): PackagePart[] {
  if (!Number.isInteger(maxPartBytes) || maxPartBytes < 1) throw new Error("splitIntoParts: maxPartBytes must be a positive integer");
  const chunks = Math.max(1, Math.ceil(file.size / maxPartBytes));
  const parts: PackagePart[] = [];
  for (let i = 0; i < chunks; i += 1) {
    const slice = file.bytes.subarray(i * maxPartBytes, Math.min(file.size, (i + 1) * maxPartBytes));
    parts.push({
      path: file.path,
      chunk: i,
      chunks,
      sha256: file.sha256,
      chunkSha256: chunkHash(slice),
      chunkBytes: slice.length,
      content: Buffer.from(slice).toString("base64"),
    });
  }
  return parts;
}

export type PartPlan = { ok: true; parts: PackagePart[] } | { ok: false; issues: ValidationIssue[] };

/**
 * All parts of the package in order. Fails when a file needs more than 1000 chunks (bridge limit) or when
 * the whole job needs more than `maxParts` requests (BRIDGE_API §2.3 "Parts per job").
 */
export function planParts(files: readonly PackageFile[], limits: Pick<PackageLimits, "maxPartBytes" | "maxParts">): PartPlan {
  const issues: ValidationIssue[] = [];
  const parts: PackagePart[] = [];
  for (const f of files) {
    const n = Math.max(1, Math.ceil(f.size / limits.maxPartBytes));
    if (n > MAX_CHUNKS_PER_FILE) {
      issues.push(issue("E-S27", f.path));
      continue;
    }
    parts.push(...splitIntoParts(f, limits.maxPartBytes));
  }
  if (issues.length === 0 && parts.length > limits.maxParts) issues.push(issue("E-S28", "package.parts"));
  return issues.length > 0 ? { ok: false, issues } : { ok: true, parts };
}

/** The exact JSON body of a `part` request. `chunkSha256` and `chunkBytes` are not sent. */
export function partRequestBody(jobId: string, part: PackagePart): {
  action: "part"; jobId: string; path: string; chunk: number; chunks: number; sha256: Sha256Ref; content: string;
} {
  return { action: "part", jobId, path: part.path, chunk: part.chunk, chunks: part.chunks, sha256: part.sha256, content: part.content };
}

/** Reassembles the parts of ONE file (any order) and verifies chunk hashes and the whole-file hash. Throws on mismatch. */
export function reassembleParts(parts: readonly PackagePart[]): Uint8Array {
  const first = parts[0];
  if (!first) throw new Error("reassembleParts: no parts");
  if (parts.length !== first.chunks) throw new Error("reassembleParts: chunk count mismatch");
  const ordered = [...parts].sort((a, b) => a.chunk - b.chunk);
  const buffers: Buffer[] = [];
  ordered.forEach((p, i) => {
    if (p.chunk !== i || p.path !== first.path || p.chunks !== first.chunks || p.sha256 !== first.sha256) {
      throw new Error(`reassembleParts: bad chunk ${p.chunk}`);
    }
    const raw = Buffer.from(p.content, "base64");
    if (raw.length !== p.chunkBytes || chunkHash(raw) !== p.chunkSha256) throw new Error(`reassembleParts: chunk ${p.chunk} hash mismatch`);
    buffers.push(raw);
  });
  const all = new Uint8Array(Buffer.concat(buffers));
  if (chunkHash(all) !== first.sha256) throw new Error("reassembleParts: file hash mismatch");
  return all;
}
