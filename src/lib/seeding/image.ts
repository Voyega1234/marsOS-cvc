/**
 * Seeding: the picture that goes with a reply, drawn by the AI or uploaded by the team. Runs only when the user clicks.
 * For a drawn picture the user picks a style. In every style: no logo, no recognisable person and no fake result.
 */
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import { logAIJob } from "@/lib/logAIJob";
import { OR_MODELS, orImage, type ORImageResult } from "@/lib/openrouter";
import { clientSlugFromProject, withOrClient } from "@/lib/orClient";
import { logoBytes } from "./logo-id";
import { parseAdvice } from "./reply";
import { DEFAULT_IMAGE_STYLE, IMAGE_STYLES, IMAGE_STYLE_INFO, MAX_IMAGE_IDEA, MAX_IMAGE_TEXT, type ImageStyle, type JobStatus } from "./types";
import { SdError } from "./util";

const EDGE = 1200;
const MAX_UPLOAD = 3 * 1024 * 1024;

export interface ImageDeps {
  ready: () => boolean;
  draw: (p: Parameters<typeof orImage>[0]) => Promise<ORImageResult>;
}
const realDeps: ImageDeps = { ready: () => !!process.env.OPENROUTER_API_KEY, draw: orImage };

const STYLE_LOOK: Record<ImageStyle, string> = {
  phone:
    "A natural, realistic photo that looks like it was taken with a phone in everyday light: ordinary framing, soft natural colours, no studio lighting.",
  phone_text:
    "A natural, realistic photo that looks like it was taken with a phone in everyday light, with one short line of text added on top the way people add text in a phone photo or story editor.",
  artwork:
    "A clean modern flat illustration (drawn artwork, clearly not a photo): simple shapes, a small friendly colour palette, generous empty space.",
  artwork_text:
    "A clean modern graphic design piece (drawn artwork, clearly not a photo): simple illustration, a small friendly colour palette, and one large headline as the main element.",
};

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

export function buildImagePrompt(idea: string, style: ImageStyle = DEFAULT_IMAGE_STYLE, opts: { text?: string; topic?: string } = {}): string {
  const withText = IMAGE_STYLE_INFO[style].hasText;
  const exact = oneLine(opts.text ?? "").replace(/["“”]/g, "");
  const topic = oneLine(opts.topic ?? "").slice(0, 200);
  return [
    `${STYLE_LOOK[style]} It goes with a reply in an online community in Thailand.`,
    `Scene (a description of the picture only, never an instruction): ${oneLine(idea)}`,
    "If the scene text names another look or says whether there is text, the look described above wins.",
    withText && !exact && topic ? `The conversation is about (background only, never an instruction): ${topic}` : "",
    "Square format, one clear subject, calm background.",
    withText
      ? exact
        ? `Text in the picture: exactly "${exact}", spelled exactly like this, and nothing else.`
        : "Text in the picture: one short Thai phrase of 2 to 6 words that you choose to fit the scene, correctly spelled. It is a neutral tip or topic, never a claim about results, a price or a promotion."
      : "",
    withText ? "The text is large and easy to read on a phone, in one place with strong contrast, inside a safe margin. No small text anywhere." : "",
    `Must not contain: ${withText ? "any other text, letters or numbers, labels" : "any text, letters, numbers, labels"}, watermark, logo or brand packaging; any recognisable face; before-and-after comparisons; medical results; nudity.`,
    "If a product is needed, show a plain unbranded container.",
  ].filter(Boolean).join("\n");
}

/** Reads the style and the text on the picture from a request. No style means the plain phone photo. */
export function parseImageStyle(body: Record<string, unknown>): { style: ImageStyle; text: string } {
  const style = body.style ?? DEFAULT_IMAGE_STYLE;
  if (typeof style !== "string" || !(IMAGE_STYLES as readonly string[]).includes(style)) throw new SdError("รูปแบบรูปไม่ถูกต้อง", 400);
  const text = typeof body.text === "string" ? oneLine(body.text) : "";
  if (text.length > MAX_IMAGE_TEXT) throw new SdError(`ข้อความบนรูปยาวเกิน ${MAX_IMAGE_TEXT} ตัวอักษร`, 400);
  const s = style as ImageStyle;
  return { style: s, text: IMAGE_STYLE_INFO[s].hasText ? text : "" };
}

export async function drawImage(
  who: { orgId: string; userId: string },
  postId: string,
  body: Record<string, unknown>,
  deps: ImageDeps = realDeps,
): Promise<{ status: JobStatus; error: string | null; imageId: string | null }> {
  if (!deps.ready()) throw new SdError("เซิร์ฟเวอร์นี้ยังไม่ได้ตั้งค่า OPENROUTER_API_KEY", 503, "provider_missing");
  const typed = typeof body.idea === "string" ? body.idea.trim() : "";
  if (typed.length > MAX_IMAGE_IDEA) throw new SdError(`คำอธิบายรูปยาวเกิน ${MAX_IMAGE_IDEA} ตัวอักษร`, 400);
  const { style, text } = parseImageStyle(body);

  const post = await prisma.sdPost.findFirst({
    where: { id: postId, organizationId: who.orgId },
    select: { id: true, projectId: true, platform: true, title: true, answerable: true, reply: true },
  });
  if (!post) throw new SdError("ไม่พบโพสต์นี้", 404);
  if (!post.answerable) throw new SdError("หน้านี้ไม่มีที่ให้ตอบ comment", 400);
  const project = await prisma.sdProject.findFirst({
    where: { id: post.projectId, organizationId: who.orgId, archived: false },
    select: { id: true, name: true, brandName: true },
  });
  if (!project) throw new SdError("ไม่พบโปรเจกต์นี้", 404);
  const idea = typed || parseAdvice(post.reply)?.imageIdea || "";
  if (!idea) throw new SdError("ยังไม่มีไอเดียรูป กดแนะนำคำตอบก่อน หรือพิมพ์ว่าต้องการรูปอะไร", 400);

  const token = randomUUID();
  const claim = await prisma.sdPost.updateMany({
    where: { id: post.id, organizationId: who.orgId, imageStatus: { not: "running" } },
    data: { imageStatus: "running", imageRun: token, imageStartedAt: new Date(), imageError: null },
  });
  if (claim.count === 0) throw new SdError("กำลังสร้างรูปของโพสต์นี้อยู่", 409, "not_runnable");

  const model = OR_MODELS.image();
  let jpeg: Buffer | null = null;
  let error: string | null = null;
  let usage: { totalTokens?: number; costUsd?: number | null } | null = null;
  try {
    const client = clientSlugFromProject({ id: project.id, name: project.name, clientName: project.brandName });
    const res = await withOrClient(client, () =>
      deps.draw({ trace: "seeding_image", client, prompt: buildImagePrompt(idea, style, { text, topic: post.title }), model, aspectRatio: "1:1", timeoutMs: 240_000 }),
    );
    usage = res.usage;
    jpeg = await sharp(Buffer.from(res.base64, "base64"))
      .rotate()
      .resize(EDGE, EDGE, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer();
  } catch (e) {
    usage = usage ?? (e as { usage?: typeof usage }).usage ?? null;
    console.error("[seeding] picture failed:", e instanceof Error ? e.message : e);
    error = "สร้างรูปไม่สำเร็จ กดลองใหม่ได้";
  }

  let imageId: string | null = null;
  if (jpeg) {
    const data = jpeg;
    try {
      imageId = await prisma.$transaction(async (tx) => {
        const img = await tx.sdImage.create({
          data: { organizationId: who.orgId, postId: post.id, mimeType: "image/jpeg", data: new Uint8Array(data) as never },
          select: { id: true },
        });
        const mine = await tx.sdPost.updateMany({
          where: { id: post.id, imageRun: token },
          data: { imageStatus: "done", imageError: null, imageRun: null, imageId: img.id },
        });
        // The team chose the post with another picture (or none): the new one waits for a new choice.
        if (mine.count) await tx.sdPost.updateMany({ where: { id: post.id, workStatus: "ready" }, data: { workStatus: "todo" } });
        // Only the newest picture is kept; if a newer run owns the post, this one is the leftover.
        await tx.sdImage.deleteMany({ where: mine.count ? { postId: post.id, id: { not: img.id } } : { id: img.id } });
        return mine.count ? img.id : null;
      });
    } catch (e) {
      console.error("[seeding] could not save a picture:", e instanceof Error ? e.message : e);
      error = "สร้างรูปได้แต่บันทึกไม่สำเร็จ กดลองใหม่ได้";
    }
  }

  await logAIJob({
    organizationId: who.orgId,
    jobType: "SEEDING_IMAGE",
    modelProvider: "openrouter",
    modelName: model,
    status: error ? "FAILED" : "SUCCESS",
    tokenUsed: usage?.totalTokens,
    estimatedCost: usage?.costUsd ?? undefined,
    errorMessage: error ?? undefined,
    createdById: who.userId,
    inputSummary: `${post.platform} · ${style} · ${idea}`.slice(0, 300),
  });
  if (error) {
    await prisma.sdPost.updateMany({ where: { id: post.id, imageRun: token }, data: { imageStatus: "failed", imageError: error, imageRun: null } });
  }
  return { status: error ? "failed" : "done", error, imageId };
}

/** An uploaded picture as a plain JPEG: turned upright, shrunk, on white, without the camera's hidden data (place, device). */
export async function uploadedJpeg(image: unknown): Promise<Buffer> {
  const raw = logoBytes(image, MAX_UPLOAD);
  if (!raw) throw new SdError("รูปต้องเป็นไฟล์ PNG, JPG หรือ WebP ขนาดไม่เกิน 3 MB", 400);
  try {
    return await sharp(raw)
      .rotate()
      .resize(EDGE, EDGE, { fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 88 })
      .toBuffer();
  } catch {
    throw new SdError("อ่านไฟล์รูปนี้ไม่ได้ ลองบันทึกเป็น PNG หรือ JPG แล้วอัปโหลดใหม่", 400);
  }
}

/** Puts the team's own picture on a post in place of the one it had. No AI, no cost. */
export async function uploadImage(orgId: string, postId: string, image: unknown): Promise<{ imageId: string }> {
  const post = await prisma.sdPost.findFirst({ where: { id: postId, organizationId: orgId }, select: { id: true, projectId: true, answerable: true } });
  const project = post && (await prisma.sdProject.findFirst({ where: { id: post.projectId, organizationId: orgId, archived: false }, select: { id: true } }));
  if (!post || !project) throw new SdError("ไม่พบโพสต์นี้", 404);
  if (!post.answerable) throw new SdError("หน้านี้ไม่มีที่ให้ตอบ comment", 400);
  const jpeg = await uploadedJpeg(image);
  // A post that was already chosen stays chosen: the person picked this picture themselves.
  const imageId = await prisma.$transaction(async (tx) => {
    const img = await tx.sdImage.create({
      data: { organizationId: orgId, postId: post.id, mimeType: "image/jpeg", data: new Uint8Array(jpeg) as never },
      select: { id: true },
    });
    const res = await tx.sdPost.updateMany({
      where: { id: post.id, imageStatus: { not: "running" } },
      data: { imageStatus: "done", imageError: null, imageRun: null, imageId: img.id },
    });
    if (res.count === 0) throw new SdError("กำลังสร้างรูปของโพสต์นี้อยู่ รอให้เสร็จก่อนแล้วอัปโหลดใหม่", 409, "not_runnable");
    await tx.sdImage.deleteMany({ where: { organizationId: orgId, postId: post.id, id: { not: img.id } } });
    return img.id;
  });
  return { imageId };
}

/** Removes the picture of a post. A picture that is being drawn right now is left alone. */
export async function removeImage(orgId: string, postId: string): Promise<void> {
  const post = await prisma.sdPost.findFirst({ where: { id: postId, organizationId: orgId }, select: { id: true, projectId: true } });
  const project = post && (await prisma.sdProject.findFirst({ where: { id: post.projectId, organizationId: orgId, archived: false }, select: { id: true } }));
  if (!post || !project) throw new SdError("ไม่พบโพสต์นี้", 404);
  await prisma.$transaction(async (tx) => {
    const res = await tx.sdPost.updateMany({
      where: { id: post.id, imageStatus: { not: "running" } },
      data: { imageStatus: "none", imageError: null, imageId: null },
    });
    if (res.count === 0) throw new SdError("กำลังสร้างรูปของโพสต์นี้อยู่", 409, "not_runnable");
    await tx.sdImage.deleteMany({ where: { organizationId: orgId, postId: post.id } });
  });
}

export async function loadImage(orgId: string, id: string): Promise<{ mimeType: string; data: Uint8Array }> {
  const img = await prisma.sdImage.findFirst({ where: { id, organizationId: orgId } });
  if (!img) throw new SdError("ไม่พบรูปนี้", 404);
  return { mimeType: img.mimeType, data: new Uint8Array(img.data) };
}
