import { notFound, redirect } from "next/navigation";
import HandoverClient from "@/components/website-builder/handover/HandoverClient";
import StorageMissing from "@/components/website-builder/StorageMissing";
import { prisma } from "@/lib/prisma";
import { getWbCtx } from "@/lib/website-builder/server";
import { isMissingStorage } from "@/lib/website-builder/util";
import { getProject } from "@/lib/website-builder/projects-server";
import { listHandovers } from "@/lib/website-builder/handover-server";
import { isQaApproved, isRolledBack } from "@/lib/website-builder/handover-logic";
import type { HandoverDto } from "@/lib/website-builder/deploy-types";
import type { ProjectDto } from "@/lib/website-builder/types";

export const dynamic = "force-dynamic";

export default async function ProjectHandoverPage({ params }: { params: { id: string } }) {
  const ctx = await getWbCtx();
  if (!ctx) redirect("/");

  let project: ProjectDto | null;
  let latest: HandoverDto | null = null;
  let finalDeployment: { id: string; siteUrl: string; qaApproved: boolean } | null = null;
  try {
    project = await getProject(ctx.orgId, params.id);
    if (project) {
      const list = await listHandovers(ctx.orgId, { projectId: project.id });
      latest = list.length > 0 ? list[0] : null;
      const dep = await prisma.wbDeployment.findFirst({
        where: { organizationId: ctx.orgId, projectId: project.id, kind: "FINAL", status: "DONE" },
        orderBy: [{ createdAt: "desc" }],
        select: { id: true, connectionId: true, qa: true, result: true },
      });
      if (dep && !isRolledBack(dep.result)) {
        const conn = await prisma.wbWpConnection.findFirst({ where: { id: dep.connectionId, organizationId: ctx.orgId }, select: { siteUrl: true } });
        finalDeployment = { id: dep.id, siteUrl: conn ? conn.siteUrl : "", qaApproved: isQaApproved(dep.qa) };
      }
    }
  } catch (e) {
    if (isMissingStorage(e)) return <StorageMissing title="Handover" />;
    throw e;
  }
  if (!project) notFound();
  return <HandoverClient projectId={project.id} projectName={project.name} initial={latest} finalDeployment={finalDeployment} />;
}
