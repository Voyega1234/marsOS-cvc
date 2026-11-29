/**
 * Profile fill: which Company Profile fields the AI may complete, and the server-side guarantee that it cannot
 * touch the others. Pure functions, no server imports: the unit tests and the screen can use this file.
 */
import type { CompanyAnalysis } from "./parse";

export const PROFILE_FILL_KEYS = ["businessSummary", "services", "targetAudience", "toneOfVoice", "sellingPoints", "brandColors", "brandFonts"] as const;
export type ProfileFillKey = (typeof PROFILE_FILL_KEYS)[number];

/** The profile fields profile fill looks at. A CompanyProfileDto or a ProfileInput both fit. */
export interface ProfileLike {
  businessSummary?: string | null;
  services?: readonly string[] | null;
  targetAudience?: string | null;
  toneOfVoice?: string | null;
  sellingPoints?: readonly string[] | null;
  brandColors?: ReadonlyArray<{ name?: string | null; value?: string | null }> | null;
  brandFonts?: readonly string[] | null;
}

/** A summary shorter than this (after trim) counts as missing. */
export const MIN_SUMMARY_CHARS = 40;

const blank = (v: unknown): boolean => typeof v !== "string" || v.trim() === "";
const noStrings = (v: unknown): boolean => !Array.isArray(v) || !v.some((x) => typeof x === "string" && x.trim() !== "");

function isMissing(current: ProfileLike, key: ProfileFillKey): boolean {
  switch (key) {
    case "businessSummary":
      return typeof current.businessSummary !== "string" || current.businessSummary.trim().length < MIN_SUMMARY_CHARS;
    case "targetAudience":
    case "toneOfVoice":
      return blank(current[key]);
    case "services":
    case "sellingPoints":
    case "brandFonts":
      return noStrings(current[key]);
    case "brandColors":
      return !Array.isArray(current.brandColors) || !current.brandColors.some((c) => c && typeof c.value === "string" && c.value.trim() !== "");
  }
}

/** Fields the AI may fill: the missing ones plus the ones the user asked to rewrite. Fixed order. Unknown names in `rewrite` are ignored. */
export function profileFillTargets(current: ProfileLike, rewrite: readonly string[]): ProfileFillKey[] {
  const wanted = new Set(Array.isArray(rewrite) ? rewrite : []);
  return PROFILE_FILL_KEYS.filter((key) => wanted.has(key) || isMissing(current, key));
}

/** True when the user typed anything into the fields profile fill looks at. */
export function profileHasTypedContent(current: ProfileLike): boolean {
  return PROFILE_FILL_KEYS.some((key) => {
    if (key === "brandColors") return !isMissing(current, key);
    if (key === "businessSummary") return !blank(current.businessSummary);
    return !isMissing(current, key);
  });
}

/** Drops every profile key that is not a target. `unknown` is kept. AI output can never overwrite a field the user typed. */
export function keepOnlyTargets(analysis: CompanyAnalysis, targets: readonly ProfileFillKey[]): CompanyAnalysis {
  const out: CompanyAnalysis = { unknown: Array.isArray(analysis.unknown) ? analysis.unknown : [] };
  const allowed = new Set<string>(targets);
  const src = analysis as unknown as Record<string, unknown>;
  const dst = out as unknown as Record<string, unknown>;
  for (const key of PROFILE_FILL_KEYS) {
    if (allowed.has(key) && src[key] !== undefined) dst[key] = src[key];
  }
  return out;
}
