/**
 * Seeding > Google Alerts: the scheduled round, called every 15 minutes by the cron route.
 *
 * Working days only (Monday to Friday, Asia/Bangkok): on Saturday and Sunday a tick does nothing, so no feed is read and
 * no summary is sent. The buttons on the page still work on any day.
 *
 * The round never pays for a search (owner's rule, 2026-12-22): it reads the Google Alerts RSS feed of each term, and a
 * term without a feed link is not part of it. DataForSEO runs only in a scan, which a person starts.
 *
 * A project with the round on is read once a working day, from its chosen hour (Asia/Bangkok): each active term with a
 * feed that has not been checked today, then one Slack summary when nothing of the project is still due. A tick does a
 * limited amount of work, so a project with many terms is finished over several ticks.
 */
import { prisma } from "@/lib/prisma";
import { mapLimit } from "@/lib/local-seo/util";
import { bangkokDay, bangkokHour, isBangkokWorkday } from "./digest";
import { ALERT_START_BUDGET_MS, checkAlert, realDeps, sendDigest, type AlertDeps } from "./runner";

/**
 * 6 workers, 3 feeds each. A term that is not started before ALERT_START_BUDGET_MS stays due and is read by the next tick.
 */
const MAX_CHECKS_PER_TICK = 18;
const PARALLEL_CHECKS = 6;

export interface AlertsCronResult {
  checked: number;
  failed: number;
  newItems: number;
  digests: number;
}

export async function runAlertsCron(now: Date = new Date(), deps: AlertDeps = realDeps): Promise<AlertsCronResult> {
  const began = Date.now();
  const today = bangkokDay(now);
  const hour = bangkokHour(now);
  const out: AlertsCronResult = { checked: 0, failed: 0, newItems: 0, digests: 0 };
  if (!isBangkokWorkday(now)) return out;

  const enabled = await prisma.sdAlertSetting.findMany({ where: { dailyEnabled: true } });
  const dueSettings = enabled.filter((s) => hour >= s.sendHour);
  if (!dueSettings.length) return out;

  const projects = await prisma.sdProject.findMany({ where: { id: { in: dueSettings.map((s) => s.projectId) }, archived: false } });
  const projectById = new Map(projects.map((p) => [p.id, p]));
  const settingOf = new Map(dueSettings.filter((s) => projectById.has(s.projectId)).map((s) => [s.projectId, s]));
  if (!settingOf.size) return out;
  const projectIds = Array.from(settingOf.keys());

  const notToday = [{ lastCheckDay: null }, { lastCheckDay: { not: today } }];
  const withFeed = { active: true, feedUrl: { not: null } };
  const due = await prisma.sdAlert.findMany({
    where: { projectId: { in: projectIds }, ...withFeed, OR: notToday },
    orderBy: { createdAt: "asc" },
    take: MAX_CHECKS_PER_TICK,
  });

  await mapLimit(due, PARALLEL_CHECKS, async (alert) => {
    if (Date.now() - began > ALERT_START_BUDGET_MS) return;
    const project = projectById.get(alert.projectId);
    const setting = settingOf.get(alert.projectId);
    if (!project || !setting) return;
    try {
      const r = await checkAlert(alert, {
        project,
        mode: "scheduled",
        settings: { useNews: setting.useNews, useWeb: setting.useWeb },
        userId: alert.createdById,
        deps,
      });
      if (r.status === "busy") return;
      out.checked++;
      if (r.status === "failed") out.failed++;
      out.newItems += r.newItems;
    } catch (e) {
      out.failed++;
      console.error("[seeding-alerts] check failed:", e instanceof Error ? e.message : e);
    }
  });

  for (const projectId of projectIds) {
    const setting = settingOf.get(projectId);
    // No channel yet: the day is left unclaimed, so the summary still goes today once a channel is picked.
    if (!setting || !setting.slackChannelId || setting.lastDigestDay === today) continue;
    try {
      const stillDue = await prisma.sdAlert.count({ where: { projectId, ...withFeed, OR: notToday } });
      if (stillDue > 0) continue;
      // The day is claimed first, so two ticks that overlap cannot both send the summary.
      const claim = await prisma.sdAlertSetting.updateMany({
        where: { projectId, OR: [{ lastDigestDay: null }, { lastDigestDay: { not: today } }] },
        data: { lastDigestDay: today },
      });
      if (claim.count === 0) continue;
      const r = await sendDigest(setting.organizationId, projectId, now);
      if (r.sent) out.digests++;
    } catch (e) {
      console.error("[seeding-alerts] digest failed:", e instanceof Error ? e.message : e);
    }
  }
  return out;
}
