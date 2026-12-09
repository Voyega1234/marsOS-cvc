/**
 * Website Builder project sources: what the owner hands the AI before it builds a site
 * (a Word document, a Figma export, a screenshot of a page, a free note, and the contact channels).
 * Shared types only. No server imports here, so tests and the browser can use it.
 */
import type { SampleScan } from "./sample-scan-logic";

export const SOURCE_KINDS = ["doc", "figma", "screenshot", "note", "channels"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export const SOURCE_LIMITS = {
  /** Largest file a source upload accepts. Vercel refuses request bodies above 4.5 MB. */
  fileBytes: 4 * 1024 * 1024,
  /** Largest text one stored source row may hold. */
  textChars: 60_000,
  /** Outline of a Word document, as sent to the model. */
  docChars: 40_000,
  /** Outline of a Figma export, as sent to the model. */
  figmaChars: 12_000,
  figmaNodes: 5_000,
  figmaDepth: 30,
  noteChars: 4_000,
  /** A tall screenshot is cut into at most this many slices. */
  screenshotSlices: 5,
} as const;

/* ---------- Word document, read with its structure kept ---------- */

export type DocBlock =
  | { t: "heading"; level: number; text: string }
  | { t: "para"; text: string }
  | { t: "list"; ordered: boolean; items: Array<{ level: number; text: string }> }
  | { t: "table"; rows: string[][] };

/** One part of the document: a heading and everything under it up to the next heading of the same or a higher level. */
export interface DocSection {
  /** "S1", "S2", ... in document order. The model points at a section by this reference. */
  ref: string;
  /** Empty for text that comes before the first heading. */
  heading: string;
  /** 1..6, or 0 for the part before the first heading. */
  level: number;
  blocks: DocBlock[];
}

export interface DocStructure {
  sections: DocSection[];
  blockCount: number;
  tableCount: number;
  /** True when the document was larger than the limits and the tail was left out. */
  truncated: boolean;
}

/* ---------- Figma export from a third-party plugin, reduced to an outline ---------- */

export interface FigmaOutline {
  /** One line per kept node, indented by depth. This is what the model reads. */
  text: string;
  nodeCount: number;
  /** Names of the top-level sections of the page, in order. */
  sections: string[];
  /** Most used colours and font families, most used first. Kept as data about the source design. */
  colors: string[];
  fonts: string[];
  truncated: boolean;
}

/* ---------- Contact channels and media links ---------- */

export interface ChannelLinks {
  /** Video links to embed on the site. Each one carries a video id. */
  youtube: string[];
  /** The brand's YouTube channel page. This is what a "youtube" contact button points at. */
  youtubeChannel: string;
  facebook: string;
  instagram: string;
  tiktok: string;
  line: string;
  phones: string[];
  emails: string[];
  address: string;
  mapUrl: string;
}

export const CHANNEL_LIMITS = { youtube: 6, phones: 3, emails: 3, addressChars: 300, urlChars: 500 } as const;

/** What a button or a contact block may point at. The model names a kind, the compiler fills in the stored link. */
export const CHANNEL_KINDS = ["facebook", "instagram", "tiktok", "line", "youtube", "phone", "email", "map"] as const;
export type ChannelKind = (typeof CHANNEL_KINDS)[number];

export const EMPTY_CHANNELS: ChannelLinks = {
  youtube: [],
  youtubeChannel: "",
  facebook: "",
  instagram: "",
  tiktok: "",
  line: "",
  phones: [],
  emails: [],
  address: "",
  mapUrl: "",
};

/** Limits of one stored screenshot source. The slices are kept as JPEG data URLs in the row itself. */
export const SCREENSHOT_LIMITS = { sliceChars: 700_000, totalChars: 3_000_000, perProject: 3 } as const;

/** Most file sources (doc and figma rows together) one project may hold. */
export const SOURCE_FILES_PER_PROJECT = 10;

/** Extra facts stored beside a source row. */
export interface SourceMeta {
  /** Number of slices of a screenshot source, and the size of the original picture in pixels. */
  imageCount?: number;
  width?: number;
  height?: number;
  /** What the AI read from a screenshot source: menu, colours and photo frames. Read it through readSampleScan. */
  scan?: SampleScan;
  blockCount?: number;
  tableCount?: number;
  nodeCount?: number;
  truncated?: boolean;
}

/** One source as the list shows it. The full text and the screenshot slices are never part of a list answer. */
export interface SourceDto {
  id: string;
  kind: SourceKind;
  name: string;
  sizeBytes: number;
  /** Length of the stored text. */
  chars: number;
  /** First 300 characters of the stored text. */
  preview: string;
  meta: SourceMeta;
  createdAt: string;
}

/** Answer of GET /api/website-builder/projects/[id]/sources. */
export interface SourcesAnswer {
  /** Rows of kind doc, figma and screenshot, newest first. */
  sources: SourceDto[];
  channels: ChannelLinks;
  note: string;
}

/** Everything the AI build reads from the stored sources of one project. */
export interface SourcesForAi {
  docs: Array<{ name: string; text: string }>;
  figma: Array<{ name: string; text: string }>;
  note: string;
  channels: ChannelLinks;
  /** Screenshot slices as data URLs, in reading order, oldest screenshot first. */
  images: string[];
}
