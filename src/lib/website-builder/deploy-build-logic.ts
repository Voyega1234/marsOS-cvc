/**
 * Pure helpers of deploy-build.ts: remoteMap parsing, sha256 normalisation, asset id collection, link and seo mapping.
 * No I/O, no clock. Unit tests in deploy-build-logic.test.ts.
 */
import type { SeoInput } from "./elementor/site-types";

const ASSET_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SHA_HEX_RE = /^[0-9a-f]{64}$/;

export const MAX_DESIGN_MD_BYTES = 256 * 1024;

export interface RemoteEntry {
  attachmentId: number;
  url: string;
  sha256: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/** WbAsset.remoteMap: `{ "<connectionId>": { attachmentId, url, sha256 } }`. Garbage (or a damaged entry) is dropped. */
export function parseRemoteMap(raw: string | null | undefined): Record<string, RemoteEntry> {
  const out: Record<string, RemoteEntry> = Object.create(null) as Record<string, RemoteEntry>;
  if (!raw) return out;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return out;
  }
  if (!isRecord(v)) return out;
  for (const key of Object.keys(v)) {
    const e = v[key];
    if (!isRecord(e)) continue;
    if (typeof e.attachmentId !== "number" || !Number.isInteger(e.attachmentId) || e.attachmentId < 1) continue;
    if (typeof e.url !== "string" || e.url === "") continue;
    out[key] = { attachmentId: e.attachmentId, url: e.url, sha256: typeof e.sha256 === "string" ? e.sha256 : "" };
  }
  return out;
}

export function remoteFor(map: Record<string, RemoteEntry>, connectionId: string): RemoteEntry | null {
  return hasOwn(map, connectionId) ? map[connectionId] : null;
}

/** The stored column holds bare hex (createAsset) or "sha256:<hex>". Returns the 64 hex characters, or null. */
export function sha256HexOf(stored: string): string | null {
  const s = typeof stored === "string" ? stored.trim().toLowerCase() : "";
  const hex = s.indexOf("sha256:") === 0 ? s.slice(7) : s;
  return SHA_HEX_RE.test(hex) ? hex : null;
}

/** Same walk as the review snapshot: node.assets[path].assetId plus the SEO share image. */
export function collectAssetIds(doc: unknown, seo: unknown, into: Record<string, true>): void {
  if (isRecord(doc) && isRecord(doc.nodes)) {
    const nodes = doc.nodes;
    for (const key of Object.keys(nodes)) {
      const node = nodes[key];
      if (!isRecord(node) || !isRecord(node.assets)) continue;
      for (const path of Object.keys(node.assets)) {
        const ref = node.assets[path];
        if (isRecord(ref) && typeof ref.assetId === "string" && ASSET_ID_RE.test(ref.assetId)) into[ref.assetId] = true;
      }
    }
  }
  if (isRecord(seo) && typeof seo.ogImageAssetId === "string" && ASSET_ID_RE.test(seo.ogImageAssetId)) into[seo.ogImageAssetId] = true;
}

/** Absolute permalink: `<siteUrl>/<slug>/`, the home page is `<siteUrl>/`. */
export function permalinkFor(siteUrl: string, slug: string, isHome: boolean): string {
  const base = siteUrl.replace(/\/+$/, "");
  return isHome || slug === "" ? `${base}/` : `${base}/${slug}/`;
}

/** Stored `seo` JSON to the compiler's SeoInput. Preview mode never lets search engines in. */
export function seoFromStored(raw: unknown, mode: "preview" | "final", knownAssetIds: ReadonlySet<string>): SeoInput {
  const s = isRecord(raw) ? raw : {};
  const text = (v: unknown): string => (typeof v === "string" ? v : "");
  const out: SeoInput = { title: text(s.title), metadesc: text(s.metadesc), focuskw: text(s.focuskw) };
  if (mode === "preview" || s.noindex === true) out.noindex = true;
  if (typeof s.canonical === "string" && s.canonical !== "") out.canonical = s.canonical;
  if (typeof s.ogImageAssetId === "string" && knownAssetIds.has(s.ogImageAssetId)) out.ogImageAssetId = s.ogImageAssetId;
  return out;
}

/** DESIGN.md capped at 256 KiB (by UTF-8 bytes, never in the middle of a character), no NUL. */
export function capDesignMd(text: string): string {
  const clean = (text || "").replace(/\u0000/g, "");
  const buf = Buffer.from(clean, "utf8");
  if (buf.length <= MAX_DESIGN_MD_BYTES) return clean;
  let cut = MAX_DESIGN_MD_BYTES;
  // Step back over continuation bytes so the cut lands on a character boundary.
  while (cut > 0 && (buf[cut] & 0xc0) === 0x80) cut--;
  return buf.subarray(0, cut).toString("utf8");
}

/** Deterministic package id from the deployment id: [A-Za-z0-9_-]{1,64}. */
export function packageIdFor(deploymentId: string): string {
  return `pkg_${String(deploymentId).replace(/[^A-Za-z0-9_-]/g, "_")}`.slice(0, 64);
}

export function packageBlobId(deploymentId: string): string {
  return `wbpkg_${deploymentId}`;
}
