import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canUseWebsiteMonitor } from "@/lib/website-monitor/access";
import AuditReportClient from "@/components/website-monitor/AuditReportClient";

export const dynamic = "force-dynamic";

export default async function SiteAuditReportPage({ params }: { params: { monitorId: string } }) {
  const session = await getSession();
  if (!session || !canUseWebsiteMonitor(session.user.role)) redirect("/");
  return <AuditReportClient monitorId={params.monitorId} />;
}
