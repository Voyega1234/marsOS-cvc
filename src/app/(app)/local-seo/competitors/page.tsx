import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canUseLocalSeo } from "@/lib/local-seo/access";
import CompetitorsClient from "@/components/local-seo/CompetitorsClient";

export const dynamic = "force-dynamic";

export default async function LocalSeoCompetitorsPage() {
  const session = await getSession();
  if (!session || !canUseLocalSeo(session.user.role)) redirect("/");
  return (
    <Suspense fallback={null}>
      <CompetitorsClient />
    </Suspense>
  );
}
