import { notFound, redirect } from "next/navigation";
import PushClient from "@/components/website-builder/push/PushClient";
import StorageMissing from "@/components/website-builder/StorageMissing";
import { getWbCtx } from "@/lib/website-builder/server";
import { isMissingStorage } from "@/lib/website-builder/util";
import { getProject } from "@/lib/website-builder/projects-server";
import type { ProjectDto } from "@/lib/website-builder/types";

export const dynamic = "force-dynamic";

export default async function ProjectPushPage({ params }: { params: { id: string } }) {
  const ctx = await getWbCtx();
  if (!ctx) redirect("/");

  let project: ProjectDto | null;
  try {
    project = await getProject(ctx.orgId, params.id);
  } catch (e) {
    if (isMissingStorage(e)) return <StorageMissing title="Push ขึ้นเว็บ" />;
    throw e;
  }
  if (!project) notFound();
  return <PushClient projectId={project.id} projectName={project.name} isAdmin={ctx.isAdmin} />;
}
