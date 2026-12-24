/**
 * A PAUSED project records nothing: no click, visit, short-link count, LINE user or lead.
 * Links keep taking real visitors to LINE.
 */
export function isTrackingPaused(project: { status: string }): boolean {
  return project.status === "PAUSED";
}
