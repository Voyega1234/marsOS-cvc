import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canUseWebsiteMonitor } from "@/lib/website-monitor/access";

export const dynamic = "force-dynamic";

// Website Monitor sits inside the (app) shell. This layout refuses anyone who may not use the
// module (see src/lib/website-monitor/access.ts); every page repeats the check because a layout
// is not re-run on soft navigation.
export default async function WebsiteMonitorLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session || !canUseWebsiteMonitor(session.user.role)) redirect("/");
  return <>{children}</>;
}
