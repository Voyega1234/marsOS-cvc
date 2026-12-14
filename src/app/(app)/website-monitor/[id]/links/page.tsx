import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canUseWebsiteMonitor } from "@/lib/website-monitor/access";
import MonitorLinksClient from "@/components/website-monitor/MonitorLinksClient";

export const dynamic = "force-dynamic";

export default async function WebsiteMonitorLinksPage({ params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session || !canUseWebsiteMonitor(session.user.role)) redirect("/");
  return <MonitorLinksClient id={params.id} />;
}
