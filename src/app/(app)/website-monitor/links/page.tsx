import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canUseWebsiteMonitor } from "@/lib/website-monitor/access";
import LinksOverviewClient from "@/components/website-monitor/LinksOverviewClient";

export const dynamic = "force-dynamic";

export default async function SiteAuditOverviewPage() {
  const session = await getSession();
  if (!session || !canUseWebsiteMonitor(session.user.role)) redirect("/");
  return <LinksOverviewClient />;
}
