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

/** "ready" = the team chose the reply (and its picture); only then may the export show them. */
export const WORK_STATUSES = ["todo", "doing", "ready", "done", "skip"] as const;
export type WorkStatus = (typeof WORK_STATUSES)[number];
export const WORK_STATUS_LABEL: Record<WorkStatus, string> = {
  todo: "ยังไม่ทำ",
  doing: "กำลังทำ",
  ready: "พร้อมตอบ",
  done: "ตอบแล้ว",
  skip: "ข้าม",
};

export const MAX_KEYWORDS_PER_REQUEST = 10;
export const MAX_KEYWORD_LENGTH = 200;
export const MAX_COMPETITORS = 30;

/** Billed price of one depth-100 search, measured on 2026-12-21. A depth-50 search never costs more. */
export const SEARCH_MAX_USD = 0.0175;

/** Platforms whose comments can be read. Pantip is read directly and free; the others go through Apify. */
export const READABLE_PLATFORMS = ["pantip", "facebook", "tiktok", "youtube", "lemon8", "reddit", "instagram"] as const satisfies readonly Platform[];
export type ReadablePlatform = (typeof READABLE_PLATFORMS)[number];
export function canReadComments(p: Platform): p is ReadablePlatform {
  return (READABLE_PLATFORMS as readonly string[]).includes(p);
}

/** Posts of one platform read by one request. */
export const COMMENT_BATCH = 10;
export const COMMENTS_PER_POST = [30, 50, 100] as const;
export const DEFAULT_COMMENTS_PER_POST = 50;

/**
 * Highest list price in USD on any Apify plan, read from the scrapers' pricing on 2026-12-21, so a quote is a ceiling.
 * perPost is a price for each post whatever its comments; perRun a price for each request.
 */
export const COMMENT_PRICE: Record<ReadablePlatform, { perComment: number; perPost: number; perRun: number }> = {
  pantip: { perComment: 0, perPost: 0, perRun: 0 },
  facebook: { perComment: 0.0006, perPost: 0, perRun: 0.00005 },
  tiktok: { perComment: 0.00125, perPost: 0, perRun: 0 },
  youtube: { perComment: 0.002, perPost: 0, perRun: 0 },
  lemon8: { perComment: 0, perPost: 0.002, perRun: 0.03 },
  reddit: { perComment: 0.00149, perPost: 0.00149, perRun: 0 },
  instagram: { perComment: 0.0026, perPost: 0, perRun: 0 },
};

/** The most that reading `posts` posts of one platform can cost. */
export function commentQuoteUsd(platform: ReadablePlatform, posts: number, perPost: number): number {
  if (posts <= 0) return 0;
  const p = COMMENT_PRICE[platform];
  return Math.ceil(posts / COMMENT_BATCH) * p.perRun + posts * (p.perPost + perPost * p.perComment);
}

/** Rough cost of one recommended reply and one picture, shown before the click. */
export const REPLY_EST_USD = 0.03;
export const IMAGE_EST_USD = 0.05;

export type JobStatus = "none" | "running" | "done" | "failed";

export interface ScoreWeights {
  rank: number;
  comments: number;
  competitor: number;
}
export const DEFAULT_WEIGHTS: ScoreWeights = { rank: 40, comments: 30, competitor: 30 };

export const MAX_BRAND_INFO = 4000;
export const MAX_FINAL_REPLY = 5000;
export const MAX_IMAGE_IDEA = 600;
/** Text on a picture stays short: the model draws long or small Thai text wrong. */
export const MAX_IMAGE_TEXT = 60;

export const IMAGE_STYLES = ["phone", "phone_text", "artwork", "artwork_text"] as const;
export type ImageStyle = (typeof IMAGE_STYLES)[number];
export const DEFAULT_IMAGE_STYLE: ImageStyle = "phone";
export const IMAGE_STYLE_INFO: Record<ImageStyle, { label: string; hint: string; hasText: boolean }> = {
  phone: { label: "ถ่ายจากมือถือ", hint: "รูปถ่ายธรรมดา ไม่มีตัวหนังสือ", hasText: false },
  phone_text: { label: "มือถือ + ข้อความ", hint: "เหมือนถ่ายจากมือถือแล้วพิมพ์ข้อความทับ", hasText: true },
  artwork: { label: "Artwork", hint: "ภาพกราฟิกวาดขึ้น ไม่มีตัวหนังสือ", hasText: false },
  artwork_text: { label: "Artwork + ข้อความ", hint: "งานออกแบบมีหัวข้อใหญ่สั้น ๆ", hasText: true },
};

/**
 * Why a mention looks like seeding:
 * promo  = the comment also sells (link, LINE, "ทักแชท", phone, discount code)
 * repeat = the same person names the brand more than once in this post
 * cross  = the same person names the brand in another post of the project
 */
export type SeedingSignal = "promo" | "repeat" | "cross";
export const SEEDING_SIGNAL_LABEL: Record<SeedingSignal, string> = {
  promo: "มีลิงก์หรือช่องทางขาย",
  repeat: "คนเดิมพูดถึงซ้ำในโพสต์นี้",
  cross: "คนเดิมพูดถึงในโพสต์อื่นด้วย",
};

export interface MentionEntry {
  name: string;
  /** Comments that name it. */
  count: number;
  /** Different people who name it. */
  people: number;
  /** Named in the title or text of the post itself. */
  inPost: boolean;
  /** Empty = nothing that looks like seeding. */
  signals: SeedingSignal[];
  sample: string | null;
}

export interface MentionSummary {
  competitors: MentionEntry[];
  own: MentionEntry | null;
}

export type ReplyTone = "friend" | "helpful" | "option" | "brand";
export const REPLY_TONE_LABEL: Record<ReplyTone, string> = {
  friend: "เป็นกันเอง เหมือนเพื่อนคุยกัน",
  helpful: "ให้ข้อมูล ไม่เอ่ยแบรนด์",
  option: "เสนอแบรนด์เป็นทางเลือก",
  brand: "ตอบในนามแบรนด์",
};

/** What the team has to know before posting a link on a platform. */
export const LINK_NOTE: Partial<Record<Platform, string>> = {
  pantip: "Pantip ลบโพสต์ที่เป็นโฆษณาหรือแปะลิงก์ขายได้ อ่านกติกาห้องก่อน และตอบคำถามให้ครบก่อนแนบลิงก์",
  facebook: "ถ้าเป็นกลุ่ม แอดมินอาจต้องอนุมัติหรือห้ามแปะลิงก์ อ่านกฎกลุ่มก่อน",
  reddit: "หลาย subreddit ลบลิงก์โปรโมต อ่านกฎก่อนโพสต์",
  instagram: "ลิงก์ใน comment ของ Instagram กดไม่ได้ คนอ่านต้องพิมพ์เอง",
  tiktok: "ลิงก์ใน comment ของ TikTok กดไม่ได้ คนอ่านต้องพิมพ์เอง",
  youtube: "YouTube อาจกัก comment ที่มีลิงก์ไว้ตรวจ และลิงก์ใน comment ของ Shorts กดไม่ได้",
};

export interface ReplyVariant {
  tone: ReplyTone;
  text: string;
}

export interface ReplyAdvice {
  /** What the thread is about and what people still want to know. */
  summary: string;
  /** What competitors do in this thread. Empty when nothing. */
  competitorNote: string;
  approach: string;
  variants: ReplyVariant[];
  /** Index in variants. */
  recommended: number;
  imageIdea: string;
  cautions: string[];
  /** The page of our website put into the replies that name the brand. Missing in advice written without links. */
  link?: string | null;
  /** False when the reply was written without the comments. */
  usedComments: boolean;
  createdAt: string;
}

export interface CommentDTO {
  id: string;
  text: string;
  likes: number | null;
  isReply: boolean;
  postedAt: string | null;
  /** Names of competitors (and the own brand) in this comment. */
  mentions: string[];
  promo: boolean;
}

export interface Competitor {
  name: string;
  /** Other spellings people use in comments (Thai / English / short names). */
  aliases: string[];
}

/** A page of our own website that a reply may send readers to. */
export interface ProjectLink {
  url: string;
  /** What the page is about, so the best one can be picked for each post. */
  label: string;
}

export interface ProjectDTO {
  id: string;
  name: string;
  brandName: string | null;
  brandAliases: string[];
  brandInfo: string | null;
  competitors: Competitor[];
  weights: ScoreWeights;
  links: ProjectLink[];
  /** The stored logo, served by /api/seeding/images/{id}. */
  logoId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectListItem extends ProjectDTO {
  searchCount: number;
  /** Posts that can be answered. */
  answerableCount: number;
  /** Posts the team still has to work on. Skipped posts are not counted. */
  todoCount: number;
  /** Posts whose reply the team chose and that wait to be answered. */
  readyCount: number;
  doneCount: number;
  /** Posts that can be answered, per platform, biggest first. */
  platforms: { platform: Platform; count: number }[];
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
  /** True when this pull kept only hidden Google links, so the keyword has to be pulled again. */
  needsRepull: boolean;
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

  commentStatus: JobStatus;
  commentError: string | null;
  commentReadAt: string | null;
  /** Comments stored by the last read. */
  commentReadCount: number;
  /** Comments the post has in total, when the platform says so. */
  commentTotal: number | null;
  /** Different people in the comments read. */
  commenters: number | null;
  /** Before the comments are read this covers the title and description only. */
  mentions: MentionSummary;
  /** 0 to 100, higher = seed here first. */
  score: number;
  /** True while the comments have not been read, so the score rests on what Google shows. */
  scoreProvisional: boolean;

  replyStatus: JobStatus;
  replyError: string | null;
  /** The recommended text of the last reply run, used when finalReply is empty. */
  suggestedReply: string | null;
  finalReply: string | null;
  /** The page of our website that stands in the reply to use (finalReply, else suggestedReply). */
  replyLink: string | null;

  imageStatus: JobStatus;
  imageError: string | null;
  imageId: string | null;
}

export interface PostDetail {
  post: PostDTO;
  body: string | null;
  comments: CommentDTO[];
  reply: ReplyAdvice | null;
}

export interface ProjectDetail {
  project: ProjectDTO;
  searches: SearchDTO[];
  posts: PostDTO[];
  /** False when DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD are not set on this server. */
  providerReady: boolean;
  /** False when APIFY_TOKEN is not set: only Pantip can be read. */
  apifyReady: boolean;
  /** False when OPENROUTER_API_KEY is not set: no replies, no pictures. */
  aiReady: boolean;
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

/** Lemon8 posts: new posts the team publishes itself, written by the AI from one pulled keyword. */
export const DRAFT_STATUS_LABEL: Record<WorkStatus, string> = {
  todo: "ยังไม่ทำ",
  doing: "กำลังทำ",
  ready: "พร้อมโพสต์",
  done: "โพสต์แล้ว",
  skip: "ข้าม",
};
export const LEMON8_MAX_PER_KEYWORD = 10;
/** Pictures the AI plans per post, and pictures a post may hold in all (drawn or uploaded). */
export const LEMON8_MAX_PLANNED_IMAGES = 5;
export const LEMON8_MAX_IMAGES = 10;
/** One writer call per keyword; this is the share of one post. */
export const LEMON8_POST_EST_USD = 0.02;
export type Lemon8Mode = "count" | "percent";

/** Settings the team picks above the keyword form, kept in the browser per project. */
export interface Lemon8Setup {
  enabled: boolean;
  mode: Lemon8Mode;
  /** A number of posts (1 to 10) or a percentage (1 to 100) of the posts pulled for the keyword. */
  value: number;
  images: boolean;
  imageCount: number;
  imageText: boolean;
}
export const DEFAULT_LEMON8_SETUP: Lemon8Setup = { enabled: false, mode: "count", value: 3, images: true, imageCount: 1, imageText: true };

/** How many posts a keyword gets. Percent counts the answerable posts pulled for it; at least 1, at most 10. */
export function lemon8Count(mode: Lemon8Mode, value: number, pulled: number): number {
  const v = Number.isFinite(value) ? Math.round(value) : 0;
  const n = mode === "percent" ? Math.ceil((Math.min(Math.max(v, 1), 100) / 100) * Math.max(pulled, 0)) : v;
  return Math.min(Math.max(n, 1), LEMON8_MAX_PER_KEYWORD);
}

export interface DraftImagePlan {
  idea: string;
  text: string;
}

export interface DraftDTO {
  id: string;
  projectId: string;
  searchId: string | null;
  keyword: string;
  title: string;
  titleOptions: string[];
  body: string;
  hashtags: string[];
  imagePlan: DraftImagePlan[];
  /** First is the cover. */
  imageIds: string[];
  imageStatus: JobStatus;
  imageError: string | null;
  selected: boolean;
  workStatus: WorkStatus;
  assignee: string | null;
  note: string | null;
  costUsd: number;
  createdAt: string;
}

/** The whole post as the team pastes it into Lemon8: title, body, then hashtags. */
export function draftText(d: Pick<DraftDTO, "title" | "body" | "hashtags">): string {
  return [d.title, d.body, d.hashtags.join(" ")].map((s) => s.trim()).filter(Boolean).join("\n\n");
}
