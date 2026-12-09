import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canUseLocalSeo } from "@/lib/local-seo/access";
import SettingsClient from "@/components/local-seo/SettingsClient";

export const dynamic = "force-dynamic";

export default async function LocalSeoSettingsPage() {
  const session = await getSession();
  if (!session || !canUseLocalSeo(session.user.role)) redirect("/");
  return <SettingsClient isAdmin={session.user.role === "ADMIN"} />;
}
