import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canUseWebsiteMonitor } from "@/lib/website-monitor/access";
import CrawlerClient from "@/components/website-monitor/crawler/CrawlerClient";

export const dynamic = "force-dynamic";

export default async function CrawlerPage() {
  const session = await getSession();
  if (!session || !canUseWebsiteMonitor(session.user.role)) redirect("/");
  return <CrawlerClient />;
}
