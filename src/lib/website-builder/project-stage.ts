/**
 * Keeps WbProject.status in step with what really happened.
 *
 * Before the client's approval: DRAFT (no page) -> DESIGNING (pages) -> IN_REVIEW (a usable review link exists),
 * and back when the pages or the links go away.
 * After it: APPROVED -> DEPLOYED (a FINAL push is live) -> HANDED_OVER (a handover finished), and back to APPROVED
 * when the FINAL push is rolled back.
 * The approval itself (-> APPROVED) and the unlock (-> IN_REVIEW) are written by reviews-server. ARCHIVED is never
 * touched here.
 */
import { prisma } from "@/lib/prisma";
import { earlyStageFor, stageFor, type PostApprovalStage, type PreApprovalStage } from "./steps";

/**
 * Best effort by design: the write that triggered this has already succeeded, so a failure here is logged and
 * never thrown. Returns the new status, or null when nothing changed.
 */
export async function syncProjectStage(orgId: string, projectId: string): Promise<PostApprovalStage | PreApprovalStage | null> {
  try {
    const where = { organizationId: orgId, projectId };
    const now = new Date();
    const [project, finalLive, handedOver, pages, openPreviews] = await Promise.all([
      prisma.wbProject.findFirst({ where: { id: projectId, organizationId: orgId }, select: { status: true } }),
      prisma.wbDeployment.count({ where: { ...where, kind: "FINAL", status: "DONE" } }),
      prisma.wbHandover.count({ where: { ...where, status: "DONE" } }),
      prisma.wbPage.count({ where }),
      prisma.wbPreview.count({ where: { ...where, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } }),
    ]);
    if (!project) return null;
    const late = stageFor(project.status, { finalLive: finalLive > 0, handedOver: handedOver > 0 });
    const target = late ?? earlyStageFor(project.status, { hasPages: pages > 0, openPreview: openPreviews > 0 });
    if (!target || target === project.status) return null;
    // Compare-and-set on the status read above: a concurrent approval change wins.
    // Before approval the project form is still editable and sends its revision back, so an automatic status
    // change must not make that save fail: the revision goes up only after approval (the project is locked then).
    const res = await prisma.wbProject.updateMany({
      where: { id: projectId, organizationId: orgId, status: project.status },
      data: late ? { status: target, revision: { increment: 1 } } : { status: target },
    });
    return res.count === 1 ? target : null;
  } catch (e) {
    console.error("[website-builder] could not update the project status:", e);
    return null;
  }
}
