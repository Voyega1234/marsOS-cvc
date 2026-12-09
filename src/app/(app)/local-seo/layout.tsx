import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canUseLocalSeo } from "@/lib/local-seo/access";

export const dynamic = "force-dynamic";

// Local SEO sits inside the (app) shell. This layout refuses anyone who may not use the module
// (see src/lib/local-seo/access.ts); every page repeats the check because a layout is not re-run
// on soft navigation.
export default async function LocalSeoLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session || !canUseLocalSeo(session.user.role)) redirect("/");
  return <>{children}</>;
}
