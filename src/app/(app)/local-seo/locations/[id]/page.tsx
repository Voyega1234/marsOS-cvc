import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canUseLocalSeo } from "@/lib/local-seo/access";
import LocationClient from "@/components/local-seo/LocationClient";

export const dynamic = "force-dynamic";

export default async function LocalSeoLocationPage({ params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session || !canUseLocalSeo(session.user.role)) redirect("/");
  return <LocationClient id={params.id} />;
}
