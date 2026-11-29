/**
 * Visual QA of a finished push (server side): the plan the Playwright script and the viewer use, the structural
 * check the server runs itself, the upload of the pixel report and the approval. State lives in WbDeployment.qa.
 * Every query filters by organization id. Nothing here changes any column except `qa`.
 * No import from @/lib/auth, so tests can call it directly; the page fetch can be replaced through `deps`.
 */
import { prisma } from "@/lib/prisma";
import {
  QA_VIEWPORTS,
  type DeployReport, type QaApproveInput, type QaPlanPage, type QaResponse, type QaState, type QaStructuralPage,
} from "./deploy-types";
import {
  approvalBlocker, buildStructuralReport, compareFacts, extractFacts, parseQaState, parseVisualReport, QA_LIMITS,
  structuralPageOk, unreachablePage,
} from "./qa-logic";
import { getVersion } from "./pages-server";
import { buildRenderContext } from "./render-server";
import { renderPageHtml } from "./render/page";
import type { WbCtx } from "./server";
import { WbError, readJson } from "./util";

export const QA_MAX_PAGES = 40;
/** After this many milliseconds no new page is fetched; the rest is reported as not fetched. */
export const QA_TIME_BUDGET_MS = 40_000;

export interface QaDeps {
  /** GET of one page of the connection's site, without credentials. */
  fetchPage?: (orgId: string, connectionId: string, url: string) => Promise<{ status: number; html: string }>;
  now?: () => number;
}

interface PushedPage { pageId: string; versionId: string }

interface LoadedDeployment {
  id: string;
  projectId: string;
  connectionId: string;
  kind: "PREVIEW" | "FINAL";
  report: DeployReport | null;
  pinnedPages: PushedPage[];
  qa: QaState;
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

async function loadDeployment(orgId: string, id: string): Promise<LoadedDeployment> {
  const row = await prisma.wbDeployment.findFirst({ where: { id, organizationId: orgId } });
  if (!row) throw new WbError("ไม่พบการ push", 404);
  if ((row.kind !== "PREVIEW" && row.kind !== "FINAL") || row.status !== "DONE") {
    throw new WbError("ตรวจ QA ได้เฉพาะการ push แบบพรีวิวหรือแบบจริงที่สำเร็จแล้วเท่านั้น", 409);
  }
  const result = readJson<Record<string, unknown>>(row.result, {});
  const report = isRec(result.report) && Array.isArray((result.report as { pages?: unknown }).pages) ? (result.report as unknown as DeployReport) : null;
  const pinned = isRec(result.pinned) && Array.isArray((result.pinned as { pages?: unknown }).pages)
    ? ((result.pinned as { pages: unknown[] }).pages.filter(
      (p) => isRec(p) && typeof p.pageId === "string" && typeof p.versionId === "string",
    ) as PushedPage[])
    : [];
  return {
    id: row.id,
    projectId: row.projectId,
    connectionId: row.connectionId,
    kind: row.kind,
    report,
    pinnedPages: pinned,
    qa: parseQaState(row.qa),
  };
}

async function saveQa(orgId: string, id: string, qa: QaState): Promise<void> {
  await prisma.wbDeployment.updateMany({ where: { id, organizationId: orgId }, data: { qa: JSON.stringify(qa) } });
}

async function freshQa(orgId: string, id: string): Promise<QaState> {
  const row = await prisma.wbDeployment.findFirst({ where: { id, organizationId: orgId }, select: { qa: true } });
  return parseQaState(row ? row.qa : null);
}

function reportPages(d: LoadedDeployment) {
  return d.report ? d.report.pages.filter((p) => isRec(p) && typeof p.pageId === "string") : [];
}

/** The QA state and the page pairs for the script and the viewer. */
export async function getQa(orgId: string, deploymentId: string): Promise<QaResponse> {
  const d = await loadDeployment(orgId, deploymentId);
  const conn = await prisma.wbWpConnection.findFirst({ where: { id: d.connectionId, organizationId: orgId }, select: { siteUrl: true } });
  const pages: QaPlanPage[] = reportPages(d).map((p) => ({
    pageId: p.pageId,
    title: String(p.title || ""),
    wpUrl: String(p.url || ""),
    marsosPath: "/api/website-builder/pages/" + p.pageId + "/canvas",
  }));
  return {
    qa: d.qa,
    plan: { deploymentId: d.id, siteUrl: conn ? conn.siteUrl : "", viewports: QA_VIEWPORTS.slice(), pages },
  };
}

/** The MarsOS side: the pinned (immutable) version rendered with the project design system, as the public preview does. */
async function renderPinned(orgId: string, projectId: string, language: string, page: PushedPage): Promise<{ html: string; seo: { title?: string; metadesc?: string; noindex?: boolean } } | null> {
  const v = await getVersion(orgId, page.pageId, page.versionId);
  if (!v) return null;
  const ctx = await buildRenderContext(orgId, projectId, "view");
  const row = await prisma.wbPage.findFirst({ where: { id: page.pageId, organizationId: orgId }, select: { title: true } });
  const html = renderPageHtml(v.doc, ctx, {
    title: v.seo.title || (row ? row.title : ""),
    lang: language === "en" ? "en" : "th",
    noindex: true,
  });
  return { html, seo: v.seo };
}

/** Runs the structural check now. Replaces the earlier structural report and clears the approval. */
export async function runStructuralQa(ctx: WbCtx, deploymentId: string, deps: QaDeps = {}): Promise<{ qa: QaState }> {
  const d = await loadDeployment(ctx.orgId, deploymentId);
  const now = deps.now || (() => Date.now());
  const started = now();
  const fetchPage = deps.fetchPage || (async (o: string, c: string, u: string) => (await import("./bridge-server")).wpPublicPageFetch(o, c, u));
  const project = await prisma.wbProject.findFirst({ where: { id: d.projectId, organizationId: ctx.orgId }, select: { language: true } });
  const language = project ? project.language : "th";

  const all = reportPages(d);
  if (all.length === 0) throw new WbError("การ push นี้ไม่มีรายการหน้าให้ตรวจ", 409);
  const out: QaStructuralPage[] = [];
  for (let i = 0; i < all.length; i++) {
    const p = all[i];
    const title = String(p.title || "");
    const url = String(p.url || "");
    if (i >= QA_MAX_PAGES) {
      out.push(unreachablePage(p.pageId, title, url, 0, "ไม่ได้ตรวจ: ตรวจได้สูงสุด " + QA_MAX_PAGES + " หน้าต่อครั้ง"));
      continue;
    }
    if (now() - started > QA_TIME_BUDGET_MS) {
      out.push(unreachablePage(p.pageId, title, url, 0, "ไม่ได้ตรวจ: หมดเวลาของการตรวจรอบนี้ กดตรวจอีกครั้ง"));
      continue;
    }
    if (!url) {
      out.push(unreachablePage(p.pageId, title, url, 0, "ไม่มีที่อยู่ของหน้านี้ในรายงานการ push"));
      continue;
    }
    let fetched: { status: number; html: string };
    try {
      fetched = await fetchPage(ctx.orgId, d.connectionId, url);
    } catch (e) {
      out.push(unreachablePage(p.pageId, title, url, 0, e instanceof WbError ? e.message : "เปิดหน้าเว็บไม่ได้"));
      continue;
    }
    if (fetched.status < 200 || fetched.status >= 300) {
      out.push(unreachablePage(p.pageId, title, url, fetched.status, "เว็บตอบ HTTP " + fetched.status));
      continue;
    }
    const pin = d.pinnedPages.find((x) => x.pageId === p.pageId);
    let rendered: Awaited<ReturnType<typeof renderPinned>> = null;
    if (pin) {
      try {
        rendered = await renderPinned(ctx.orgId, d.projectId, language, pin);
      } catch {
        rendered = null;
      }
    }
    if (!rendered) {
      out.push({
        pageId: p.pageId, title: title.slice(0, 200), url, httpStatus: fetched.status, ok: false,
        checks: [{ key: "render", label: "เรนเดอร์หน้าจาก MarsOS", ok: false, expected: "เวอร์ชันที่ push", actual: "ไม่พบเวอร์ชันที่ล็อกไว้ของหน้านี้" }],
      });
      continue;
    }
    const checks = compareFacts(extractFacts(rendered.html, "body"), extractFacts(fetched.html, "elementor"), { kind: d.kind, seo: rendered.seo });
    out.push({ pageId: p.pageId, title: title.slice(0, 200), url, httpStatus: fetched.status, ok: structuralPageOk(checks, fetched.status), checks });
  }

  const report = buildStructuralReport(out, new Date(now()).toISOString());
  // Re-read just before writing so a report uploaded while this ran is kept; the evidence changed, so the approval goes.
  const current = await freshQa(ctx.orgId, deploymentId);
  const qa: QaState = { structural: report, visual: current.visual, approval: null };
  await saveQa(ctx.orgId, deploymentId, qa);
  return { qa };
}

/** Stores an uploaded pixel report (validated) and clears the approval. */
export async function saveVisualReport(ctx: WbCtx, deploymentId: string, raw: unknown): Promise<{ qa: QaState }> {
  const d = await loadDeployment(ctx.orgId, deploymentId);
  const parsed = parseVisualReport(raw, d.id, reportPages(d).map((p) => p.pageId));
  if (!parsed.ok) throw new WbError("รายงานเทียบภาพไม่ถูกต้อง: " + parsed.errors.slice(0, 5).join("; "), 400);
  const current = await freshQa(ctx.orgId, deploymentId);
  const qa: QaState = { structural: current.structural, visual: parsed.report, approval: null };
  await saveQa(ctx.orgId, deploymentId, qa);
  return { qa };
}

/** Approves QA. Needs a passing structural report; a failing pixel report needs a note saying why. */
export async function approveQa(ctx: WbCtx, deploymentId: string, body: unknown): Promise<{ qa: QaState }> {
  if (!isRec(body) || body.confirm !== "APPROVE") throw new WbError("ต้องยืนยันการอนุมัติ QA", 400);
  const input = body as unknown as QaApproveInput;
  if (input.note !== undefined && input.note !== null && typeof input.note !== "string") throw new WbError("หมายเหตุไม่ถูกต้อง", 400);
  const note = typeof input.note === "string" && input.note.trim() ? input.note.trim().slice(0, QA_LIMITS.approvalNote) : null;
  await loadDeployment(ctx.orgId, deploymentId);
  const current = await freshQa(ctx.orgId, deploymentId);
  const blocker = approvalBlocker(current, note);
  if (blocker) throw new WbError(blocker, 409);
  const qa: QaState = {
    structural: current.structural,
    visual: current.visual,
    approval: { approvedAt: new Date().toISOString(), approvedById: ctx.userId, approvedByName: ctx.userName, note },
  };
  await saveQa(ctx.orgId, deploymentId, qa);
  return { qa };
}
