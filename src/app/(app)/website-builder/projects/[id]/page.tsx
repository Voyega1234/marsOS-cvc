import { notFound, redirect } from "next/navigation";
import ProjectDetailClient from "@/components/website-builder/ProjectDetailClient";
import StorageMissing from "@/components/website-builder/StorageMissing";
import { getWbCtx } from "@/lib/website-builder/server";
import { isMissingStorage } from "@/lib/website-builder/util";
import { getProject, getProjectProgress } from "@/lib/website-builder/projects-server";
import { listPages } from "@/lib/website-builder/pages-server";
import type { PageDto } from "@/lib/website-builder/pages-types";
import { computeProjectSteps, projectStepHrefs, type StepView } from "@/lib/website-builder/steps";
import type { ProjectDto } from "@/lib/website-builder/types";

export const dynamic = "force-dynamic";

export default async function ProjectDetailPage({ params }: { params: { id: string } }) {
  const ctx = await getWbCtx();
  if (!ctx) redirect("/");

  let project: ProjectDto | null;
  let steps: StepView[] = [];
  let pages: PageDto[] = [];
  try {
    project = await getProject(ctx.orgId, params.id);
    if (project) {
      const [progress, list] = await Promise.all([getProjectProgress(ctx.orgId, project), listPages(ctx.orgId, project.id)]);
      pages = list;
      const first = pages.find((p) => p.isHome) ?? pages[0];
      steps = computeProjectSteps(progress, projectStepHrefs({ projectId: project.id, customerId: project.customerId, firstPageId: first ? first.id : null }));
    }
  } catch (e) {
    if (isMissingStorage(e)) return <StorageMissing title="Website Projects" />;
    throw e;
  }
  if (!project) notFound();
  return <ProjectDetailClient project={project} steps={steps} pages={pages} />;
}
