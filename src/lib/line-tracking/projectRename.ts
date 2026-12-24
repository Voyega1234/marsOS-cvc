// Rules for renaming a project (fixing a typo in its name). Pure, so it can be tested
// (projectRename.test.ts); renameProjectAction in actions.ts does the I/O.
//
// A rename never turns a feature on or off: see featuresToKeepOnRename.
import { PROJECT_FEATURES, type ProjectFeature } from "./projectFeatures";
import { isAutoPaidProject } from "./services/autoPaidProjects";
import { isConvertCakeProject } from "./services/convertCakeSheetPlan";
import { isStatusImportProject } from "./services/statusImportProjects";

export const PROJECT_NAME_MAX = 100;

export const PROJECT_NAME_FEATURE_LABEL: Record<ProjectFeature, string> = {
  AUTO_PAID: "ปิดการขายเป็น PAID อัตโนมัติจากสลิป/PDF และสถานะ BOOKED (KOWA CCTV)",
  STATUS_IMPORT: "นำเข้าสถานะ Lead จากไฟล์รายชื่อลูกค้า (Mfactors)",
  CONVERT_CAKE_SHEET: "ซิงก์สถานะ Lead จาก Google Sheet ของ Convert Cake",
};

/** The features a project with this name gets while it has none saved. */
export function projectNameFeatures(name: string): ProjectFeature[] {
  const project = { name };
  const on: Record<ProjectFeature, boolean> = {
    AUTO_PAID: isAutoPaidProject(project),
    STATUS_IMPORT: isStatusImportProject(project),
    CONVERT_CAKE_SHEET: isConvertCakeProject(project),
  };
  return PROJECT_FEATURES.filter((f) => on[f]);
}

export type ProjectRenameError = "empty" | "too_long";

export const PROJECT_RENAME_ERROR_TEXT: Record<ProjectRenameError, string> = {
  empty: "กรุณาใส่ชื่อโปรเจกต์",
  too_long: `ชื่อโปรเจกต์ยาวได้ไม่เกิน ${PROJECT_NAME_MAX} ตัวอักษร`,
};

export type ProjectRenamePlan =
  | { kind: "error"; code: ProjectRenameError }
  | { kind: "unchanged" }
  | { kind: "rename"; name: string };

/**
 * What saving `rawName` over `currentName` would do. The new name is trimmed; a name that
 * is the same after trimming is "unchanged".
 */
export function planProjectRename(currentName: string, rawName: unknown): ProjectRenamePlan {
  const name = typeof rawName === "string" ? rawName.trim() : "";
  if (!name) return { kind: "error", code: "empty" };
  if (Array.from(name).length > PROJECT_NAME_MAX) return { kind: "error", code: "too_long" };
  if (name === currentName) return { kind: "unchanged" };
  return { kind: "rename", name };
}

/**
 * The feature list to save with a rename so that the project keeps exactly what it has now,
 * or null when nothing needs saving (no saved list and neither name switches a feature).
 * `stored` is the saved list, or null when the project has none.
 */
export function featuresToKeepOnRename(
  currentName: string,
  newName: string,
  stored: ProjectFeature[] | null
): ProjectFeature[] | null {
  if (stored) return stored;
  const before = projectNameFeatures(currentName);
  return before.length || projectNameFeatures(newName).length ? before : null;
}
