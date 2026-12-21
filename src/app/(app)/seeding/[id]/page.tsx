import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canUseSeeding } from "@/lib/seeding/access";
import ProjectClient from "@/components/seeding/ProjectClient";

export const dynamic = "force-dynamic";

export default async function SeedingProjectPage({ params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session || !canUseSeeding(session.user.role)) redirect("/");
  return <ProjectClient id={params.id} />;
}
