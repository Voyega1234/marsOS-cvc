import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canUseWebsiteMonitor } from "@/lib/website-monitor/access";
import SettingsClient from "@/components/website-monitor/SettingsClient";

export const dynamic = "force-dynamic";

export default async function WebsiteMonitorSettingsPage() {
  const session = await getSession();
  if (!session || !canUseWebsiteMonitor(session.user.role)) redirect("/");
  return <SettingsClient isAdmin={session.user.role === "ADMIN"} />;
}
