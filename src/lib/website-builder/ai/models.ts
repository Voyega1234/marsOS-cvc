/**
 * Which model each Website Builder AI operation uses, and which operations may send images.
 * No OpenRouter or database import here: this file is pure so tests and the browser can use it.
 */
import type { AiOperation } from "./types";
import { OP } from "./types";

export const BUILD_MODEL_DEFAULT = "anthropic/claude-sonnet-5.5";

/** The model for build-quality operations. WB_AI_MODEL_BUILD overrides the default. */
export function buildModel(): string {
  return process.env.WB_AI_MODEL_BUILD?.trim() || BUILD_MODEL_DEFAULT;
}

export const BUILD_MODEL_OPS: ReadonlySet<AiOperation> = new Set<AiOperation>([
  OP.critique,
  OP.chatEdit,
  OP.sitePlan,
  OP.pageBuild,
  OP.pageRedesign,
]);

/** The model for an operation, or undefined when the app default applies. */
export function modelFor(op: AiOperation): string | undefined {
  return BUILD_MODEL_OPS.has(op) ? buildModel() : undefined;
}

/** Operations that may send images to the model. */
export const VISION_OPS: ReadonlySet<AiOperation> = new Set<AiOperation>([OP.chatEdit, OP.sitePlan, OP.pageBuild, OP.profileFill, OP.sampleScan]);

export const IMAGE_LIMITS = { count: 12, dataUrlChars: 2_000_000 } as const;

const DATA_URL = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

/** Returns null when the images are fine, otherwise a short problem text. */
export function checkImages(op: AiOperation, images: readonly string[] | undefined): string | null {
  if (!images || images.length === 0) return null;
  if (!VISION_OPS.has(op)) return "images are not allowed for this operation";
  if (images.length > IMAGE_LIMITS.count) return `too many images (max ${IMAGE_LIMITS.count})`;
  for (let i = 0; i < images.length; i++) {
    const url = images[i];
    if (typeof url !== "string" || !DATA_URL.test(url)) return `image ${i + 1} is not a base64 png, jpeg, webp or gif data URL`;
    if (url.length > IMAGE_LIMITS.dataUrlChars) return `image ${i + 1} is too large`;
  }
  return null;
}
