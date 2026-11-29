/**
 * Google Docs / Sheets / Slides link parsing. Pure.
 * Only the document id is kept from the user's URL; the export URL is rebuilt from it, so nothing else the
 * user typed (host tricks, query strings, fragments) ever reaches the fetch.
 */
export type GoogleKind = "google_doc" | "google_sheet" | "google_slides";

export interface GoogleLink {
  kind: GoogleKind;
  id: string;
  exportUrl: string;
  fallbackExportUrl?: string;
}

const ID = "([A-Za-z0-9_-]{20,100})";
const PATTERNS: { kind: GoogleKind; product: string; re: RegExp }[] = [
  { kind: "google_doc", product: "document", re: new RegExp(`^/document(?:/u/\\d{1,3})?/d/${ID}(?:/|$)`) },
  { kind: "google_sheet", product: "spreadsheets", re: new RegExp(`^/spreadsheets(?:/u/\\d{1,3})?/d/${ID}(?:/|$)`) },
  { kind: "google_slides", product: "presentation", re: new RegExp(`^/presentation(?:/u/\\d{1,3})?/d/${ID}(?:/|$)`) },
];

export function parseGoogleLink(raw: string): GoogleLink | null {
  if (typeof raw !== "string" || raw.length > 2000) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.hostname !== "docs.google.com") return null;
  if (u.username !== "" || u.password !== "" || u.port !== "") return null;
  for (const p of PATTERNS) {
    const m = p.re.exec(u.pathname);
    if (!m) continue;
    const id = m[1];
    const base = `https://docs.google.com/${p.product}/d/${id}`;
    if (p.kind === "google_doc") return { kind: p.kind, id, exportUrl: `${base}/export?format=txt` };
    if (p.kind === "google_sheet") {
      const gid = /(?:^|[?&])gid=(\d{1,12})(?:&|$)/.exec(u.search)?.[1] ?? /(?:^#|&)gid=(\d{1,12})(?:&|$)/.exec(u.hash)?.[1] ?? "0";
      return { kind: p.kind, id, exportUrl: `${base}/export?format=csv&gid=${gid}` };
    }
    return { kind: p.kind, id, exportUrl: `${base}/export/txt`, fallbackExportUrl: `${base}/export/pptx` };
  }
  return null;
}
