/** Mars Report: the internal data sources a user can connect with "@". Safe to import from the browser. */
import { SOURCE_IDS, type SourceId } from "./types";

export interface SourceMeta {
  id: SourceId;
  /** what the user types after "@", same name as the sidebar */
  label: string;
  /** one line in the picker */
  description: string;
  /** what one target of this source is called */
  targetNoun: string;
  /** other spellings accepted after "@" or in the text */
  aliases: string[];
  /** page of the module, for the "open in" link */
  href: string;
}

export const SOURCES: Record<SourceId, SourceMeta> = {
  "brand-radar": {
    id: "brand-radar",
    label: "Brand Radar",
    description: "AI พูดถึงแบรนด์บ่อยแค่ไหน เทียบคู่แข่ง เว็บที่ถูกอ้างอิง",
    targetNoun: "แบรนด์",
    aliases: ["brandradar", "brand-radar", "แบรนด์เรดาร์", "ai visibility"],
    href: "/brand-radar",
  },
  gsc: {
    id: "gsc",
    label: "Search Console",
    description: "คลิก การแสดงผล อันดับ คำค้นหา จาก Google Search Console",
    targetNoun: "เว็บไซต์",
    aliases: ["gsc", "searchconsole", "google search console", "seo report"],
    href: "/upload-article",
  },
  articles: {
    id: "articles",
    label: "Articles",
    description: "บทความที่เขียนและเผยแพร่ SEO SME, Upload Article, PBN",
    targetNoun: "โปรเจกต์",
    aliases: ["article", "บทความ", "content"],
    href: "/articles",
  },
  backlinks: {
    id: "backlinks",
    label: "Backlink Management",
    description: "คำขอ backlink ลิงก์ที่เผยแพร่ และค่าใช้จ่าย",
    targetNoun: "โปรเจกต์",
    aliases: ["backlink", "backlinks", "แบคลิงก์", "แบ็กลิงก์", "blm"],
    href: "/backlink-management",
  },
  "website-monitor": {
    id: "website-monitor",
    label: "Website Monitor",
    description: "uptime เวลาตอบสนอง และเหตุการณ์เว็บล่ม",
    targetNoun: "เว็บไซต์",
    aliases: ["websitemonitor", "website-monitor", "uptime", "monitor"],
    href: "/website-monitor",
  },
  "local-seo": {
    id: "local-seo",
    label: "Local SEO",
    description: "อันดับบน Google Maps รายจุดและคู่แข่ง",
    targetNoun: "สาขา",
    aliases: ["localseo", "local-seo", "google maps", "maps"],
    href: "/local-seo",
  },
  "line-tracking": {
    id: "line-tracking",
    label: "LINE Tracking",
    description: "lead จาก LINE ช่องทางที่มา และยอดปิดการขาย",
    targetNoun: "โปรเจกต์",
    aliases: ["linetracking", "line-tracking", "line", "leads"],
    href: "/line-tracking",
  },
};

export const SOURCE_LIST: SourceMeta[] = SOURCE_IDS.map((id) => SOURCES[id]);

/** Sources for the "@" menu: empty query = all, otherwise label or alias contains the query. */
export function searchSources(query: string): SourceMeta[] {
  const q = query.trim().toLowerCase();
  if (!q) return SOURCE_LIST;
  return SOURCE_LIST.filter((s) => s.label.toLowerCase().includes(q) || s.aliases.some((a) => a.includes(q)));
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** "@Brand Radar" written as plain text (typed or pasted without the menu): the sources, and the text without them. */
export function extractMentions(text: string): { sources: SourceId[]; rest: string } {
  const found: SourceId[] = [];
  let rest = text;
  // Longest names first, so "@backlink management" is not read as "@backlink".
  const names = SOURCE_LIST.flatMap((s) => [s.label, ...s.aliases].map((n) => ({ id: s.id, n }))).sort((a, b) => b.n.length - a.n.length);
  for (const { id, n } of names) {
    const re = new RegExp(`@\\s?${escapeRe(n)}(?![a-z0-9])`, "gi");
    if (!re.test(rest)) continue;
    rest = rest.replace(re, " ");
    if (!found.includes(id)) found.push(id);
  }
  return { sources: SOURCE_IDS.filter((id) => found.includes(id)), rest: rest.replace(/\s{2,}/g, " ").trim() };
}
