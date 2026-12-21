import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canUseSeeding } from "@/lib/seeding/access";
import ProjectsClient from "@/components/seeding/ProjectsClient";

export const dynamic = "force-dynamic";

export default async function SeedingPage() {
  const session = await getSession();
  if (!session || !canUseSeeding(session.user.role)) redirect("/");
  return <ProjectsClient />;
}
