import { notFound, redirect } from "next/navigation";
import ProjectPagesClient from "@/components/website-builder/pages/ProjectPagesClient";
import StorageMissing from "@/components/website-builder/StorageMissing";
import { getWbCtx } from "@/lib/website-builder/server";
import { isMissingStorage } from "@/lib/website-builder/util";
import { getProject } from "@/lib/website-builder/projects-server";
import { listPages } from "@/lib/website-builder/pages-server";
import type { PageDto } from "@/lib/website-builder/pages-types";
import type { ProjectDto } from "@/lib/website-builder/types";

export const dynamic = "force-dynamic";

export default async function ProjectPagesPage({ params }: { params: { id: string } }) {
  const ctx = await getWbCtx();
  if (!ctx) redirect("/");

  let project: ProjectDto | null;
  let pages: PageDto[] = [];
  try {
    project = await getProject(ctx.orgId, params.id);
    if (project) pages = await listPages(ctx.orgId, project.id);
  } catch (e) {
    if (isMissingStorage(e)) return <StorageMissing title="Website Projects" />;
    throw e;
  }
  if (!project) notFound();
  return <ProjectPagesClient project={project} pages={pages} />;
}
