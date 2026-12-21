import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canUseSeeding } from "@/lib/seeding/access";

export const dynamic = "force-dynamic";

// Seeding sits inside the (app) shell. This layout refuses anyone who may not use the module
// (see src/lib/seeding/access.ts); every page repeats the check because a layout is not re-run
// on soft navigation.
export default async function SeedingLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session || !canUseSeeding(session.user.role)) redirect("/");
  return <>{children}</>;
}
