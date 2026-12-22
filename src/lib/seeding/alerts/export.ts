/**
 * Seeding > Google Alerts: the export table of the found pages, in the same columns as the Seeding export, so a file
 * from this page can go into the same sheet. Pure, safe in the browser.
 *
 * A page that is in Seeding already exports its real post (score, reply, status, note). A page that is not gets a row
 * with what Google Alerts knows about it: platform, title, link, the term that found it.
 */
import { KEYWORD_CELL, exportRows, guardCell } from "../csv";
import { PLATFORMS, type Platform, type PostDTO } from "../types";
import { alertNote } from "./note";
import type { AlertItemDTO } from "./types";

function platformOf(v: string): Platform {
  return (PLATFORMS as readonly string[]).includes(v) ? (v as Platform) : "web";
}

/** A found page drawn as a post that was never saved: nothing read, nothing written, no score. */
export function virtualPost(item: AlertItemDTO): PostDTO {
  return {
    id: `alert:${item.id}`,
    url: item.url,
    platform: platformOf(item.platform),
    kind: item.answerable ? "post" : "web",
    // Not answerable here on purpose: the score column stays empty for a page nobody scored.
    answerable: false,
    title: item.title || item.url,
    description: item.snippet,
    domain: item.domain,
    commentHint: null,
    selected: false,
    workStatus: "todo",
    assignee: null,
    note: alertNote(item.term),
    ranks: [],
    commentStatus: "none",
    commentError: null,
    commentReadAt: null,
    commentReadCount: 0,
    commentTotal: null,
    commenters: null,
    mentions: { competitors: [], own: null },
    score: 0,
    scoreProvisional: true,
    replyStatus: "none",
    replyError: null,
    suggestedReply: null,
    finalReply: null,
    replyLink: null,
    imageStatus: "none",
    imageError: null,
    imageId: null,
  };
}

/**
 * Header first, then one row per page. Two items that are the same Seeding post give one row.
 * A row without a keyword (the page was not found by a keyword search) shows the tracked term there.
 */
export function alertExportRows(items: AlertItemDTO[], postsById: ReadonlyMap<string, PostDTO>, origin: string): string[][] {
  const posts: PostDTO[] = [];
  const terms: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const linked = item.postId ? postsById.get(item.postId) : undefined;
    const post = linked ?? virtualPost(item);
    if (seen.has(post.id)) continue;
    seen.add(post.id);
    posts.push(post);
    terms.push(item.term);
  }
  const rows = exportRows(posts, origin);
  for (let i = 0; i < posts.length; i++) {
    const row = rows[i + 1];
    if (row && !row[KEYWORD_CELL]) row[KEYWORD_CELL] = guardCell(terms[i]);
  }
  return rows;
}
