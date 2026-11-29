import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canUseWebsiteBuilder } from "@/lib/website-builder/access";

export const dynamic = "force-dynamic";

// Website Builder sits inside the MarsOS (app) shell: the sidebar, top bar and fonts come
// from the parent layout. This layout only refuses anyone who may not use the module
// (see src/lib/website-builder/access.ts). Every page below repeats the check, because a
// layout is not re-run on soft navigation.
export default async function WebsiteBuilderLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session || !canUseWebsiteBuilder(session.user.role)) redirect("/");
  return <>{children}</>;
}
