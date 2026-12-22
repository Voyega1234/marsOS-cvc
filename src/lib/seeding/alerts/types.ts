/**
 * Seeding > Google Alerts: constants and the JSON shapes shared by the API routes and the screen. Pure, safe in the browser.
 *
 * One project keeps a list of terms. Pages that are new to the project come from two places:
 *   - the scheduled round (working days): reads the Google Alerts RSS link of each term. Free. A term without a link is
 *     not in this round.
 *   - a scan: Google News and Google web search through DataForSEO (paid, logged in AI Cost). It runs once when a term is
 *     added and again only when a person presses "scan again" (owner's rule, 2026-12-22). A scan also reads the feed.
 */

import type { PostDTO, ProjectDTO } from "../types";

/** brand = a brand name, searched as an exact phrase. keyword = a search phrase. url = a domain, to find pages elsewhere that mention it. */
export const ALERT_KINDS = ["brand", "keyword", "url"] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

export const ALERT_KIND_LABEL: Record<AlertKind, string> = {
  brand: "แบรนด์",
  keyword: "Keyword",
  url: "URL / เว็บไซต์",
};

/** news = Google News, web = Google web search of the past week, rss = the team's own Google Alerts feed. */
export const ALERT_SOURCES = ["news", "web", "rss"] as const;
export type AlertSource = (typeof ALERT_SOURCES)[number];

export const ALERT_SOURCE_LABEL: Record<AlertSource, string> = {
  news: "Google News",
  web: "Google Search",
  rss: "Google Alerts (RSS)",
};

export const MAX_ALERTS_PER_PROJECT = 20;
export const MAX_ALERT_TERM_LENGTH = 200;
/** Results asked for in one paid search. */
export const ALERT_DEPTH = 20;
/** The highest price of one Google News search at ALERT_DEPTH (DataForSEO list price, 2 pages of 10). The billed price is what gets logged. */
export const ALERT_NEWS_MAX_USD = 0.004;
/** The highest price of one Google web search at ALERT_DEPTH (DataForSEO list price, 2 pages of 10). The billed price is what gets logged. */
export const ALERT_WEB_MAX_USD = 0.006;
/** Only pages published or first found within this many days count as new. */
export const ALERT_WINDOW_DAYS = 7;
/** Items the page loads. */
export const ALERT_ITEMS_ON_PAGE = 300;
/** Items written into one Slack message; the rest is a count with a link to the page. */
export const ALERT_ITEMS_IN_DIGEST = 20;
/** Hours of the day (Asia/Bangkok) the daily round may start at. */
export const ALERT_SEND_HOURS = [6, 7, 8, 9, 10, 12, 15, 18] as const;
export const ALERT_DEFAULT_SEND_HOUR = 8;

/** The only links accepted as a Google Alerts feed. */
export const ALERT_FEED_PREFIX = "https://www.google.com/alerts/feeds/";

export interface AlertDTO {
  id: string;
  term: string;
  kind: AlertKind;
  /** The Google Alerts RSS link the scheduled round reads, or null = the term is only looked at by a scan. */
  feedUrl: string | null;
  active: boolean;
  /** The search text of this term: what a scan sends to Google, and what to type when creating the alert at google.com/alerts. */
  query: string;
  lastCheckedAt: string | null;
  lastError: string | null;
  /** New pages the last check found. */
  lastNewCount: number;
  /** Everything this term has cost so far. */
  costUsd: number;
  /** A check of this term is running right now. */
  checking: boolean;
  itemCount: number;
  createdAt: string;
}

export interface AlertItemDTO {
  id: string;
  alertId: string;
  term: string;
  kind: AlertKind;
  source: AlertSource;
  url: string;
  title: string;
  snippet: string | null;
  domain: string;
  /** A Seeding platform key (pantip, facebook, ...) or "web". */
  platform: string;
  publishedAt: string | null;
  firstSeenAt: string;
  /** The page's title or snippet names the project's own brand. */
  brandHit: boolean;
  /** Brand and competitor names found in the title or snippet. */
  names: string[];
  /** Already sent in a daily Slack summary. */
  sent: boolean;
  /** The Seeding post of this page, when it was sent to Seeding (or the search found the same page). */
  postId: string | null;
  /** The page is one post with comments (a Pantip topic, a Facebook post, ...), so it can be answered. */
  answerable: boolean;
  /** False when the link names no real page (a hidden Google link), so it cannot become a Seeding post. */
  canPromote: boolean;
}

export interface AlertSettingsDTO {
  /** The scheduled round is on: on working days the Google Alerts feeds are read once and the summary is sent. It never pays for a search. */
  dailyEnabled: boolean;
  /** Hour of the day in Asia/Bangkok. */
  sendHour: number;
  useNews: boolean;
  useWeb: boolean;
  slackChannelId: string | null;
  slackChannelName: string | null;
  lastDigestAt: string | null;
  lastDigestError: string | null;
}

export interface AlertSuggestion {
  term: string;
  kind: AlertKind;
  /** Where the suggestion comes from, in Thai, e.g. "ชื่อแบรนด์ของโปรเจกต์". */
  from: string;
}

export interface AlertsPage {
  project: { id: string; name: string; brandName: string | null; archived: boolean };
  /** The whole Seeding project (brand, competitors, our links): the comment and reply screens need it. */
  seeding: ProjectDTO;
  alerts: AlertDTO[];
  settings: AlertSettingsDTO;
  items: AlertItemDTO[];
  /** The Seeding posts that items of this page were sent to, found through AlertItemDTO.postId. */
  posts: PostDTO[];
  /** False when APIFY_TOKEN is not set: only Pantip comments can be read. */
  apifyReady: boolean;
  /** False when OPENROUTER_API_KEY is not set: no recommended replies. */
  aiReady: boolean;
  /** Items of the project in total (the page shows the newest ALERT_ITEMS_ON_PAGE). */
  itemTotal: number;
  /** Terms taken from the project's own data that are not in the list yet. */
  suggestions: AlertSuggestion[];
  /** DataForSEO is configured, so terms without an RSS link can be searched. */
  canSearch: boolean;
  /** A Slack bot token is saved for the organization. */
  slackReady: boolean;
  /** The highest cost of scanning every active term once with the current settings, in USD. The scheduled round costs nothing. */
  scanMaxUsd: number;
}

/** What "send to Seeding" did. Sending is free: it only saves the page as a post of the project. */
export interface AlertPromoteResult {
  /** Posts that were created now. */
  created: number;
  /** Pages that were in Seeding already; those posts are left as they are. */
  existing: number;
  /** Items left out: not found, or a link that names no real page. */
  skipped: number;
  /** Which post each item is now. */
  links: { itemId: string; postId: string }[];
  posts: PostDTO[];
}

export interface AlertAddResult {
  added: number;
  /** Ids of the terms that were added, for their first scan. */
  addedIds: string[];
  skipped: { term: string; reason: string }[];
}

export interface AlertRunResult {
  checked: number;
  failed: number;
  newItems: number;
  costUsd: number;
  /** Terms left out because another check of them is still running. */
  busy: number;
  /** Terms not started because the request was running out of time. Checking again picks them up. */
  skipped: number;
}

export interface AlertSendResult {
  sent: boolean;
  items: number;
  /** Thai reason when nothing was sent. */
  reason: string | null;
}

export interface SlackChannelOption {
  id: string;
  name: string;
  isPrivate: boolean;
  isMember: boolean;
}

/** The highest cost of one scan of one term. */
export function alertCheckMaxUsd(s: Pick<AlertSettingsDTO, "useNews" | "useWeb">): number {
  return (s.useNews ? ALERT_NEWS_MAX_USD : 0) + (s.useWeb ? ALERT_WEB_MAX_USD : 0);
}
