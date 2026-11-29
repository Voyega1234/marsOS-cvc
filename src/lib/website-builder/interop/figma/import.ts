/**
 * marsos.figma-edits -> classified diff -> WbPatch (INTEROP_SPEC §3.3 and §3.4).
 *
 * Three-way compare per node, breakpoint and prop: B = export snapshot, F = value read from Figma,
 * C = value in the current document (resolved with the same code as the export).
 * Hash gate: hashNow == hashAtExport means the props of that node/breakpoint are ignored. Structure
 * (parent, order) is still evaluated, from the desktop frame only.
 * Known limit: a reorder is compared by parent only; two people reordering inside the same parent are not
 * detected as a conflict.
 */
import type { ResolvedDesignSystem } from "../../elementor/types";
import { canonicalJson } from "../../tree/canonical";
import { hasOwn } from "../../tree/guards";
import type { NewNode, PatchOp, WbPatch } from "../../tree/patch-types";
import type { JsonObject, WbDocument, WbNodeInput } from "../../tree/types";
import type {
  Bp, DiffClass, DiffItem, FigmaAddedNode, FigmaEdits, FigmaImportPreview, FigmaProps, FigmaPropKey, FigmaSnapshot,
} from "./exchange-types";
import { BREAKPOINTS } from "./exchange-types";
import { normalizeProps, propsHash } from "./hash";
import { FIGMA_TYPES, PROP_ORDER, isTokenKey, resolveProps, writeProp } from "./resolve";

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function canon(key: string, v: unknown): unknown {
  if (v === undefined) return undefined;
  return normalizeProps({ [key]: v } as FigmaProps)[key];
}
const same = (key: string, a: unknown, b: unknown): boolean => JSON.stringify(canon(key, a)) === JSON.stringify(canon(key, b));

function lis(values: number[]): Set<number> {
  // longest increasing subsequence by index; returns the kept positions
  const n = values.length;
  const len: number[] = [];
  const prev: number[] = [];
  let best = -1;
  for (let i = 0; i < n; i++) {
    len[i] = 1;
    prev[i] = -1;
    for (let j = 0; j < i; j++) {
      if ((values[j] as number) < (values[i] as number) && (len[j] as number) + 1 > (len[i] as number)) {
        len[i] = (len[j] as number) + 1;
        prev[i] = j;
      }
    }
    if (best < 0 || (len[i] as number) > (len[best] as number)) best = i;
  }
  const keep = new Set<number>();
  for (let i = best; i >= 0; i = prev[i] as number) keep.add(i);
  return keep;
}

function isDescendant(doc: WbDocument, id: string, ancestor: string): boolean {
  let up: string | null = hasOwn(doc.nodes, id) ? (doc.nodes[id] as WbNodeInput).parentId : null;
  for (let guard = 0; up !== null && guard < 64; guard++) {
    if (up === ancestor) return true;
    up = hasOwn(doc.nodes, up) ? (doc.nodes[up] as WbNodeInput).parentId : null;
  }
  return false;
}

const canContain = (doc: WbDocument, parentId: string): boolean => hasOwn(doc.nodes, parentId) && (doc.nodes[parentId] as WbNodeInput).type === "container";

export function previewFigmaImport(
  currentDoc: WbDocument, snapshot: FigmaSnapshot, edits: FigmaEdits, tokens: ResolvedDesignSystem,
): FigmaImportPreview {
  const items: DiffItem[] = [];
  const untouched: string[] = [];
  const base = { tokens, docId: snapshot.docId, exportId: snapshot.exportId, baseRevision: snapshot.baseRevision, currentRevision: currentDoc.revision };
  const finish = (): FigmaImportPreview => {
    const counts: Record<DiffClass, number> = { accept: 0, flag: 0, reject: 0, conflict: 0 };
    items.forEach((i) => (counts[i.class] += 1));
    return { ...base, items, untouched, counts };
  };
  const item = (i: Partial<DiffItem> & Pick<DiffItem, "key" | "class" | "kind" | "reason">): void => {
    items.push({ nodeId: null, bp: null, prop: "", before: undefined, figma: undefined, current: undefined, ...i });
  };

  if (edits.exportId !== snapshot.exportId || edits.docId !== snapshot.docId) {
    item({ key: "export", class: "reject", kind: "orphan", reason: "EXPORT_MISMATCH", prop: "$export", figma: edits.exportId, before: snapshot.exportId });
    return finish();
  }

  const curCache = new Map<string, FigmaProps>();
  const curProps = (id: string, bp: Bp): FigmaProps => {
    const k = `${id}|${bp}`;
    let v = curCache.get(k);
    if (!v) {
      v = resolveProps(currentDoc.nodes[id] as WbNodeInput, bp, tokens).props;
      curCache.set(k, v);
    }
    return v;
  };

  // ---------- props ----------
  for (const e of edits.nodes) {
    const snapNode = hasOwn(snapshot.nodes, e.marsosId) ? snapshot.nodes[e.marsosId] : undefined;
    const curNode = hasOwn(currentDoc.nodes, e.marsosId) ? currentDoc.nodes[e.marsosId] : undefined;
    if (!snapNode) {
      item({ key: `${e.marsosId}|${e.bp}|$node`, class: "reject", kind: "orphan", nodeId: e.marsosId, bp: e.bp, prop: "$node", reason: "UNKNOWN_NODE" });
      continue;
    }
    if (!curNode) {
      item({ key: `${e.marsosId}|${e.bp}|$node`, class: "reject", kind: "orphan", nodeId: e.marsosId, bp: e.bp, prop: "$node", reason: "ORPHAN_EDIT" });
      continue;
    }
    for (const r of e.rejects ?? []) {
      item({ key: `${e.marsosId}|${e.bp}|reject:${r.code}`, class: "reject", kind: "figma-reject", nodeId: e.marsosId, bp: e.bp, prop: String(r.code), figma: r.value, reason: String(r.code) });
    }
    const snapBp = snapNode.bps[e.bp];
    if (e.hashAtExport !== snapBp.hash) {
      item({ key: `${e.marsosId}|${e.bp}|$hash`, class: "reject", kind: "orphan", nodeId: e.marsosId, bp: e.bp, prop: "$hash", before: snapBp.hash, figma: e.hashAtExport, reason: "EXPORT_HASH_MISMATCH" });
      continue;
    }
    if (e.hashNow === e.hashAtExport) {
      if (untouched.indexOf(e.marsosId) < 0) untouched.push(e.marsosId);
      continue;
    }
    const figmaKeys = Object.keys(e.props).filter((k) => !isTokenKey(k));
    const keys = (PROP_ORDER as readonly string[]).filter((k) => figmaKeys.indexOf(k) >= 0).concat(figmaKeys.filter((k) => (PROP_ORDER as readonly string[]).indexOf(k) < 0).sort());
    for (const prop of keys) {
      const F = (e.props as Record<string, unknown>)[prop];
      const B = (snapBp.props as Record<string, unknown>)[prop];
      if (F === undefined || same(prop, F, B)) continue;
      const C = (curProps(e.marsosId, e.bp) as Record<string, unknown>)[prop];
      if (C !== undefined && same(prop, F, C)) continue; // same change on both sides
      const key = `${e.marsosId}|${e.bp}|${prop}`;
      const common = { key, kind: "prop" as const, nodeId: e.marsosId, bp: e.bp, prop, before: canon(prop, B), figma: canon(prop, F), current: canon(prop, C), figmaProps: e.props };
      if (snapNode.opaque) {
        item({ ...common, class: "reject", reason: "OPAQUE_NODE" });
        continue;
      }
      const dry = writeProp(clone(curNode) as WbNodeInput, e.bp, prop as FigmaPropKey, F, tokens, e.props);
      if (!dry.ok) {
        item({ ...common, class: "reject", reason: dry.reason });
        continue;
      }
      const note = dry.note ? { note: dry.note } : {};
      if (B === undefined) item({ ...common, class: "flag", reason: "NOT_EXPORTED", ...note });
      else if (C === undefined || !same(prop, C, B)) item({ ...common, class: "conflict", reason: "BOTH_CHANGED", ...note });
      else if (dry.flag) item({ ...common, class: "flag", reason: dry.flag, ...note });
      else item({ ...common, class: "accept", reason: "ONLY_FIGMA_CHANGED", ...note });
    }
  }

  // ---------- structure (desktop frame) ----------
  const desktop = edits.nodes.filter((e) => e.bp === "desktop" && hasOwn(snapshot.nodes, e.marsosId) && hasOwn(currentDoc.nodes, e.marsosId));
  const groups = new Map<string, typeof desktop>();
  desktop.forEach((e) => {
    const k = e.parentMarsosId ?? "";
    groups.set(k, (groups.get(k) ?? []).concat([e]));
  });
  Array.from(groups.keys()).sort().forEach((gk) => {
    const P = gk === "" ? null : gk;
    const seq = (groups.get(gk) as typeof desktop).slice().sort((a, b) => a.index - b.index || (a.marsosId < b.marsosId ? -1 : 1));
    const snapOf = (id: string) => (snapshot.nodes[id] as NonNullable<(typeof snapshot.nodes)[string]>).bps.desktop;
    const sameParent = seq.filter((e) => snapOf(e.marsosId).parentId === P);
    const keep = lis(sameParent.map((e) => snapOf(e.marsosId).index));
    const stays = new Set<string>();
    sameParent.forEach((e, i) => keep.has(i) && stays.add(e.marsosId));
    seq.forEach((e, i) => {
      if (stays.has(e.marsosId)) return;
      const id = e.marsosId;
      const S = snapOf(id).parentId;
      const cNode = currentDoc.nodes[id] as WbNodeInput;
      let afterId: string | null = null;
      for (let j = i - 1; j >= 0; j--) {
        const cand = (seq[j] as (typeof seq)[number]).marsosId;
        if (hasOwn(currentDoc.nodes, cand)) {
          afterId = cand;
          break;
        }
      }
      const common = {
        key: `${id}|move`, kind: "move" as const, nodeId: id, bp: "desktop" as Bp, prop: "$parent/index",
        before: { parentId: S, index: snapOf(id).index }, figma: { parentId: P, afterId },
        current: { parentId: cNode.parentId, index: (cNode.parentId === null ? currentDoc.roots : (currentDoc.nodes[cNode.parentId] as WbNodeInput).children).indexOf(id) },
        move: { parentId: P, afterId },
      };
      if (P !== null && !hasOwn(currentDoc.nodes, P)) return item({ ...common, class: "reject", reason: "ORPHAN_PARENT" });
      if (P !== null && (!canContain(currentDoc, P) || P === id || isDescendant(currentDoc, P, id))) return item({ ...common, class: "reject", reason: "INVALID_PARENT" });
      if (cNode.parentId === P && P !== S) return; // already there
      if (cNode.parentId !== S) return item({ ...common, class: "conflict", reason: "MOVED_IN_BOTH" });
      item({ ...common, class: "accept", reason: "ONLY_FIGMA_CHANGED" });
    });
  });

  // ---------- removed ----------
  for (const id of edits.removed ?? []) {
    const snapNode = hasOwn(snapshot.nodes, id) ? snapshot.nodes[id] : undefined;
    const cNode = hasOwn(currentDoc.nodes, id) ? currentDoc.nodes[id] : undefined;
    const key = `${id}|remove`;
    if (!snapNode) item({ key, class: "reject", kind: "orphan", nodeId: id, prop: "$node", reason: "UNKNOWN_NODE" });
    else if (!cNode) item({ key, class: "reject", kind: "orphan", nodeId: id, prop: "$node", reason: "ALREADY_REMOVED" });
    else {
      const unchanged = cNode.parentId === snapNode.bps.desktop.parentId && BREAKPOINTS.every((bp) => propsHash(curProps(id, bp)) === snapNode.bps[bp].hash);
      item({ key, class: unchanged ? "flag" : "conflict", kind: "remove", nodeId: id, prop: "$node", reason: unchanged ? "REMOVED_IN_FIGMA" : "REMOVED_BUT_EDITED_IN_MARSOS" });
    }
  }

  // ---------- added ----------
  const addedIds = new Set((edits.added ?? []).map((a) => a.figmaId));
  for (const a of edits.added ?? []) {
    const key = `add|${a.figmaId}`;
    const common = { key, kind: "add" as const, prop: "$node", figma: a.kind, added: a, bp: "desktop" as Bp };
    if (a.kind === "image") item({ ...common, class: "reject", reason: "ADDED_IMAGE_UNSUPPORTED" });
    else if (a.parentFigmaId !== undefined) item({ ...common, class: addedIds.has(a.parentFigmaId) ? "flag" : "reject", reason: addedIds.has(a.parentFigmaId) ? "ADDED_IN_FIGMA" : "ORPHAN_PARENT" });
    else if (a.parentMarsosId !== null && !hasOwn(currentDoc.nodes, a.parentMarsosId)) item({ ...common, class: "reject", reason: "ORPHAN_PARENT" });
    else if (a.parentMarsosId !== null && !canContain(currentDoc, a.parentMarsosId)) item({ ...common, class: "reject", reason: "INVALID_PARENT" });
    else item({ ...common, class: "flag", reason: "ADDED_IN_FIGMA" });
  }

  return finish();
}

// ---------- patch ----------

function sectionPaths(n: WbNodeInput): string[] {
  const out: string[] = [];
  (["content", "style", "advanced"] as const).forEach((s) => {
    Object.keys(n[s]).forEach((k) => out.push(`${s}.${k}`));
    (["tablet", "mobile"] as const).forEach((d) => {
      const b = n.responsive[d]?.[s];
      if (b) Object.keys(b).forEach((k) => out.push(`responsive.${d}.${s}.${k}`));
    });
  });
  Object.keys(n.tokens).forEach((p) => out.push(p));
  return out;
}

function literalAt(n: WbNodeInput, path: string): unknown {
  const parts = path.split(".");
  if (parts[0] === "responsive") return (n.responsive as Record<string, Record<string, JsonObject> | undefined>)[parts[1] as string]?.[parts[2] as string]?.[parts[3] as string];
  return (n[parts[0] as "content" | "style" | "advanced"] as JsonObject)[parts[1] as string];
}

/** Ops that turn `orig` into `work` (literal, token and hidden changes only). */
function nodeOps(id: string, orig: WbNodeInput, work: WbNodeInput): PatchOp[] {
  const ops: PatchOp[] = [];
  const expectHash = orig.h;
  const paths = Array.from(new Set(sectionPaths(orig).concat(sectionPaths(work)))).sort();
  for (const path of paths) {
    const oTok = orig.tokens[path];
    const wTok = work.tokens[path];
    const oLit = literalAt(orig, path);
    const wLit = literalAt(work, path);
    if (wTok !== undefined && wTok !== oTok) ops.push({ op: "setToken", id, path, tokenId: wTok, expectHash });
    else if (wTok === undefined && oTok !== undefined && wLit === undefined) ops.push({ op: "setToken", id, path, tokenId: null, expectHash });
    else if (wLit !== undefined && (oLit === undefined || canonicalJson(wLit) !== canonicalJson(oLit))) ops.push({ op: "set", id, path, value: wLit, expectHash });
    else if (wLit === undefined && oLit !== undefined && wTok === undefined) ops.push({ op: "unset", id, path, expectHash });
  }
  for (const bp of BREAKPOINTS) {
    const o = orig.responsive.hidden?.[bp] === true;
    const w = work.responsive.hidden?.[bp] === true;
    if (o !== w) ops.push(w ? { op: "set", id, path: `responsive.hidden.${bp}`, value: true, expectHash } : { op: "unset", id, path: `responsive.hidden.${bp}`, expectHash });
  }
  return ops;
}

function newNodeFrom(a: FigmaAddedNode, ds: ResolvedDesignSystem): NewNode {
  const work: WbNodeInput = {
    id: "0000000", type: a.kind === "heading" ? "heading" : a.kind === "text" ? "text" : "container", parentId: null, children: [],
    content: a.kind === "heading" ? { text: "", tag: "h2" } : a.kind === "text" ? { html: "<p></p>" } : {},
    style: {}, advanced: {}, responsive: {}, tokens: {}, assets: {},
  };
  const props = a.props;
  if (work.type === "container" && props.direction === undefined) work.style.direction = "column";
  for (const key of PROP_ORDER) {
    const v = (props as Record<string, unknown>)[key];
    if (v === undefined || isTokenKey(key) || key === "visible") continue;
    writeProp(work, "desktop", key, v, ds, props); // props the tree cannot take are dropped
  }
  if (work.type !== "container") {
    if (work.style.color === undefined && work.tokens["style.color"] === undefined) {
      if (hasOwn(ds.colors, "color.text")) work.tokens["style.color"] = "color.text";
      else work.style.color = "#000000";
    }
    if (work.style.typography === undefined && work.tokens["style.typography"] === undefined) {
      if (hasOwn(ds.typography, "type.body")) work.tokens["style.typography"] = "type.body";
      else work.style.typography = {};
    }
  }
  return { type: work.type, content: work.content, style: work.style, advanced: work.advanced, responsive: work.responsive, tokens: work.tokens, assets: work.assets };
}

export function buildFigmaPatch(currentDoc: WbDocument, preview: FigmaImportPreview, selections: readonly string[] = []): WbPatch {
  const ticked = new Set(selections);
  const chosen = preview.items.filter((i) => i.class === "accept" || ((i.class === "flag" || i.class === "conflict") && ticked.has(i.key)));
  const ds = preview.tokens;

  const lists = new Map<string, string[]>();
  const listOf = (parent: string | null): string[] => {
    const k = parent ?? "";
    let l = lists.get(k);
    if (!l) {
      l = (parent === null ? currentDoc.roots : (currentDoc.nodes[parent] as WbNodeInput).children).slice();
      lists.set(k, l);
    }
    return l;
  };

  const removes = chosen.filter((i) => i.kind === "remove" && i.nodeId !== null && hasOwn(currentDoc.nodes, i.nodeId));
  const removeIds = new Set(removes.map((i) => i.nodeId as string));
  const underRemoved = (id: string): boolean => {
    for (const r of Array.from(removeIds)) if (r === id || isDescendant(currentDoc, id, r)) return true;
    return false;
  };

  const ops: PatchOp[] = [];

  // props, one working clone per node
  const byNode = new Map<string, DiffItem[]>();
  chosen.filter((i) => i.kind === "prop" && i.nodeId !== null && i.bp !== null).forEach((i) => {
    byNode.set(i.nodeId as string, (byNode.get(i.nodeId as string) ?? []).concat([i]));
  });
  Array.from(byNode.keys()).sort().forEach((id) => {
    if (!hasOwn(currentDoc.nodes, id) || underRemoved(id)) return;
    const orig = currentDoc.nodes[id] as WbNodeInput;
    const work = clone(orig);
    const list = (byNode.get(id) as DiffItem[]).slice().sort((a, b) => BREAKPOINTS.indexOf(a.bp as Bp) - BREAKPOINTS.indexOf(b.bp as Bp) || (PROP_ORDER as readonly string[]).indexOf(a.prop) - (PROP_ORDER as readonly string[]).indexOf(b.prop));
    list.forEach((i) => {
      const hint = i.figmaProps ?? {};
      const raw = (hint as Record<string, unknown>)[i.prop];
      writeProp(work, i.bp as Bp, i.prop as FigmaPropKey, raw === undefined ? i.figma : raw, ds, hint);
    });
    nodeOps(id, orig, work).forEach((o) => ops.push(o));
  });

  // moves, in the order Figma lists them
  chosen.filter((i) => i.kind === "move" && i.nodeId !== null && i.move).forEach((i) => {
    const id = i.nodeId as string;
    if (!hasOwn(currentDoc.nodes, id) || underRemoved(id)) return;
    const mv = i.move as NonNullable<DiffItem["move"]>;
    if (mv.parentId !== null && underRemoved(mv.parentId)) return;
    const node = currentDoc.nodes[id] as WbNodeInput;
    const from = listOf(node.parentId);
    // the simulated parent may differ if this node moved earlier in the same patch
    const simFrom = ((): string[] => {
      for (const l of Array.from(lists.values())) if (l.indexOf(id) >= 0) return l;
      return from;
    })();
    simFrom.splice(simFrom.indexOf(id), 1);
    const dest = listOf(mv.parentId);
    const at = mv.afterId === null ? 0 : dest.indexOf(mv.afterId) >= 0 ? dest.indexOf(mv.afterId) + 1 : dest.length;
    dest.splice(at, 0, id);
    ops.push({ op: "move", id, parentId: mv.parentId, index: at, expectHash: node.h });
  });

  // removes
  removes.forEach((i) => {
    const id = i.nodeId as string;
    if (Array.from(removeIds).some((r) => r !== id && isDescendant(currentDoc, id, r))) return; // parent goes too
    const node = currentDoc.nodes[id] as WbNodeInput;
    for (const l of Array.from(lists.values())) {
      const at = l.indexOf(id);
      if (at >= 0) l.splice(at, 1);
    }
    ops.push({ op: "remove", id, expectHash: node.h });
  });

  // inserts: parents first
  const adds = chosen.filter((i) => i.kind === "add" && i.added).map((i) => i.added as FigmaAddedNode);
  const temp = new Map<string, string>();
  adds.forEach((a, n) => temp.set(a.figmaId, `fig${n}`));
  const done = new Set<string>();
  for (let pass = 0; pass < adds.length + 1; pass++) {
    adds.forEach((a) => {
      if (done.has(a.figmaId)) return;
      let parent: string | null;
      if (a.parentFigmaId !== undefined) {
        if (!temp.has(a.parentFigmaId)) return;
        if (!done.has(a.parentFigmaId)) return;
        parent = temp.get(a.parentFigmaId) as string;
      } else {
        parent = a.parentMarsosId;
        if (parent !== null && (!hasOwn(currentDoc.nodes, parent) || underRemoved(parent))) {
          done.add(a.figmaId);
          return;
        }
      }
      const index = a.parentFigmaId !== undefined ? a.index : Math.min(a.index, listOf(parent).length);
      if (a.parentFigmaId === undefined) listOf(parent).splice(index, 0, `new:${a.figmaId}`);
      ops.push({ op: "insert", tempId: temp.get(a.figmaId) as string, parentId: parent, index, node: newNodeFrom(a, ds) });
      done.add(a.figmaId);
    });
  }

  return { pageId: currentDoc.pageId, baseRevision: currentDoc.revision, origin: "import", reason: `Import from Figma ${preview.exportId}`.slice(0, 200), ops };
}

export { FIGMA_TYPES };
