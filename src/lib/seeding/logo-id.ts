/** Seeding: the project logo is kept as one picture row; its id sits in the project's settings JSON. Pure. */

/** The logo id in the stored settings, or null when none is set. */
export function logoIdOf(stored: unknown): string | null {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return null;
  const v = (stored as { logoId?: unknown }).logoId;
  return typeof v === "string" && /^[\w-]{1,64}$/.test(v) ? v : null;
}

/** The `postId` a logo row carries, so that it never mixes with the picture of a post. */
export function logoKey(projectId: string): string {
  return `project-logo:${projectId}`;
}

const DATA_URL = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

/** The bytes of an uploaded picture. Only PNG, JPEG and WebP; SVG can carry a script and is refused. */
export function logoBytes(v: unknown, maxBytes: number): Buffer | null {
  if (typeof v !== "string" || v.length > Math.ceil(maxBytes / 3) * 4 + 64) return null;
  const m = DATA_URL.exec(v);
  if (!m) return null;
  const buf = Buffer.from(m[2], "base64");
  return buf.length > 0 && buf.length <= maxBytes ? buf : null;
}
