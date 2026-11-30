import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canUseWebsiteMonitor } from "@/lib/website-monitor/access";
import MonitorsClient from "@/components/website-monitor/MonitorsClient";

export const dynamic = "force-dynamic";

export default async function WebsiteMonitorPage() {
  const session = await getSession();
  if (!session || !canUseWebsiteMonitor(session.user.role)) redirect("/");
  return <MonitorsClient />;
}
