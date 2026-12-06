/**
 * Loads what the site-build operations need from the database: the project sources, the company profile, the
 * images the site may use, and the links a button or a video may point at. Server only. Every query filters by
 * organizationId. No model call happens here.
 */
import { prisma } from "@/lib/prisma";
import { readAsset } from "../assets-server";
import { getProfile } from "../customers-server";
import { loadSourcesForAi } from "../sources-server";
import type { ChannelKind, SourcesForAi } from "../sources/types";
import type { BlueprintAsset } from "./blueprint/compile";
import type { BuildAssetLine } from "./build-prompts";
import { BUILD_PROMPT_LIMITS } from "./build-prompts";
import { allowedUrlsOf, allowedVideos, availableChannelKinds, contactText, numberSources } from "./build-sources";
import type { NumberedSources } from "./build-sources";
import { IMAGE_LIMITS } from "./models";
import type { ProfileLite } from "./prompts";

/** Limits for the pictures sent to the model with a build call. */
export const BUILD_IMAGE_LIMITS = { slices: 5, total: IMAGE_LIMITS.count, thumbEdge: 384, rawBytes: 300_000 } as const;

export interface BuildContext {
  sources: SourcesForAi;
  profile: ProfileLite;
  numbered: NumberedSources;
  /** URLs written by the owner in a source, the note or the channels. */
  allowedUrls: Set<string>;
  /** YouTube video id -> the URL the owner supplied for it. */
  videos: Map<string, string>;
  channelKinds: ChannelKind[];
  contact: string;
  assets: BuildAssetLine[];
  assetMap: Map<string, BlueprintAsset>;
  /** The Figma documents as one text. */
  figma: string;
}

function joinFigma(docs: ReadonlyArray<{ name: string; text: string }>): string {
  const parts: string[] = [];
  let used = 0;
  for (const d of docs) {
    const text = d.text.trim();
    if (!text) continue;
    const block = `# File: ${d.name}\n${text}`;
    const room = BUILD_PROMPT_LIMITS.figma - used;
    if (room < 200) break;
    parts.push(block.slice(0, room));
    used += Math.min(block.length, room) + 2;
  }
  return parts.join("\n\n");
}

export async function loadBuildContext(orgId: string, project: { id: string; customerId: string }): Promise<BuildContext> {
  const [sources, profile, rows] = await Promise.all([
    loadSourcesForAi(orgId, project.id),
    getProfile(orgId, project.customerId),
    prisma.wbAsset.findMany({
      where: { organizationId: orgId, kind: { in: ["IMAGE", "LOGO"] }, libraryId: null, OR: [{ projectId: project.id }, { customerId: project.customerId }] },
      orderBy: { createdAt: "asc" },
      take: BUILD_PROMPT_LIMITS.assets,
      select: { id: true, name: true, alt: true, width: true, height: true, kind: true },
    }),
  ]);

  const numbered = numberSources(sources.docs);
  const allowedUrls = allowedUrlsOf([numbered.text, sources.note], sources.channels);
  const videos = allowedVideos(sources.channels, allowedUrls);

  const assets: BuildAssetLine[] = [];
  const assetMap = new Map<string, BlueprintAsset>();
  for (const r of rows) {
    assets.push({ id: r.id, name: r.name, alt: r.alt ?? "", width: r.width, height: r.height, kind: r.kind === "LOGO" ? "LOGO" : "IMAGE" });
    const a: BlueprintAsset = { id: r.id };
    if (r.alt) a.alt = r.alt;
    if (typeof r.width === "number") a.width = r.width;
    if (typeof r.height === "number") a.height = r.height;
    assetMap.set(r.id, a);
  }

  return {
    sources, profile, numbered, allowedUrls, videos,
    channelKinds: availableChannelKinds(sources.channels),
    contact: contactText(sources.channels),
    assets, assetMap,
    figma: joinFigma(sources.figma),
  };
}

/** True when there is something to build a site from: a document, a Figma file, a note, a page image, a brief or a profile summary. */
export function hasMaterial(ctx: BuildContext, brief: string | null): boolean {
  return (
    ctx.numbered.text.trim().length > 0 ||
    ctx.figma.length > 0 ||
    ctx.sources.note.trim().length > 0 ||
    ctx.sources.images.length > 0 ||
    (brief ?? "").trim().length > 0 ||
    ctx.profile.businessSummary.trim().length > 0
  );
}

const RAW_OK: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/webp"]);

/**
 * A small JPEG of one asset as a data URL, or null when the file cannot be shown to the model. When the image
 * library is not available the original file is used, but only when it is already small.
 */
async function thumbnail(orgId: string, id: string): Promise<string | null> {
  const file = await readAsset(orgId, id);
  if (!file || file.mimeType === "image/svg+xml") return null;
  try {
    const sharp = (await import("sharp")).default;
    const edge = BUILD_IMAGE_LIMITS.thumbEdge;
    const out = await sharp(file.data).rotate().resize(edge, edge, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer();
    return `data:image/jpeg;base64,${out.toString("base64")}`;
  } catch {
    if (!RAW_OK.has(file.mimeType) || file.data.length > BUILD_IMAGE_LIMITS.rawBytes) return null;
    return `data:${file.mimeType};base64,${file.data.toString("base64")}`;
  }
}

export interface AttachedImages {
  images: string[];
  /** One line per image, in the same order, telling the model what it is looking at. */
  labels: string[];
}

/**
 * The pictures for one build call: the page-design slices first, then small copies of the listed assets, up to
 * the limit of one call. An asset that cannot be read is left out.
 */
export async function attachImages(orgId: string, ctx: BuildContext, assetIds: readonly string[]): Promise<AttachedImages> {
  const images: string[] = [];
  const labels: string[] = [];
  const slices = ctx.sources.images.filter((s) => s.length <= IMAGE_LIMITS.dataUrlChars).slice(0, BUILD_IMAGE_LIMITS.slices);
  slices.forEach((s, i) => {
    images.push(s);
    labels.push(`part ${i + 1} of ${slices.length} of the page design the owner supplied, top to bottom`);
  });

  const seen = new Set<string>();
  for (const id of assetIds) {
    if (images.length >= BUILD_IMAGE_LIMITS.total) break;
    if (seen.has(id)) continue;
    seen.add(id);
    const line = ctx.assets.find((a) => a.id === id);
    if (!line) continue;
    const url = await thumbnail(orgId, id);
    if (!url) continue;
    images.push(url);
    labels.push(`asset ${id}: ${line.name}`);
  }
  return { images, labels };
}
