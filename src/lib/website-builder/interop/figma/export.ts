/**
 * MarsOS tree -> marsos.figma-exchange v1 (INTEROP_SPEC §3.2) plus the server-side snapshot (§3.4).
 * Pure and deterministic: the same document, design system and options give byte-identical JSON.
 */
import type { ResolvedDesignSystem } from "../../elementor/types";
import type { WbDocument, WbNodeInput } from "../../tree/types";
import {
  BREAKPOINTS, BREAKPOINT_WIDTH, EXCHANGE_FORMAT, PAGE_FRAME_ID,
  type Bp, type FigmaExchange, type FigmaFrameNode, type FigmaSnapshot, type FigmaTokenValue, type FigmaTypeToken, type SnapshotBp, type SnapshotNode,
} from "./exchange-types";
import { normHex, propsHash, roundNum } from "./hash";
import { resolveProps } from "./resolve";

export interface ExportOptions {
  docId: string;
  exportId: string;
  baseRevision: number;
}

function lengthPx(l: unknown, fs?: number): number | undefined {
  if (typeof l !== "object" || l === null) return undefined;
  const r = l as { value?: unknown; unit?: unknown };
  if (typeof r.value !== "number") return undefined;
  if (r.unit === "px") return r.value;
  if (r.unit === "rem") return r.value * 16;
  if (r.unit === "em" && fs !== undefined) return r.value * fs;
  return undefined;
}

/** Design system -> the `tokens` map of the exchange file. Spacing tokens in non-px units are left out. */
export function exportTokens(ds: ResolvedDesignSystem): Record<string, FigmaTokenValue> {
  const out: Record<string, FigmaTokenValue> = {};
  for (const id of Object.keys(ds.colors).sort()) out[id] = normHex(ds.colors[id] as string);
  for (const id of Object.keys(ds.spacing).sort()) {
    const s = ds.spacing[id];
    if (s && (s.unit === undefined || s.unit === "px")) out[id] = roundNum(s.value);
  }
  for (const id of Object.keys(ds.typography).sort()) {
    const t = ds.typography[id];
    if (!t) continue;
    const fs = lengthPx(t.fontSize);
    const v: FigmaTypeToken = {};
    if (t.fontFamily !== undefined) v.fontFamily = t.fontFamily;
    if (t.fontWeight !== undefined) v.fontWeight = t.fontWeight;
    if (fs !== undefined) v.fontSize = roundNum(fs);
    const lh = lengthPx(t.lineHeight, fs);
    if (lh !== undefined) v.lineHeight = roundNum(lh);
    const ls = lengthPx(t.letterSpacing, fs);
    if (ls !== undefined) v.letterSpacing = roundNum(ls);
    out[id] = v;
  }
  return out;
}

export function exportToFigma(
  doc: WbDocument, tokens: ResolvedDesignSystem, opts: ExportOptions,
): { exchange: FigmaExchange; snapshot: FigmaSnapshot } {
  const snapshotNodes: Record<string, SnapshotNode> = {};

  const build = (id: string, bp: Bp, parentId: string | null, index: number, seen: Set<string>): FigmaFrameNode | null => {
    const node: WbNodeInput | undefined = Object.prototype.hasOwnProperty.call(doc.nodes, id) ? doc.nodes[id] : undefined;
    if (!node || seen.has(id)) return null;
    seen.add(id);
    const r = resolveProps(node, bp, tokens);
    let entry = snapshotNodes[id];
    if (!entry) {
      entry = { type: node.type, opaque: r.opaque, bps: {} as Record<Bp, SnapshotBp> };
      snapshotNodes[id] = entry;
    }
    entry.bps[bp] = { props: r.props, parentId, index, hash: propsHash(r.props) };
    const children: FigmaFrameNode[] = [];
    node.children.forEach((childId, i) => {
      const c = build(childId, bp, id, i, seen);
      if (c) children.push(c);
    });
    const out: FigmaFrameNode = { id, type: node.type, name: r.name, ...(r.opaque ? { opaque: true as const } : {}), props: r.props, ...(r.meta ? { meta: r.meta } : {}), children };
    return out;
  };

  const frames = {} as Record<Bp, FigmaFrameNode>;
  for (const bp of BREAKPOINTS) {
    const seen = new Set<string>();
    const children: FigmaFrameNode[] = [];
    doc.roots.forEach((id, i) => {
      const c = build(id, bp, null, i, seen);
      if (c) children.push(c);
    });
    frames[bp] = {
      id: PAGE_FRAME_ID, type: "page", name: `${doc.settings.title} (${bp} ${BREAKPOINT_WIDTH[bp]})`,
      props: { direction: "column", gap: 0, widthMode: "fixed", width: BREAKPOINT_WIDTH[bp], heightMode: "hug" },
      children,
    };
  }

  const exchange: FigmaExchange = {
    format: EXCHANGE_FORMAT, version: 1, docId: opts.docId, exportId: opts.exportId, baseRevision: opts.baseRevision,
    breakpoints: BREAKPOINTS.map((name) => ({ name, width: BREAKPOINT_WIDTH[name] })),
    tokens: exportTokens(tokens),
    frames,
  };
  const snapshot: FigmaSnapshot = {
    exportId: opts.exportId, docId: opts.docId, baseRevision: opts.baseRevision, roots: doc.roots.slice(), nodes: snapshotNodes,
  };
  return { exchange, snapshot };
}
