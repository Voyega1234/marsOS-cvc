/**
 * The resolved design system of one project: the single place that turns the stored library tokens plus the brand
 * overrides into the values the compiler, the preview renderer and the hand-off engines consume.
 * Imports nothing from @/lib/auth. Every query filters by organizationId (inside getProjectDesignSystem).
 */
import { resolveDesignSystem } from "./design-system-resolve";
import { getProjectDesignSystem } from "./design-system-server";
import type { ProjectDesignSystemDto } from "./design-library-types";
import type { ResolvedDesignSystem } from "./elementor/types";

export interface ProjectDesign {
  system: ProjectDesignSystemDto;
  ds: ResolvedDesignSystem;
}

/** A project without a chosen style still resolves to a complete, readable default system. */
export async function getProjectDesign(orgId: string, projectId: string): Promise<ProjectDesign> {
  const system = await getProjectDesignSystem(orgId, projectId);
  return { system, ds: resolveDesignSystem(system.tokens, system.overrides) };
}
