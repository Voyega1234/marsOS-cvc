import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canUseSeeding } from "@/lib/seeding/access";
import AlertsClient from "@/components/seeding/alerts/AlertsClient";

export const dynamic = "force-dynamic";

export default async function SeedingAlertsPage({ params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session || !canUseSeeding(session.user.role)) redirect("/");
  return <AlertsClient id={params.id} />;
}
