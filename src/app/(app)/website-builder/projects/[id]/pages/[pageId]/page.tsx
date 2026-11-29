import { notFound, redirect } from "next/navigation";
import EditorClient from "@/components/website-builder/editor/EditorClient";
import StorageMissing from "@/components/website-builder/StorageMissing";
import { getWbCtx } from "@/lib/website-builder/server";
import { isMissingStorage } from "@/lib/website-builder/util";
import { getProject } from "@/lib/website-builder/projects-server";
import type { ProjectDto } from "@/lib/website-builder/types";

export const dynamic = "force-dynamic";

export default async function PageEditorPage({ params }: { params: { id: string; pageId: string } }) {
  const ctx = await getWbCtx();
  if (!ctx) redirect("/");

  let project: ProjectDto | null;
  try {
    project = await getProject(ctx.orgId, params.id);
  } catch (e) {
    if (isMissingStorage(e)) return <StorageMissing title="Website Projects" />;
    throw e;
  }
  if (!project) notFound();
  return <EditorClient projectId={project.id} pageId={params.pageId} projectName={project.name} />;
}
