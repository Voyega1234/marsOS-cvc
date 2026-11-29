/**
 * Public client preview: the comments page. GET lists this link's comments. POST (comment / decision) is reachable
 * only when CLIENT_FORMS_ENABLED is true; otherwise it answers the same 404 as every other failure.
 */
import {
  CLIENT_FORMS_ENABLED, handleClientComment, handleClientDecision, notFoundResponse, publicHeaders, renderCommentsPage,
} from "@/lib/website-builder/reviews-public";
import { resolvePreviewToken } from "@/lib/website-builder/reviews-server";

export const dynamic = "force-dynamic";

const FORM_MAX_BYTES = 16 * 1024;

const escText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function messagePage(message: string, status: number, token: string): Response {
  const html =
    '<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex, nofollow"><title>ไม่สำเร็จ</title>' +
    "<style>body{margin:0;font-family:system-ui,sans-serif;background:#f5f5f4;color:#1c1917;padding:24px}p{max-width:520px;margin:48px auto;font-size:18px;line-height:1.6}</style></head><body>" +
    "<p>" + escText(message) + '</p><p><a href="' + escText("/share/wb/" + token + "/comments") + '">กลับไปหน้าความคิดเห็น</a></p></body></html>';
  return new Response(html, { status, headers: publicHeaders("text/html; charset=utf-8") });
}

async function readLimited(req: Request, max: number): Promise<string | null> {
  const declared = Number(req.headers.get("content-length") || "0");
  if (declared > max) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const r = await reader.read();
    if (r.done) break;
    total += r.value.length;
    if (total > max) {
      try { await reader.cancel(); } catch { /* ignored */ }
      return null;
    }
    chunks.push(r.value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
}

export async function GET(req: Request, { params }: { params: { token: string } }): Promise<Response> {
  try {
    const resolved = await resolvePreviewToken(params.token);
    if (!resolved) return notFoundResponse();
    const done = new URL(req.url).searchParams.get("done");
    const html = await renderCommentsPage(params.token, resolved, done);
    return new Response(html, { status: 200, headers: publicHeaders("text/html; charset=utf-8") });
  } catch (e) {
    console.error("[wb-public]", e instanceof Error ? e.message : "unknown error");
    return notFoundResponse();
  }
}

export async function POST(req: Request, { params }: { params: { token: string } }): Promise<Response> {
  if (!CLIENT_FORMS_ENABLED) return notFoundResponse();
  try {
    const origin = req.headers.get("origin");
    if (origin !== null && origin !== new URL(req.url).origin) return messagePage("คำขอนี้ไม่ได้รับอนุญาต", 403, params.token);
    if (!(req.headers.get("content-type") || "").toLowerCase().startsWith("application/x-www-form-urlencoded")) {
      return messagePage("รูปแบบข้อมูลไม่ถูกต้อง", 415, params.token);
    }
    const text = await readLimited(req, FORM_MAX_BYTES);
    if (text === null) return messagePage("ข้อมูลที่ส่งมาใหญ่เกิน 16 KB", 413, params.token);
    const fields: Record<string, string> = {};
    new URLSearchParams(text).forEach((value, key) => {
      if (!Object.prototype.hasOwnProperty.call(fields, key)) fields[key] = value;
    });
    const meta = { userAgent: req.headers.get("user-agent") };
    const action = fields.action;
    if (action !== "comment" && action !== "decision") return messagePage("คำขอไม่ถูกต้อง", 400, params.token);
    const result = action === "comment"
      ? await handleClientComment(params.token, fields, meta)
      : await handleClientDecision(params.token, fields, meta);
    if ("redirect" in result) {
      return new Response(null, { status: 303, headers: { ...publicHeaders("text/plain; charset=utf-8"), Location: result.redirect } });
    }
    if (result.status === 404) return notFoundResponse();
    return messagePage(result.error, result.status, params.token);
  } catch (e) {
    console.error("[wb-public]", e instanceof Error ? e.message : "unknown error");
    return notFoundResponse();
  }
}
