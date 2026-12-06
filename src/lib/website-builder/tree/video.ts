/** YouTube URL parsing for the `video` widget. Pure and browser-safe. */

const ID_RE = /^[A-Za-z0-9_-]{11}$/;
const HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"]);

/** The 11-character video id of a YouTube URL (watch?v=, youtu.be/, /embed/, /shorts/), else null. */
export function youtubeId(url: string): string | null {
  if (typeof url !== "string" || url.length === 0 || url.length > 200) return null;
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split("/").filter((p) => p.length > 0);
  let id: string | undefined;
  if (host === "youtu.be" || host === "www.youtu.be") {
    id = parts[0];
  } else if (HOSTS.has(host)) {
    if (parts[0] === "watch") id = u.searchParams.get("v") ?? undefined;
    else if (parts[0] === "embed" || parts[0] === "shorts") id = parts[1];
  }
  return id !== undefined && ID_RE.test(id) ? id : null;
}
