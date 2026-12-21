/** Seeding is for the internal team: every role except CLIENT. */
export function canUseSeeding(role: string | null | undefined): boolean {
  return !!role && role !== "CLIENT";
}
