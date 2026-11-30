import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canUseWebsiteMonitor } from "@/lib/website-monitor/access";
import { Suspense } from "react";
import IncidentsClient from "@/components/website-monitor/IncidentsClient";

export const dynamic = "force-dynamic";

export default async function WebsiteMonitorIncidentsPage() {
  const session = await getSession();
  if (!session || !canUseWebsiteMonitor(session.user.role)) redirect("/");
  // useSearchParams in the client component needs a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <IncidentsClient />
    </Suspense>
  );
}
