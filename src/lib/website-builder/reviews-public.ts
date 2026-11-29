/**
 * Public side of the client review: the secret-link preview pages, the comments page and the two form handlers.
 * No session, no cookies: everything is reached through the token and reads ONLY the stored snapshot and the frozen
 * page versions (never live pages). Every string from the database is HTML-escaped before it enters markup.
 * No import from @/lib/auth, so tests can call it directly.
 */
import { prisma } from "@/lib/prisma";
import { WbError } from "./util";
import {
  addClientComment, listComments, loadPreviewPage, previewAllowsAsset, submitApproval,
  type ResolvedPreview, resolvePreviewToken,
} from "./reviews-server";
import type { CommentDto, ReviewSnapshot } from "./reviews-types";
import { resolveDesignSystem } from "./design-system-resolve";
import type { DesignOverrides, DesignTokens } from "./design-library-types";
import { renderPageHtml } from "./render/page";
import type { RenderContext } from "./render/document";

/**
 * The site-wide header on /share/* forbids form posts (`form-action 'none'`). The owner must approve one rule
 * change in next.config.mjs before this can be switched on. Until then the client page is read-only and staff
 * record comments and approvals on the client's behalf.
 */
export const CLIENT_FORMS_ENABLED = false;

export function publicCsp(): string {
  return [
    "default-src 'none'",
    "img-src 'self' data:",
    "style-src 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com",
    "font-src https://fonts.gstatic.com https://cdnjs.cloudflare.com",
    "script-src 'none'",
    "connect-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    CLIENT_FORMS_ENABLED ? "form-action 'self'" : "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function publicHeaders(contentType: string): Record<string, string> {
  return {
    "Content-Type": contentType,
    "Content-Security-Policy": publicCsp(),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow, noimageindex",
    "Referrer-Policy": "no-referrer",
  };
}

const NOT_FOUND_HTML =
  '<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<meta name="robots" content="noindex, nofollow"><title>ไม่พบหน้านี้</title>' +
  "<style>body{margin:0;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;background:#f5f5f4;color:#1c1917;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px;box-sizing:border-box}" +
  "p{max-width:420px;text-align:center;font-size:18px;line-height:1.6}</style></head><body>" +
  "<p>ลิงก์นี้ใช้ไม่ได้หรือหมดอายุแล้ว กรุณาติดต่อผู้ดูแลโปรเจกต์ของคุณ</p></body></html>";

/** The one answer for every failure: same body, whatever the reason. */
export function notFoundResponse(): Response {
  return new Response(NOT_FOUND_HTML, { status: 404, headers: publicHeaders("text/html; charset=utf-8") });
}

const esc = (s: unknown): string =>
  String(s === null || s === undefined ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const pad2 = (n: number) => (n < 10 ? "0" : "") + n;

/** dd/mm/yyyy (Buddhist year) in Bangkok time, so the text does not depend on the server's locale or zone. */
function thaiDate(value: Date | string): string {
  const d = value instanceof Date ? value : new Date(value);
  if (isNaN(d.getTime())) return "";
  const b = new Date(d.getTime() + 7 * 60 * 60 * 1000);
  return pad2(b.getUTCDate()) + "/" + pad2(b.getUTCMonth() + 1) + "/" + (b.getUTCFullYear() + 543);
}

function pageHref(token: string, snapshot: ReviewSnapshot, pageId: string): string {
  const home = homeEntry(snapshot);
  return home && home.pageId === pageId ? "/share/wb/" + token : "/share/wb/" + token + "/p/" + pageId;
}

function homeEntry(snapshot: ReviewSnapshot) {
  return snapshot.pages.find((p) => p.isHome) || snapshot.pages[0] || null;
}

// ---------- render context ----------

export async function publicRenderContext(token: string, resolved: ResolvedPreview): Promise<RenderContext> {
  const snap = resolved.snapshot;
  const ds = resolveDesignSystem(snap.designSystem.tokens as DesignTokens, snap.designSystem.overrides as DesignOverrides);
  const ids = snap.assetIds.filter((id) => typeof id === "string");
  const rows = ids.length === 0
    ? []
    : await prisma.wbAsset.findMany({
      where: { organizationId: resolved.preview.organizationId, id: { in: ids } },
      select: { id: true, alt: true, width: true, height: true },
    });
  const assets = new Map(rows.map((a) => [a.id, a]));
  const pageIds = new Set(snap.pages.map((p) => p.pageId));
  return {
    ds,
    mode: "view",
    assetUrl(assetId) {
      if (!previewAllowsAsset(resolved, assetId)) return undefined;
      const a = assets.get(assetId);
      if (!a) return undefined;
      return {
        url: "/share/wb/" + token + "/a/" + a.id,
        alt: a.alt ?? undefined,
        width: a.width ?? undefined,
        height: a.height ?? undefined,
      };
    },
    linkUrl(pageId) {
      return pageIds.has(pageId) ? pageHref(token, snap, pageId) : undefined;
    },
  };
}

// ---------- review bar ----------

const BAR_CSS =
  ".wbr-bar{all:initial;display:block;box-sizing:border-box;width:100%;background:#1f2937;color:#f3f4f6;" +
  "font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:14px;line-height:1.5;padding:10px 16px}" +
  ".wbr-bar *{box-sizing:border-box}" +
  ".wbr-bar .wbr-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px}" +
  ".wbr-bar .wbr-name{font-weight:700;color:#ffffff}" +
  ".wbr-bar .wbr-state{color:#e5e7eb}" +
  ".wbr-bar .wbr-nav{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}" +
  ".wbr-bar .wbr-link{display:inline-block;padding:2px 10px;border-radius:999px;background:#374151;color:#f9fafb;text-decoration:none;font-size:13px}" +
  ".wbr-bar .wbr-link.wbr-current{background:#f9fafb;color:#111827;font-weight:700}" +
  ".wbr-bar .wbr-comments{color:#fcd34d;text-decoration:underline}";

function stateText(resolved: ResolvedPreview): string {
  const d = resolved.decision;
  if (d && d.decision === "APPROVED") return "อนุมัติแล้ว โดย " + d.approverName + " เมื่อ " + thaiDate(d.createdAt);
  if (d && d.decision === "CHANGES_REQUESTED") return "ขอแก้ไข โดย " + d.approverName + " เมื่อ " + thaiDate(d.createdAt);
  return "รออนุมัติ";
}

function reviewBar(token: string, resolved: ResolvedPreview, currentId: string): string {
  const snap = resolved.snapshot;
  const links = snap.pages
    .map((p) => {
      const cur = p.pageId === currentId;
      return '<a class="wbr-link' + (cur ? " wbr-current" : "") + '" href="' + esc(pageHref(token, snap, p.pageId)) + '"' +
        (cur ? ' aria-current="page"' : "") + ">" + esc(p.title) + "</a>";
    })
    .join("");
  return (
    '<div class="wbr-bar" role="navigation" aria-label="ตรวจงาน"><div class="wbr-row">' +
    '<span class="wbr-name">' + esc(snap.project.name) + "</span>" +
    '<span class="wbr-state">' + esc(stateText(resolved)) + "</span>" +
    '<span class="wbr-state">ลิงก์หมดอายุ ' + esc(thaiDate(resolved.preview.expiresAt)) + "</span>" +
    '<a class="wbr-link wbr-comments" href="' + esc("/share/wb/" + token + "/comments") + '">ความคิดเห็น</a>' +
    '</div><div class="wbr-nav">' + links + "</div></div>"
  );
}

/** The page as the client sees it, or null when the page is not in the snapshot or its frozen version is damaged. */
export async function renderPublicPage(token: string, resolved: ResolvedPreview, pageId: string | null): Promise<string | null> {
  const entry = pageId === null ? homeEntry(resolved.snapshot) : resolved.snapshot.pages.find((p) => p.pageId === pageId) || null;
  if (!entry) return null;
  const content = await loadPreviewPage(resolved, entry.pageId);
  if (!content) return null;
  const ctx = await publicRenderContext(token, resolved);
  const html = renderPageHtml(content.doc, ctx, {
    title: content.seoTitle || content.title,
    lang: resolved.snapshot.project.language === "en" ? "en" : "th",
    noindex: true,
  });
  const headEnd = html.indexOf("</head>");
  if (headEnd < 0) return null;
  const bodyStart = html.indexOf("<body", headEnd);
  if (bodyStart < 0) return null;
  const bodyTagEnd = html.indexOf(">", bodyStart);
  if (bodyTagEnd < 0) return null;
  return (
    html.slice(0, headEnd) + "<style>" + BAR_CSS + "</style>" +
    html.slice(headEnd, bodyTagEnd + 1) + reviewBar(token, resolved, entry.pageId) + html.slice(bodyTagEnd + 1)
  );
}

// ---------- comments page ----------

const COMMENTS_CSS =
  "body{margin:0;background:#f5f5f4;color:#1c1917;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:16px;line-height:1.6}" +
  ".wrap{max-width:760px;margin:0 auto;padding:24px 16px 64px}" +
  "h1{font-size:22px;margin:0 0 4px}h2{font-size:18px;margin:28px 0 8px}" +
  ".back{display:inline-block;margin-bottom:12px;color:#1d4ed8}" +
  ".note{background:#fffbeb;border:1px solid #fcd34d;border-radius:8px;padding:12px 14px;margin:16px 0}" +
  ".done{background:#ecfdf5;border:1px solid #6ee7b7;border-radius:8px;padding:12px 14px;margin:16px 0}" +
  ".c{background:#fff;border:1px solid #e7e5e4;border-radius:8px;padding:12px 14px;margin:10px 0}" +
  ".c.reply{margin-left:28px}" +
  ".meta{font-size:13px;color:#57534e;margin-bottom:4px}" +
  ".tag{display:inline-block;font-size:12px;padding:0 8px;border-radius:999px;background:#e7e5e4;margin-left:6px}" +
  ".tag.ok{background:#d1fae5}" +
  ".empty{color:#57534e}" +
  "form{background:#fff;border:1px solid #e7e5e4;border-radius:8px;padding:14px;margin:12px 0}" +
  "label{display:block;margin:8px 0 2px;font-size:14px}" +
  "input,textarea,select{width:100%;box-sizing:border-box;font:inherit;padding:6px 8px;border:1px solid #a8a29e;border-radius:6px}" +
  "button{font:inherit;margin:12px 8px 0 0;padding:6px 16px;border-radius:6px;border:1px solid #57534e;background:#fff;cursor:pointer}";

function commentHtml(c: CommentDto, titleOf: (pageId: string | null) => string, reply: boolean): string {
  const who = c.authorType === "CLIENT" ? "ลูกค้า" : "ทีมงาน";
  const pageTitle = titleOf(c.pageId);
  return (
    '<div class="c' + (reply ? " reply" : "") + '"><div class="meta">' +
    esc(c.authorName) + ' <span class="tag">' + who + "</span>" +
    (c.status === "RESOLVED" ? ' <span class="tag ok">แก้แล้ว</span>' : "") +
    " · " + esc(thaiDate(c.createdAt)) + (pageTitle ? " · " + esc(pageTitle) : "") +
    "</div><div>" + esc(c.body).replace(/\r\n|\r|\n/g, "<br>") + "</div></div>"
  );
}

export async function renderCommentsPage(token: string, resolved: ResolvedPreview, done?: string | null): Promise<string> {
  const snap = resolved.snapshot;
  const all = (await listComments(resolved.preview.organizationId, resolved.preview.projectId, "ALL"))
    .filter((c) => c.previewId === resolved.preview.id);
  const titleOf = (pageId: string | null) => {
    const p = pageId ? snap.pages.find((x) => x.pageId === pageId) : undefined;
    return p ? p.title : "";
  };
  const tops = all.filter((c) => !c.parentId);
  const body: string[] = [];
  if (tops.length === 0) body.push('<p class="empty">ยังไม่มีความคิดเห็น</p>');
  tops.forEach((c) => {
    body.push(commentHtml(c, titleOf, false));
    all.filter((r) => r.parentId === c.id).forEach((r) => body.push(commentHtml(r, titleOf, true)));
  });

  let doneBox = "";
  if (done === "comment") doneBox = '<div class="done">บันทึกความคิดเห็นแล้ว</div>';
  else if (done === "decision") doneBox = '<div class="done">บันทึกผลการตรวจแล้ว</div>';

  let forms = "";
  if (CLIENT_FORMS_ENABLED) {
    const action = esc("/share/wb/" + token + "/comments");
    const options = snap.pages.map((p) => '<option value="' + esc(p.pageId) + '">' + esc(p.title) + "</option>").join("");
    forms =
      "<h2>เพิ่มความคิดเห็น</h2>" +
      '<form method="post" action="' + action + '" enctype="application/x-www-form-urlencoded">' +
      '<input type="hidden" name="action" value="comment">' +
      '<label for="wbr-cname">ชื่อ</label><input id="wbr-cname" name="authorName" maxlength="80" required>' +
      '<label for="wbr-cpage">หน้า</label><select id="wbr-cpage" name="pageId">' + options + "</select>" +
      '<label for="wbr-cbody">ความคิดเห็น</label><textarea id="wbr-cbody" name="body" rows="5" maxlength="2000" required></textarea>' +
      '<button type="submit">ส่งความคิดเห็น</button></form>' +
      "<h2>ผลการตรวจ</h2>" +
      '<form method="post" action="' + action + '" enctype="application/x-www-form-urlencoded">' +
      '<input type="hidden" name="action" value="decision">' +
      '<input type="hidden" name="snapshotHash" value="' + esc(snap.snapshotHash) + '">' +
      '<label for="wbr-dname">ชื่อ</label><input id="wbr-dname" name="approverName" maxlength="80" required>' +
      '<label for="wbr-demail">อีเมล (ไม่บังคับ)</label><input id="wbr-demail" name="approverEmail" type="email" maxlength="200">' +
      '<label for="wbr-dnote">หมายเหตุ (ไม่บังคับ)</label><textarea id="wbr-dnote" name="note" rows="3" maxlength="2000"></textarea>' +
      '<button type="submit" name="decision" value="APPROVED">อนุมัติ</button>' +
      '<button type="submit" name="decision" value="CHANGES_REQUESTED">ขอแก้ไข</button></form>';
  }

  const home = homeEntry(snap);
  return (
    '<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex, nofollow"><title>ความคิดเห็น - ' + esc(snap.project.name) + "</title>" +
    "<style>" + COMMENTS_CSS + "</style></head><body><div class=\"wrap\">" +
    (home ? '<a class="back" href="' + esc("/share/wb/" + token) + '">กลับไปดูเว็บไซต์</a>' : "") +
    "<h1>ความคิดเห็น</h1><div class=\"meta\">" + esc(snap.project.name) + " · " + esc(stateText(resolved)) + "</div>" +
    doneBox +
    '<div class="note">หากต้องการเพิ่มความคิดเห็นหรืออนุมัติ กรุณาแจ้งผู้ดูแลโปรเจกต์ของคุณ ทีมงานจะบันทึกให้</div>' +
    body.join("") + forms + "</div></body></html>"
  );
}

// ---------- form handlers (the routes decide whether they are reachable) ----------

export type HandlerResult = { redirect: string } | { error: string; status: number };

const GENERIC_ERROR = "ไม่สามารถบันทึกได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง";
const str = (v: unknown): string => (typeof v === "string" ? v : "");

function failure(e: unknown): { error: string; status: number } {
  if (e instanceof WbError) return { error: e.message, status: e.status };
  console.error("[wb-public]", e instanceof Error ? e.message : "unknown error");
  return { error: GENERIC_ERROR, status: 500 };
}

export async function handleClientComment(
  token: string, fields: Record<string, string | undefined>, meta: { userAgent?: string | null } = {},
): Promise<HandlerResult> {
  void meta;
  try {
    const resolved = await resolvePreviewToken(token);
    if (!resolved) return { error: "ไม่พบลิงก์", status: 404 };
    await addClientComment(resolved, {
      body: str(fields.body),
      authorName: str(fields.authorName),
      pageId: str(fields.pageId),
      componentId: null,
      parentId: null,
    });
    return { redirect: "/share/wb/" + token + "/comments?done=comment" };
  } catch (e) {
    return failure(e);
  }
}

export async function handleClientDecision(
  token: string, fields: Record<string, string | undefined>, meta: { userAgent?: string | null } = {},
): Promise<HandlerResult> {
  try {
    const resolved = await resolvePreviewToken(token);
    if (!resolved) return { error: "ไม่พบลิงก์", status: 404 };
    const decision = str(fields.decision);
    await submitApproval(
      { kind: "client", resolved },
      {
        decision: decision as "APPROVED" | "CHANGES_REQUESTED",
        approverName: str(fields.approverName),
        approverEmail: str(fields.approverEmail) || null,
        note: str(fields.note) || null,
        snapshotHash: str(fields.snapshotHash),
      },
      { userAgent: meta.userAgent ?? null },
    );
    return { redirect: "/share/wb/" + token + "/comments?done=decision" };
  } catch (e) {
    return failure(e);
  }
}
