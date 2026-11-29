/** Numbers and recent projects for the module overview page. Every function takes the organization id first. */
import { prisma } from "@/lib/prisma";
import { CONNECTION_STATUSES, PROJECT_STATUSES, type ConnectionStatus, type OverviewDto, type ProjectStatus } from "./types";
import { customerNames, toProjectDto } from "./projects-server";

export async function getOverview(orgId: string): Promise<OverviewDto> {
  const [customersActive, projectGroups, connGroups, openComments, recent] = await Promise.all([
    prisma.wbCustomer.count({ where: { organizationId: orgId, status: "ACTIVE" } }),
    prisma.wbProject.groupBy({ by: ["status"], where: { organizationId: orgId }, _count: { _all: true } }),
    prisma.wbWpConnection.groupBy({ by: ["status"], where: { organizationId: orgId }, _count: { _all: true } }),
    prisma.wbComment.count({ where: { organizationId: orgId, status: "OPEN" } }),
    prisma.wbProject.findMany({
      where: { organizationId: orgId, status: { not: "ARCHIVED" } },
      orderBy: { updatedAt: "desc" },
      take: 8,
    }),
  ]);
  const projectsByStatus = Object.fromEntries(PROJECT_STATUSES.map((s) => [s, 0])) as Record<ProjectStatus, number>;
  for (const g of projectGroups) if (g.status in projectsByStatus) projectsByStatus[g.status as ProjectStatus] = g._count._all;
  const connectionsByStatus = Object.fromEntries(CONNECTION_STATUSES.map((s) => [s, 0])) as Record<ConnectionStatus, number>;
  for (const g of connGroups) if (g.status in connectionsByStatus) connectionsByStatus[g.status as ConnectionStatus] = g._count._all;
  const names = await customerNames(orgId, recent.map((r) => r.customerId));
  return {
    customersActive,
    projectsByStatus,
    projectsTotal: Object.values(projectsByStatus).reduce((a, b) => a + b, 0),
    connectionsByStatus,
    openComments,
    pendingApprovals: projectsByStatus.IN_REVIEW,
    recentProjects: recent.map((r) => toProjectDto(r, names.get(r.customerId) ?? "")),
  };
}
