import { notFound, redirect } from "next/navigation";
import ProjectReviewClient from "@/components/website-builder/reviews/ProjectReviewClient";
import StorageMissing from "@/components/website-builder/StorageMissing";
import { getWbCtx } from "@/lib/website-builder/server";
import { isMissingStorage } from "@/lib/website-builder/util";
import { getProject } from "@/lib/website-builder/projects-server";
import type { ProjectDto } from "@/lib/website-builder/types";

export const dynamic = "force-dynamic";

export default async function ProjectReviewPage({ params }: { params: { id: string } }) {
  const ctx = await getWbCtx();
  if (!ctx) redirect("/");

  let project: ProjectDto | null;
  try {
    project = await getProject(ctx.orgId, params.id);
  } catch (e) {
    if (isMissingStorage(e)) return <StorageMissing title="Client Reviews" />;
    throw e;
  }
  if (!project) notFound();
  return <ProjectReviewClient projectId={project.id} projectName={project.name} status={project.status} locked={project.locked} />;
}
