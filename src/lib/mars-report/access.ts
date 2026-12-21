/** Mars Report is for the internal team: every role except CLIENT. */
export function canUseMarsReport(role: string | null | undefined): boolean {
  return !!role && role !== "CLIENT";
}
