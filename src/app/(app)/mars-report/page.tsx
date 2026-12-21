import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MarsReportClient } from "@/components/mars-report/MarsReportClient";
import { getSession } from "@/lib/auth";
import { canUseMarsReport } from "@/lib/mars-report/access";

export const metadata: Metadata = { title: "Mars Report" };
export const dynamic = "force-dynamic";

export default async function MarsReportPage() {
  const session = await getSession();
  if (!session || !canUseMarsReport(session.user.role)) redirect("/");
  return <MarsReportClient userId={session.user.id} />;
}
