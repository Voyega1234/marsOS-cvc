/** Mars Report: shared server helpers of the /api/mars-report routes. */
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { canUseMarsReport } from "./access";
import type { CollectCtx, ReportPeriod, SourceId, SourceResult, SourceTarget } from "./types";
import { collectArticles, listArticlesTargets } from "./collect/articles";
import { collectBacklinks, listBacklinksTargets } from "./collect/backlinks";
import { collectBrandRadar, listBrandRadarTargets } from "./collect/brand-radar";
import { collectGsc, listGscTargets } from "./collect/gsc";
import { collectLineTracking, listLineTrackingTargets } from "./collect/line-tracking";
import { collectLocalSeo, listLocalSeoTargets } from "./collect/local-seo";
import { collectWebsiteMonitor, listWebsiteMonitorTargets } from "./collect/website-monitor";

export async function reportCtx(): Promise<{ ctx: CollectCtx } | { error: NextResponse }> {
  const session = await getSession();
  const user = session?.user;
  if (!user?.organizationId) return { error: NextResponse.json({ error: "กรุณาเข้าสู่ระบบ" }, { status: 401 }) };
  if (!canUseMarsReport(user.role)) return { error: NextResponse.json({ error: "บัญชีนี้ใช้ Mars Report ไม่ได้" }, { status: 403 }) };
  return { ctx: { orgId: user.organizationId, userId: user.id, role: user.role } };
}

interface Collector {
  list: (orgId: string) => Promise<SourceTarget[]>;
  collect: (ctx: CollectCtx, targetId: string, period: ReportPeriod) => Promise<SourceResult | null>;
}

export const COLLECTORS: Record<SourceId, Collector> = {
  "brand-radar": { list: listBrandRadarTargets, collect: collectBrandRadar },
  gsc: { list: listGscTargets, collect: collectGsc },
  articles: { list: listArticlesTargets, collect: collectArticles },
  backlinks: { list: listBacklinksTargets, collect: collectBacklinks },
  "website-monitor": { list: listWebsiteMonitorTargets, collect: collectWebsiteMonitor },
  "local-seo": { list: listLocalSeoTargets, collect: collectLocalSeo },
  "line-tracking": { list: listLineTrackingTargets, collect: collectLineTracking },
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (v: unknown): v is string => typeof v === "string" && DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** The longest period one report can cover */
const MAX_DAYS = 1100;

export function readPeriod(raw: unknown): ReportPeriod | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  if (!isDay(p.from) || !isDay(p.to) || !isDay(p.compareFrom) || !isDay(p.compareTo)) return null;
  if (p.from > p.to || p.compareFrom > p.compareTo) return null;
  if ((Date.parse(p.to) - Date.parse(p.from)) / 86_400_000 > MAX_DAYS) return null;
  return {
    from: p.from, to: p.to, compareFrom: p.compareFrom, compareTo: p.compareTo,
    label: String(p.label ?? "").slice(0, 120) || `${p.from} – ${p.to}`,
    compareLabel: String(p.compareLabel ?? "").slice(0, 120) || `${p.compareFrom} – ${p.compareTo}`,
  };
}
