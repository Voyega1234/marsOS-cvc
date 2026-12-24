// Reads and writes a project's features (see projectFeatures.ts). No authorization here:
// callers check. No React cache(): the webhook and the cron use this outside a render.
import { prisma } from "@/lib/prisma";
import { PROJECT_FEATURES_TYPE, featuresFromConfig, type ProjectFeature } from "@/lib/line-tracking/projectFeatures";
import { projectNameFeatures } from "@/lib/line-tracking/projectRename";

/** The saved list, or null when the project has no row yet (its name then decides). */
export async function loadStoredProjectFeatures(projectId: string): Promise<ProjectFeature[] | null> {
  const row = await prisma.projectConnection.findUnique({
    where: { projectId_type: { projectId, type: PROJECT_FEATURES_TYPE } },
    select: { configJson: true },
  });
  return row ? featuresFromConfig(row.configJson) : null;
}

/** The features that are on for this project. */
export async function loadProjectFeatures(projectId: string, name: string): Promise<ProjectFeature[]> {
  return (await loadStoredProjectFeatures(projectId)) ?? projectNameFeatures(name);
}

export async function withProjectFeatures<T extends { id: string; name: string }>(
  project: T
): Promise<T & { features: ProjectFeature[] }> {
  return { ...project, features: await loadProjectFeatures(project.id, project.name) };
}

/** withProjectFeatures for a list, in one query. */
export async function withProjectFeaturesList<T extends { id: string; name: string }>(
  projects: readonly T[]
): Promise<(T & { features: ProjectFeature[] })[]> {
  const rows = await prisma.projectConnection.findMany({
    where: { type: PROJECT_FEATURES_TYPE, projectId: { in: projects.map((p) => p.id) } },
    select: { projectId: true, configJson: true },
  });
  const stored = new Map(rows.map((r) => [r.projectId, featuresFromConfig(r.configJson)]));
  return projects.map((p) => ({ ...p, features: stored.get(p.id) ?? projectNameFeatures(p.name) }));
}

export async function saveProjectFeatures(projectId: string, features: ProjectFeature[]): Promise<void> {
  const configJson = JSON.stringify({ features });
  await prisma.projectConnection.upsert({
    where: { projectId_type: { projectId, type: PROJECT_FEATURES_TYPE } },
    create: { projectId, type: PROJECT_FEATURES_TYPE, status: "NOT_CONNECTED", configJson },
    update: { configJson },
  });
}
