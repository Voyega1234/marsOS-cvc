/** Local SEO is for the internal team: every role except CLIENT. */
export function canUseLocalSeo(role: string | null | undefined): boolean {
  return !!role && role !== "CLIENT";
}
