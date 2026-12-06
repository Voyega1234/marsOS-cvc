/** The seven stages of one project, in order, and the pure helpers around them. */
import type { ProjectProgress } from "./types";

export type FlowStageKey = "profile" | "design" | "build" | "pages" | "review" | "push" | "handover";

export interface FlowStageDef {
  key: FlowStageKey;
  number: number;
  label: string;
  /** Path below /website-builder/projects/<id>. */
  suffix: string;
}

export const FLOW_STAGES: readonly FlowStageDef[] = [
  { key: "profile", number: 1, label: "ข้อมูลลูกค้า", suffix: "/profile" },
  { key: "design", number: 2, label: "ทิศทางดีไซน์", suffix: "/design" },
  { key: "build", number: 3, label: "สร้างเว็บด้วย AI", suffix: "/build" },
  { key: "pages", number: 4, label: "แก้ไขหน้า", suffix: "/pages" },
  { key: "review", number: 5, label: "ลูกค้าตรวจ", suffix: "/review" },
  { key: "push", number: 6, label: "ขึ้น WordPress", suffix: "/push" },
  { key: "handover", number: 7, label: "ส่งมอบ", suffix: "/handover" },
];

export interface FlowStageView {
  key: FlowStageKey;
  number: number;
  label: string;
  done: boolean;
}

const baseOf = (projectId: string) => `/website-builder/projects/${encodeURIComponent(projectId)}`;

export function stageDef(key: FlowStageKey): FlowStageDef {
  return FLOW_STAGES.find((s) => s.key === key) ?? FLOW_STAGES[0];
}

export function stageHref(projectId: string, key: FlowStageKey): string {
  return baseOf(projectId) + stageDef(key).suffix;
}

export function flowStages(p: ProjectProgress): FlowStageView[] {
  const done: Record<FlowStageKey, boolean> = {
    profile: p.hasProfile,
    design: p.hasSelectedVariant || p.hasDesignMd,
    build: p.pageCount > 0,
    pages: p.pageVersionCount > 0,
    review: p.approved,
    push: p.deployedCount > 0,
    handover: p.handoverCompleted,
  };
  return FLOW_STAGES.map((s) => ({ key: s.key, number: s.number, label: s.label, done: done[s.key] }));
}

/** Which stage a path belongs to. The project root and unknown paths give null. */
export function stageForPath(pathname: string, projectId: string): { key: FlowStageKey; isEditor: boolean } | null {
  const bases = [baseOf(projectId), `/website-builder/projects/${projectId}`];
  let rest: string | null = null;
  for (const b of bases) {
    if (pathname === b || pathname.startsWith(b + "/")) { rest = pathname.slice(b.length); break; }
  }
  if (rest === null) return null;
  const clean = rest.split(/[?#]/)[0].replace(/\/+$/, "");
  if (clean === "") return null;
  if (clean === "/pages") return { key: "pages", isEditor: false };
  if (clean.startsWith("/pages/")) return { key: "pages", isEditor: true };
  for (const s of FLOW_STAGES) {
    if (clean === s.suffix || clean.startsWith(s.suffix + "/")) return { key: s.key, isEditor: false };
  }
  return null;
}

export function nextStage(key: FlowStageKey): FlowStageKey | null {
  const i = FLOW_STAGES.findIndex((s) => s.key === key);
  return i >= 0 && i < FLOW_STAGES.length - 1 ? FLOW_STAGES[i + 1].key : null;
}

export function prevStage(key: FlowStageKey): FlowStageKey | null {
  const i = FLOW_STAGES.findIndex((s) => s.key === key);
  return i > 0 ? FLOW_STAGES[i - 1].key : null;
}

/** The first stage that is not done, or the last one when everything is done. */
export function firstOpenStage(stages: { key: FlowStageKey; done: boolean }[]): FlowStageKey {
  const open = stages.find((s) => !s.done);
  if (open) return open.key;
  return stages.length ? stages[stages.length - 1].key : FLOW_STAGES[FLOW_STAGES.length - 1].key;
}

/** A returnTo value is only trusted when it is a short path inside the module. */
export function safeReturnTo(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.length > 300) return null;
  if (!value.startsWith("/website-builder/")) return null;
  if (value.indexOf("//") >= 0 || value.indexOf("\\") >= 0) return null;
  const q = value.indexOf("?");
  const head = q >= 0 ? value.slice(0, q) : value;
  if (head.indexOf(":") >= 0) return null;
  return value;
}

export function flowStageLabel(key: FlowStageKey): string {
  return stageDef(key).label;
}
