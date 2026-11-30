/**
 * Website Monitor: who may open the module.
 * Every signed-in role except CLIENT, and every one of them may save Settings.
 * Pure functions with no imports, so both server and client code can use them.
 */

export function canUseWebsiteMonitor(role: string | null | undefined): boolean {
  return !!role && role !== "CLIENT";
}
