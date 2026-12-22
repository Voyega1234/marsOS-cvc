/**
 * Seeding > Google Alerts: sends found pages to Seeding, as posts of the same project.
 *
 * Free: nothing is fetched and no AI is called. A page that is in Seeding already keeps its post untouched (its status,
 * comments, reply and picture stay). Reading comments and writing a reply afterwards go through the Seeding routes, which
 * log their own cost in AI Cost.
 */
import { prisma } from "@/lib/prisma";
import { loadPostsByKeys } from "../projects";
import type { SdCtx } from "../server";
import { SdError } from "../util";
import { alertPostData, parsePromoteIds, type AlertPostData } from "./link";
import type { AlertPromoteResult } from "./types";

export async function promoteAlertItems(ctx: SdCtx, projectId: string, body: Record<string, unknown>): Promise<AlertPromoteResult> {
  const ids = parsePromoteIds(body);
  const project = await prisma.sdProject.findFirst({ where: { id: projectId, organizationId: ctx.orgId } });
  if (!project) throw new SdError("ไม่พบโปรเจกต์นี้", 404);
  if (project.archived) throw new SdError("โปรเจกต์นี้ถูกเก็บถาวรแล้ว ส่งเข้า Seeding ไม่ได้", 400);

  const base = { organizationId: ctx.orgId, projectId };
  const items = await prisma.sdAlertItem.findMany({
    where: { ...base, id: { in: ids } },
    select: { id: true, alertId: true, url: true, title: true, snippet: true },
  });
  const alerts = items.length
    ? await prisma.sdAlert.findMany({ where: { ...base, id: { in: Array.from(new Set(items.map((i) => i.alertId))) } }, select: { id: true, term: true } })
    : [];
  const termOf = new Map(alerts.map((a) => [a.id, a.term]));

  // One post per post key: two items can be the same page under two addresses.
  const byKey = new Map<string, AlertPostData>();
  const keyOfItem = new Map<string, string>();
  for (const i of items) {
    const data = alertPostData({ url: i.url, title: i.title, snippet: i.snippet, term: termOf.get(i.alertId) ?? "" });
    if (!data) continue;
    keyOfItem.set(i.id, data.postKey);
    if (!byKey.has(data.postKey)) byKey.set(data.postKey, data);
  }

  let created = 0;
  if (byKey.size) {
    const res = await prisma.sdPost.createMany({
      data: Array.from(byKey.values()).map((d) => ({ organizationId: ctx.orgId, projectId, ...d })),
      skipDuplicates: true,
    });
    created = res.count;
  }

  const { posts, idByKey } = await loadPostsByKeys(ctx.orgId, project, Array.from(byKey.keys()));
  const links: { itemId: string; postId: string }[] = [];
  for (const id of ids) {
    const key = keyOfItem.get(id);
    const postId = key ? idByKey.get(key) : undefined;
    if (postId) links.push({ itemId: id, postId });
  }
  return {
    created,
    existing: Math.max(0, idByKey.size - created),
    skipped: ids.length - links.length,
    links,
    posts,
  };
}
