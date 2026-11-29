/** The module workflow as plain steps, and the state of each step for one project. Pure. */
import type { ProjectProgress } from "./types";

export const WORKFLOW_STEPS = [
  { key: "profile", label: "Company Profile + DESIGN.md", hint: "ข้อมูลบริษัทและแนวทางแบรนด์ของลูกค้า" },
  { key: "agent", label: "AI Design Agent", hint: "AI ศึกษาลูกค้าและเสนอทิศทางการออกแบบ" },
  { key: "variants", label: "Design Variants", hint: "เลือกแบบหน้าแรกที่ชอบ" },
  { key: "designMd", label: "Project DESIGN.md", hint: "ระบบดีไซน์ของโปรเจกต์" },
  { key: "generate", label: "Generate Full Website", hint: "สร้างทุกหน้าของเว็บไซต์" },
  { key: "critique", label: "AI Design Critique", hint: "AI ตรวจและแนะนำการแก้ดีไซน์" },
  { key: "editing", label: "Visual Editing", hint: "แก้ไขหน้าด้วยตัวแก้ไขภาพ" },
  { key: "approval", label: "Client Preview & Approval", hint: "ส่งลิงก์ให้ลูกค้าดูและอนุมัติ" },
  { key: "push", label: "Push to WordPress", hint: "ส่งเว็บขึ้น WordPress ปลายทาง" },
  { key: "handover", label: "Handover & Disconnect", hint: "ส่งมอบงานและตัดการเชื่อมต่อ" },
] as const;

export type StepState = "done" | "current" | "todo";

export interface StepView {
  key: string;
  label: string;
  hint: string;
  state: StepState;
  /** Where the step is done; absent when there is no screen to open yet (for example no page to edit). */
  href?: string;
}

/** Anchors on the project page (ProjectDetailClient). */
export const PROJECT_AI_ANCHOR = "wb-project-ai";
export const PROJECT_PAGES_ANCHOR = "wb-project-pages";

/** The screen of each workflow step for one project. Pure. Ids are encoded, so an odd id can never change the path. */
export function projectStepHrefs(a: { projectId: string; customerId: string; firstPageId?: string | null }): Partial<Record<string, string>> {
  const base = `/website-builder/projects/${encodeURIComponent(a.projectId)}`;
  const ai = `${base}#${PROJECT_AI_ANCHOR}`;
  const pages = `${base}#${PROJECT_PAGES_ANCHOR}`;
  const editor = a.firstPageId ? `${base}/pages/${encodeURIComponent(a.firstPageId)}` : pages;
  return {
    profile: `/website-builder/customers/${encodeURIComponent(a.customerId)}`,
    agent: ai,
    variants: ai,
    designMd: "/website-builder/design-library",
    generate: pages,
    critique: editor,
    editing: editor,
    approval: `${base}/review`,
    push: `${base}/push`,
    handover: `${base}/handover`,
  };
}

/** Real data in, a state per step out. The first step that is not done is "current". */
export function computeProjectSteps(p: ProjectProgress, hrefs: Partial<Record<string, string>> = {}): StepView[] {
  const done: Record<string, boolean> = {
    profile: p.hasProfile,
    agent: p.variantCount > 0,
    variants: p.hasSelectedVariant,
    designMd: p.hasDesignMd,
    generate: p.pageCount > 0,
    critique: p.critiqueCount > 0,
    editing: p.pageVersionCount > 0,
    approval: p.approved,
    push: p.deployedCount > 0,
    handover: p.handoverCompleted,
  };
  let currentTaken = false;
  return WORKFLOW_STEPS.map((s) => {
    let state: StepState = "todo";
    if (done[s.key]) state = "done";
    else if (!currentTaken) {
      state = "current";
      currentTaken = true;
    }
    const href = hrefs[s.key];
    return { key: s.key, label: s.label, hint: s.hint, state, ...(href ? { href } : {}) };
  });
}

export type PostApprovalStage = "APPROVED" | "DEPLOYED" | "HANDED_OVER";

const POST_APPROVAL: PostApprovalStage[] = ["APPROVED", "DEPLOYED", "HANDED_OVER"];

/**
 * The project status the facts ask for once the client has approved, or null when the current status is not one
 * of the three (DRAFT, DESIGNING, IN_REVIEW and ARCHIVED are never changed by a push or a handover). Pure.
 */
export function stageFor(current: string, facts: { finalLive: boolean; handedOver: boolean }): PostApprovalStage | null {
  if (POST_APPROVAL.indexOf(current as PostApprovalStage) < 0) return null;
  if (facts.handedOver) return "HANDED_OVER";
  return facts.finalLive ? "DEPLOYED" : "APPROVED";
}

export type PreApprovalStage = "DRAFT" | "DESIGNING" | "IN_REVIEW";

const PRE_APPROVAL: PreApprovalStage[] = ["DRAFT", "DESIGNING", "IN_REVIEW"];

/**
 * The project status the facts ask for before the client's approval, or null when the current status is not one
 * of the three (an approved, deployed, handed-over or archived project is never moved by a page or a review link).
 * No page = DRAFT, pages = DESIGNING, pages and a usable review link = IN_REVIEW. Pure.
 */
export function earlyStageFor(current: string, facts: { hasPages: boolean; openPreview: boolean }): PreApprovalStage | null {
  if (PRE_APPROVAL.indexOf(current as PreApprovalStage) < 0) return null;
  if (!facts.hasPages) return "DRAFT";
  return facts.openPreview ? "IN_REVIEW" : "DESIGNING";
}
