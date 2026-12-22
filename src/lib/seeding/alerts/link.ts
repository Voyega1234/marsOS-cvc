/**
 * Seeding > Google Alerts: what a found page is as a Seeding post. Pure (no database, no network).
 *
 * A page and a post are matched by the post key of Seeding, so a page that a keyword search already saved is the same
 * post, whatever the spelling of its address.
 */
import { classifyUrl, commentHintOf, isGoogleGoto, type Classified } from "../classify";
import { SdError } from "../util";
import { ALERT_ITEMS_ON_PAGE } from "./types";

const MAX_TITLE = 500;
const MAX_DESCRIPTION = 2000;
const MAX_NOTE_TERM = 120;

/** Null when the link names no real page: not http(s), or a Google redirect that was never resolved. */
export function classifyAlertUrl(url: string): Classified | null {
  if (isGoogleGoto(url)) return null;
  return classifyUrl(url);
}

export interface AlertPostData {
  postKey: string;
  url: string;
  platform: string;
  kind: string;
  answerable: boolean;
  title: string;
  description: string | null;
  domain: string;
  commentHint: number | null;
  note: string;
}

function cut(v: string, max: number): string {
  const chars = Array.from(v);
  return chars.length > max ? chars.slice(0, max).join("") : v;
}

/** The note a post gets when it comes from Google Alerts, so the team sees in Seeding where it is from. */
export function alertNote(term: string): string {
  const t = cut(term.trim(), MAX_NOTE_TERM);
  return t ? `จาก Google Alerts (คำ: ${t})` : "จาก Google Alerts";
}

/** The row to save in Seeding for one found page. Null when the page cannot be a post. */
export function alertPostData(item: { url: string; title: string; snippet: string | null; term: string }): AlertPostData | null {
  const url = String(item.url ?? "").trim();
  const c = classifyAlertUrl(url);
  if (!c) return null;
  const title = cut((item.title ?? "").trim(), MAX_TITLE) || url;
  const snippet = (item.snippet ?? "").trim();
  return {
    postKey: c.postKey,
    url,
    platform: c.platform,
    kind: c.kind,
    answerable: c.answerable,
    title,
    description: snippet ? cut(snippet, MAX_DESCRIPTION) : null,
    domain: c.domain,
    commentHint: commentHintOf(item.title, item.snippet),
    note: alertNote(item.term),
  };
}

/** The item ids of a request: strings, no duplicates, at most one page of items. */
export function parsePromoteIds(body: Record<string, unknown>): string[] {
  const raw = Array.isArray(body.itemIds) ? body.itemIds : [];
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const v of raw) {
    if (typeof v !== "string") continue;
    const id = v.trim();
    if (!id || id.length > 100 || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  if (!ids.length) throw new SdError("กรุณาเลือกรายการอย่างน้อย 1 รายการ", 400);
  if (ids.length > ALERT_ITEMS_ON_PAGE) throw new SdError(`ส่งได้ครั้งละไม่เกิน ${ALERT_ITEMS_ON_PAGE} รายการ`, 400);
  return ids;
}
