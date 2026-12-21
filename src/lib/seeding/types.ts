/**
 * Seeding: constants and the JSON shapes shared by the API routes and the screens. Pure, safe in the browser.
 */

export const PLATFORMS = ["pantip", "facebook", "tiktok", "youtube", "lemon8", "reddit", "instagram", "x", "threads", "web"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const PLATFORM_LABEL: Record<Platform, string> = {
  pantip: "Pantip",
  facebook: "Facebook",
  tiktok: "TikTok",
  youtube: "YouTube",
  lemon8: "Lemon8",
  reddit: "Reddit",
  instagram: "Instagram",
  x: "X",
  threads: "Threads",
  web: "เว็บไซต์ทั่วไป",
};

/**
 * post       = one post, thread or video: a comment can be left there
 * collection = a topic, tag, profile or search page of a social site: nothing to answer on the page itself
 * web        = an ordinary website
 */
export type PostKind = "post" | "collection" | "web";

export const DEPTHS = [50, 100] as const;
export type Depth = (typeof DEPTHS)[number];

export const LANGUAGES = ["th", "en"] as const;
export type SearchLanguage = (typeof LANGUAGES)[number];

export type SearchStatus = "queued" | "running" | "done" | "failed";

export const WORK_STATUSES = ["todo", "doing", "done", "skip"] as const;
export type WorkStatus = (typeof WORK_STATUSES)[number];
export const WORK_STATUS_LABEL: Record<WorkStatus, string> = {
  todo: "ยังไม่ทำ",
  doing: "กำลังทำ",
  done: "ตอบแล้ว",
  skip: "ข้าม",
};

export const MAX_KEYWORDS_PER_REQUEST = 10;
export const MAX_KEYWORD_LENGTH = 200;
export const MAX_COMPETITORS = 30;

/** Billed price of one depth-100 search, measured on 2026-12-21. A depth-50 search never costs more. */
export const SEARCH_MAX_USD = 0.0175;

export interface Competitor {
  name: string;
  /** Other spellings people use in comments (Thai / English / short names). */
  aliases: string[];
}

export interface ProjectDTO {
  id: string;
  name: string;
  brandName: string | null;
  competitors: Competitor[];
  createdAt: string;
  updatedAt: string;
}

export interface ProjectListItem extends ProjectDTO {
  searchCount: number;
  /** Posts that can be answered. */
  answerableCount: number;
  selectedCount: number;
  doneCount: number;
}

export interface SearchDTO {
  id: string;
  keyword: string;
  language: SearchLanguage;
  depth: Depth;
  status: SearchStatus;
  error: string | null;
  organicCount: number;
  answerableCount: number;
  costUsd: number;
  createdAt: string;
  finishedAt: string | null;
}

export interface PostRank {
  searchId: string;
  keyword: string;
  rank: number;
}

export interface PostDTO {
  id: string;
  url: string;
  platform: Platform;
  kind: PostKind;
  answerable: boolean;
  title: string;
  description: string | null;
  domain: string;
  /** Comment count Google shows in the result ("20+ comments"). A hint only; null when Google shows none. */
  commentHint: number | null;
  selected: boolean;
  workStatus: WorkStatus;
  assignee: string | null;
  note: string | null;
  /** Newest rank per keyword, best rank first. */
  ranks: PostRank[];
}

export interface ProjectDetail {
  project: ProjectDTO;
  searches: SearchDTO[];
  posts: PostDTO[];
  /** False when DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD are not set on this server. */
  providerReady: boolean;
}

/** One organic result, already classified. */
export interface SerpHit {
  rank: number;
  url: string;
  /** Same key = same post, whatever the URL variant. */
  postKey: string;
  platform: Platform;
  kind: PostKind;
  answerable: boolean;
  title: string;
  description: string | null;
  domain: string;
  commentHint: number | null;
}
