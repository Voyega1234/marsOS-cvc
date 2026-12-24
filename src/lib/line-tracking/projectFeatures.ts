// Client-specific features switched on per project. Client-safe: no database here
// (reading and writing is in services/projectFeatures.ts).
//
// They are stored in one lt_project_connection row of type PROJECT_FEATURES that stays
// NOT_CONNECTED, like PROJECT_LOGO: no new table or column. A project without the row
// still gets its features from its name, so projects from before the row behave the same.

export const PROJECT_FEATURES = ["AUTO_PAID", "STATUS_IMPORT", "CONVERT_CAKE_SHEET"] as const;
export type ProjectFeature = (typeof PROJECT_FEATURES)[number];

export const PROJECT_FEATURES_TYPE = "PROJECT_FEATURES";

/** The known features in `values`, once each, in the order of PROJECT_FEATURES. */
export function normalizeProjectFeatures(values: readonly unknown[]): ProjectFeature[] {
  return PROJECT_FEATURES.filter((f) => values.includes(f));
}

/** Reads the stored row's configJson. Anything unexpected reads as "no features". */
export function featuresFromConfig(configJson: string | null | undefined): ProjectFeature[] {
  if (!configJson) return [];
  try {
    const value: unknown = JSON.parse(configJson);
    if (typeof value !== "object" || value === null || !("features" in value)) return [];
    return Array.isArray(value.features) ? normalizeProjectFeatures(value.features) : [];
  } catch {
    return [];
  }
}
