import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canUseLocalSeo } from "@/lib/local-seo/access";
import OverviewClient from "@/components/local-seo/OverviewClient";

export const dynamic = "force-dynamic";

export default async function LocalSeoPage() {
  const session = await getSession();
  if (!session || !canUseLocalSeo(session.user.role)) redirect("/");
  return <OverviewClient />;
}
