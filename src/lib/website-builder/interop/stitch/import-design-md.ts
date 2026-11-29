/**
 * Stitch DESIGN.md -> reviewable token changes. Pure, applies nothing: the caller shows `changes` to the user and only
 * a human confirmation may turn any of them into an edit of the project design system.
 *
 * The file is untrusted text. It is read with parseDesignMd (sanitised colours and bounded rows) and every value that
 * leaves this module is a #RRGGBB(AA) hex, a plain number with a unit, or a sanitised font name.
 */
import { parseDesignMd, sanitizeFontFamily } from "../../design-md";
import type { DesignScaleRow } from "../../design-library-types";
import type { ResolvedLength, ResolvedTypography } from "../../elementor/types";
import { cssVarForToken } from "./export";
import { normalizeHex } from "./tailwind";
import type { StitchDesignMdDiff, StitchIssue, StitchTokenChange, StitchTokens } from "./types";

const MAX_BYTES = 400_000;
const key = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function parseLength(v: string): ResolvedLength | null {
  const m = /^(-?\d+(?:\.\d+)?)\s*(px|em|rem|vw)?$/i.exec(v.trim());
  if (!m) return null;
  const unit = (m[2] ?? "px").toLowerCase() as ResolvedLength["unit"];
  return { value: Number(m[1]), unit };
}

const fmt = (l: ResolvedLength | undefined): string | null => (l ? `${Math.round(l.value * 10000) / 10000}${l.unit}` : null);

/** line height: a bare number is a multiplier in em. */
function parseLineHeight(v: string): ResolvedLength | null {
  if (/^\d+(\.\d+)?$/.test(v.trim())) return { value: Number(v), unit: "em" };
  return parseLength(v);
}

function matchId(ids: string[], prefix: string, name: string, token: string): string | null {
  const nameKey = key(name);
  for (const id of ids) {
    if (token && token === cssVarForToken(prefix === "type" ? "text" : prefix, id)) return id;
    if (token && token === cssVarForToken(prefix, id)) return id;
  }
  for (const id of ids) {
    const suffix = key(id.slice(id.indexOf(".") + 1));
    if (nameKey !== "" && nameKey === suffix) return id;
  }
  return null;
}

/** Reads a Stitch DESIGN.md and lists what differs from the current tokens. Never throws, never applies. */
export function diffStitchDesignMd(currentTokens: StitchTokens, designMdText: string): StitchDesignMdDiff {
  const issues: StitchIssue[] = [];
  const changes: StitchTokenChange[] = [];
  let unchanged = 0;
  const empty = (msg: string): StitchDesignMdDiff => ({ changes: [], unchanged: 0, issues: [{ code: "DESIGN_MD_UNREADABLE", severity: "error", message: msg, path: "" }], recognised: false });
  if (typeof designMdText !== "string" || designMdText.trim() === "") return empty("The DESIGN.md is empty.");
  if (designMdText.length > MAX_BYTES) return empty(`The DESIGN.md is larger than ${MAX_BYTES} bytes and was not read.`);

  const parsed = parseDesignMd(designMdText);
  const recognised = parsed.colors.length > 0 || parsed.typeScale.length > 0;
  if (!recognised) issues.push({ code: "DESIGN_MD_NO_TOKENS", severity: "warning", message: "No colour or type rows were found in the file.", path: "" });

  // Colours.
  const colorIds = Object.keys(currentTokens.colors).sort();
  const seen = new Set<string>();
  for (const c of parsed.colors) {
    const after = normalizeHex(c.value);
    if (!after) {
      issues.push({ code: "COLOR_UNSUPPORTED", severity: "info", message: `Colour "${c.name.slice(0, 40)}" is not a hex value and was skipped.`, path: "colors" });
      continue;
    }
    const id = matchId(colorIds, "color", c.name, c.token);
    if (id === null) {
      changes.push({ kind: "color", tokenId: null, name: c.name, before: null, after, status: "added" });
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    const before = normalizeHex(currentTokens.colors[id] ?? "");
    if (before === after) unchanged++;
    else changes.push({ kind: "color", tokenId: id, name: c.name, before, after, status: "changed" });
  }

  // Type scale: compare each field of a matched role.
  const typeIds = Object.keys(currentTokens.typography).sort();
  for (const row of parsed.typeScale as DesignScaleRow[]) {
    const id = matchId(typeIds, "type", row.role, row.token);
    if (id === null) {
      changes.push({ kind: "type", tokenId: null, name: row.role, before: null, after: [row.family, row.weight, row.size].filter(Boolean).join(" "), status: "added" });
      continue;
    }
    const cur = currentTokens.typography[id] as ResolvedTypography;
    const fields: { field: string; before: string | null; after: string | null }[] = [];
    const fam = sanitizeFontFamily(row.family);
    if (fam) fields.push({ field: "fontFamily", before: cur.fontFamily ?? null, after: fam });
    const w = Number(row.weight);
    if (Number.isFinite(w) && w >= 1 && w <= 1000 && row.weight !== "") fields.push({ field: "fontWeight", before: cur.fontWeight === undefined ? null : String(cur.fontWeight), after: String(w) });
    const size = row.size ? parseLength(row.size) : null;
    if (size) fields.push({ field: "fontSize", before: fmt(cur.fontSize), after: fmt(size) });
    const lh = row.lineHeight ? parseLineHeight(row.lineHeight) : null;
    if (lh) fields.push({ field: "lineHeight", before: fmt(cur.lineHeight), after: fmt(lh) });
    const ls = row.letterSpacing ? parseLength(row.letterSpacing) : null;
    if (ls) fields.push({ field: "letterSpacing", before: fmt(cur.letterSpacing), after: fmt(ls) });
    for (const f of fields) {
      if (f.after === null) continue;
      if (f.before === f.after) unchanged++;
      else changes.push({ kind: "type", tokenId: id, name: row.role, field: f.field, before: f.before, after: f.after, status: "changed" });
    }
  }

  // Spacing.
  const spaceIds = Object.keys(currentTokens.spacing).sort();
  for (const s of parsed.spacing) {
    const id = matchId(spaceIds, "space", s.name, s.token) ?? matchId(spaceIds, "spacing", s.name, s.token);
    const len = parseLength(s.value);
    if (!len) continue;
    const after = fmt(len) as string;
    if (id === null) {
      changes.push({ kind: "space", tokenId: null, name: s.name, before: null, after, status: "added" });
      continue;
    }
    const cur = currentTokens.spacing[id];
    const before = cur ? `${Math.round(cur.value * 10000) / 10000}${cur.unit ?? "px"}` : null;
    if (before === after) unchanged++;
    else changes.push({ kind: "space", tokenId: id, name: s.name, before, after, status: "changed" });
  }

  if (recognised && changes.length === 0) issues.push({ code: "DESIGN_MD_NO_CHANGES", severity: "info", message: "The file matches the current tokens.", path: "" });
  return { changes, unchanged, issues, recognised };
}
