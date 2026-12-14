/** Website Monitor, site audit: send the latest Site Audit report of one site to Slack by hand. */
import { prisma } from "@/lib/prisma";
import type { SlackBlock, SlackBlockTiers } from "../slack";
import { previewDestination, sendToMonitor, type SlackSendResult } from "../slack-channels";
import { WmError } from "../util";
import { auditMessage } from "./audit-message";
import { buildBrokenReport, manualNote } from "./audit-notify-model";
import { loadAuditSlackData } from "./audit-store";
import { auditBlockTiers } from "./slack-blocks";

/** Slack allows at most 50 blocks in one message. */
const MAX_BLOCKS = 50;

const NO_REPORT = "เว็บนี้ยังไม่มีรายงาน Site Audit ให้ส่ง ให้สแกนให้เสร็จ 1 รอบก่อน";

async function loadMonitor(orgId: string, monitorId: string) {
  const monitor = await prisma.wmMonitor.findFirst({ where: { id: monitorId, organizationId: orgId } });
  if (!monitor) throw new WmError("ไม่พบเว็บนี้", 404);
  return monitor;
}

/** Same lookup as the automatic message: the production host of the app, or null. */
function appUrl(): string | null {
  return process.env.VERCEL_PROJECT_PRODUCTION_URL || null;
}

function summaryTruncated(summary: unknown): boolean {
  return typeof summary === "object" && summary !== null && (summary as { truncated?: unknown }).truncated === true;
}

/** One context block with the note at the top of every layout; a layout that is already full stays as it is. */
function withNote(tiers: SlackBlockTiers, note: string): SlackBlockTiers {
  const block: SlackBlock = { type: "context", elements: [{ type: "mrkdwn", text: note }] };
  return tiers.map((tier) => (tier.length >= MAX_BLOCKS ? tier : [block, ...tier]));
}

/**
 * Sends the latest finished Site Audit report of the site to its Site Audit channels now.
 * It does not look at the monitor's notify flag, and it never tags anybody.
 */
export async function sendAuditReportNow(orgId: string, monitorId: string): Promise<SlackSendResult> {
  const monitor = await loadMonitor(orgId, monitorId);
  const run = await prisma.wmAuditRun.findFirst({ where: { monitorId, organizationId: orgId }, orderBy: { finishedAt: "desc" } });
  if (!run) throw new WmError(NO_REPORT, 409);
  const scan = await prisma.wmLinkScan.findUnique({ where: { id: run.scanId } });
  const startedAt = scan?.startedAt ?? run.finishedAt;
  const truncated = scan ? scan.truncated : summaryTruncated(run.summary);
  const audit = await loadAuditSlackData({ id: run.scanId, monitorId, organizationId: orgId, startedAt });
  if (!audit) throw new WmError(NO_REPORT, 409);

  const rows = await prisma.wmLinkIssue.findMany({
    where: { monitorId, organizationId: orgId, resolvedAt: null },
    select: {
      targetUrl: true, targetHash: true, httpStatus: true, error: true, sourceUrl: true, sourceHash: true,
      anchor: true, area: true, inlinkCount: true, lastOkAt: true, firstSeenAt: true,
    },
  });
  const ref = { id: monitor.id, name: monitor.name, url: monitor.url };
  const broken = buildBrokenReport(rows, ref, {
    newSince: scan ? scan.startedAt : null,
    fixedCount: scan?.fixedCount ?? 0,
    pagesScanned: scan?.pagesCrawled ?? 0,
  });
  const input = { monitor: ref, ...audit, broken, truncated };
  const url = appUrl();
  const note = manualNote(run.finishedAt);
  const text = `${note}\n${auditMessage(input, url)}`;
  let tiers: SlackBlockTiers = [];
  try {
    tiers = withNote(auditBlockTiers(input, url), note);
  } catch (e) {
    console.warn(`[website-monitor links] could not build the Slack table layout, sending text: ${e instanceof Error ? e.message : String(e)}`);
  }
  return sendToMonitor(orgId, monitorId, text, tiers, "audit");
}

/** Where a hand-sent Site Audit report of the site would go, without sending anything. */
export async function auditNotifyPreview(orgId: string, monitorId: string) {
  await loadMonitor(orgId, monitorId);
  return previewDestination(orgId, monitorId, "audit");
}
