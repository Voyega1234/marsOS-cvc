import { notFound, redirect } from "next/navigation";
import ProjectProfileClient from "@/components/website-builder/ProjectProfileClient";
import StorageMissing from "@/components/website-builder/StorageMissing";
import { getWbCtx } from "@/lib/website-builder/server";
import { isMissingStorage } from "@/lib/website-builder/util";
import { getProject } from "@/lib/website-builder/projects-server";
import { getCustomer, getProfile } from "@/lib/website-builder/customers-server";
import type { CompanyProfileDto, CustomerDto, ProjectDto } from "@/lib/website-builder/types";

export const dynamic = "force-dynamic";

export default async function ProjectProfilePage({ params }: { params: { id: string } }) {
  const ctx = await getWbCtx();
  if (!ctx) redirect("/");

  let project: ProjectDto | null;
  let customer: CustomerDto | null = null;
  let profile: CompanyProfileDto | null = null;
  try {
    project = await getProject(ctx.orgId, params.id);
    if (project) {
      customer = await getCustomer(ctx.orgId, project.customerId);
      if (customer) profile = await getProfile(ctx.orgId, customer.id);
    }
  } catch (e) {
    if (isMissingStorage(e)) return <StorageMissing title="Website Projects" />;
    throw e;
  }
  if (!project) notFound();
  return <ProjectProfileClient project={project} customer={customer} profile={profile} />;
}
