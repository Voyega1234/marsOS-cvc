import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canUseWebsiteMonitor } from "@/lib/website-monitor/access";
import MonitorDetailClient from "@/components/website-monitor/MonitorDetailClient";

export const dynamic = "force-dynamic";

export default async function WebsiteMonitorDetailPage({ params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session || !canUseWebsiteMonitor(session.user.role)) redirect("/");
  return <MonitorDetailClient id={params.id} />;
}
