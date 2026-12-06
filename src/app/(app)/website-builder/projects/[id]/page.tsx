import { notFound, redirect } from "next/navigation";
import ProjectDetailClient from "@/components/website-builder/ProjectDetailClient";
import StorageMissing from "@/components/website-builder/StorageMissing";
import { getWbCtx } from "@/lib/website-builder/server";
import { isMissingStorage } from "@/lib/website-builder/util";
import { getProject, getProjectProgress } from "@/lib/website-builder/projects-server";
import { flowStages, type FlowStageView } from "@/lib/website-builder/flow-logic";
import type { ProjectDto } from "@/lib/website-builder/types";

export const dynamic = "force-dynamic";

export default async function ProjectDetailPage({ params }: { params: { id: string } }) {
  const ctx = await getWbCtx();
  if (!ctx) redirect("/");

  let project: ProjectDto | null;
  let stages: FlowStageView[] = flowStages({
    hasProfile: false, variantCount: 0, critiqueCount: 0, hasSelectedVariant: false, hasDesignMd: false,
    pageCount: 0, pageVersionCount: 0, previewCount: 0, approved: false, deployedCount: 0, handoverCompleted: false,
  });
  try {
    project = await getProject(ctx.orgId, params.id);
    if (project) stages = flowStages(await getProjectProgress(ctx.orgId, project));
  } catch (e) {
    if (isMissingStorage(e)) return <StorageMissing title="Website Projects" />;
    throw e;
  }
  if (!project) notFound();
  return <ProjectDetailClient project={project} stages={stages} />;
}
