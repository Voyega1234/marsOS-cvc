import { notFound, redirect } from "next/navigation";
import HandoffClient from "@/components/website-builder/handoff/HandoffClient";
import StorageMissing from "@/components/website-builder/StorageMissing";
import { getWbCtx } from "@/lib/website-builder/server";
import { isMissingStorage } from "@/lib/website-builder/util";
import { getProject } from "@/lib/website-builder/projects-server";
import { getPage } from "@/lib/website-builder/pages-server";
import type { ProjectDto } from "@/lib/website-builder/types";
import type { PageWithDoc } from "@/lib/website-builder/pages-types";

export const dynamic = "force-dynamic";

export default async function HandoffPage({ params }: { params: { id: string; pageId: string } }) {
  const ctx = await getWbCtx();
  if (!ctx) redirect("/");

  let project: ProjectDto | null;
  let found: PageWithDoc | null = null;
  try {
    project = await getProject(ctx.orgId, params.id);
    if (project) found = await getPage(ctx.orgId, params.pageId);
  } catch (e) {
    if (isMissingStorage(e)) return <StorageMissing title="Website Projects" />;
    throw e;
  }
  if (!project || !found || found.page.projectId !== project.id) notFound();
  return (
    <HandoffClient projectId={project.id} pageId={found.page.id} projectName={project.name} pageTitle={found.page.title} />
  );
}
