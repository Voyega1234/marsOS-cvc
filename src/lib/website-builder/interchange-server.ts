/**
 * Website Builder hand-off server layer: send one page to Figma or Google Stitch as a file and bring the edits back.
 * File based on purpose: no Figma API, no Stitch API, no network call, no AI call. A URL found in imported HTML is
 * never fetched.
 * Every query filters by organizationId. No import from @/lib/auth, so the integration test can call it directly.
 */
import { createHash, randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";
import { WbError, readJson } from "./util";
import { PageError, applyPagePatch, getPage, replacePageTree, saveVersion } from "./pages-server";
import { getProjectDesign } from "./project-ds-server";
import { applyPatch } from "./tree/patch";
import { collectDocumentIds } from "./tree/ids";
import type { WbDocument, WbNodeInput } from "./tree/types";
import { exportToFigma } from "./interop/figma/export";
import { buildFigmaPatch, previewFigmaImport } from "./interop/figma/import";
import {
  BREAKPOINTS, EDITS_FORMAT,
  type Bp, type DiffItem, type FigmaAddedKind, type FigmaAddedNode, type FigmaEditNode, type FigmaEdits, type FigmaProps, type FigmaSnapshot,
} from "./interop/figma/exchange-types";
import { exportToStitch } from "./interop/stitch/export";
import { MAX_HTML_BYTES, buildStitchPatch, importStitchHtml, stitchIdGenerator } from "./interop/stitch/import-html";
import { diffStitchDesignMd } from "./interop/stitch/import-design-md";
import type { StitchImportResult, StitchNewNode } from "./interop/stitch/types";
import {
  INTERCHANGE_TARGETS, MAX_DESIGN_MD_CHARS, MAX_EDITS_BYTES,
  type FigmaApplyDto, type FigmaApplyInput, type FigmaChangeDto, type FigmaChangeStatus, type FigmaExportDto, type FigmaNodeChangesDto,
  type FigmaPreviewDto, type FigmaRejectedDto, type InterchangeDirection, type InterchangeDto, type InterchangeTarget,
  type StitchApplyDto, type StitchApplyInput, type StitchExportDto, type StitchOutlineNodeDto, type StitchPreviewDto, type StitchPreviewInput,
} from "./interchange-types";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const newRowId = (): string => "c" + randomBytes(12).toString("hex");
const BAD_EDITS = "ไฟล์แก้ไขจาก Figma ไม่ถูกต้อง กรุณาเลือกไฟล์ที่ได้จากปลั๊กอิน MarsOS";
const NO_PAGE = "ไม่พบหน้า";

// ---------- shared helpers ----------

async function loadPageAndProject(orgId: string, pageId: string) {
  const got = await getPage(orgId, pageId);
  if (!got) throw new WbError(NO_PAGE, 404);
  const project = await prisma.wbProject.findFirst({ where: { id: got.page.projectId, organizationId: orgId } });
  if (!project) throw new WbError("ไม่พบโปรเจกต์", 404);
  return { page: got.page, doc: got.doc, project };
}

function conflict(revision: number): PageError {
  return new PageError("หน้านี้ถูกแก้ไขไปแล้ว กรุณาโหลดใหม่ก่อนบันทึก", 409, { code: "E-CONFLICT", revision });
}

function assertBaseRevision(base: unknown, current: number): number {
  if (typeof base !== "number" || !Number.isInteger(base) || base < 0) throw new WbError("baseRevision ไม่ถูกต้อง", 400);
  if (base !== current) throw conflict(current);
  return base;
}

async function record(
  orgId: string, userId: string, row: {
    id?: string; projectId: string; pageId: string; target: InterchangeTarget; direction: InterchangeDirection;
    status: "DONE" | "FAILED"; baseRevision: number; summary: unknown; diff?: unknown; error?: string | null;
  },
): Promise<string> {
  const id = row.id ?? newRowId();
  await prisma.wbInterchange.create({
    data: {
      id, organizationId: orgId, projectId: row.projectId, pageId: row.pageId, target: row.target, direction: row.direction,
      status: row.status, baseRevision: row.baseRevision, summary: JSON.stringify(row.summary ?? {}), diff: JSON.stringify(row.diff ?? {}),
      error: row.error ? row.error.slice(0, 1000) : null, createdById: userId,
    },
  });
  return id;
}

/** Writes a FAILED row for an import that threw; never hides the original error. */
async function recordFailure(
  orgId: string, userId: string, projectId: string, pageId: string, target: InterchangeTarget, baseRevision: number, e: unknown,
): Promise<void> {
  try {
    await record(orgId, userId, {
      projectId, pageId, target, direction: "import", status: "FAILED", baseRevision, summary: {},
      error: e instanceof Error ? e.message : String(e),
    });
  } catch {
    /* the history row is best effort */
  }
}

function stripTags(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

function clipText(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s;
}

/** Short text a node shows (heading, text, button label, image alt). */
function nodeText(n: { type: string; content?: unknown; assets?: unknown }): string {
  const c = isRecord(n.content) ? n.content : {};
  if (typeof c.text === "string" && c.text.trim()) return c.text.trim();
  if (typeof c.html === "string" && c.html.trim()) return stripTags(c.html);
  if (isRecord(n.assets)) {
    const img = n.assets["content.image"];
    if (isRecord(img) && typeof img.alt === "string") return img.alt;
  }
  return "";
}

function nodeLabel(doc: WbDocument, id: string | null, fallbackType = ""): string {
  if (id === null) return fallbackType;
  const node: WbNodeInput | undefined = Object.prototype.hasOwnProperty.call(doc.nodes, id) ? doc.nodes[id] : undefined;
  if (!node) return fallbackType ? `${fallbackType} (${id})` : id;
  const t = clipText(nodeText(node), 40);
  return t ? `${node.type}: ${t}` : node.type;
}

/** Makes an engine value safe to send to the browser: JSON only, and short. */
function safeValue(v: unknown): unknown {
  if (v === undefined) return null;
  if (typeof v === "string") return clipText(v, 300);
  if (typeof v === "number" || typeof v === "boolean" || v === null) return v;
  try {
    const s = JSON.stringify(v);
    if (s.length <= 600) return JSON.parse(s) as unknown;
    return clipText(s, 600);
  } catch {
    return null;
  }
}

function fileSafe(name: string): string {
  const s = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim().slice(0, 80);
  return s || "page";
}

// ---------- Figma: edits file validation ----------

const BLOCKED_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const ADDED_KINDS: readonly string[] = ["container", "text", "heading", "image"];

function cleanProps(raw: unknown): FigmaProps {
  const out: Record<string, unknown> = {};
  if (!isRecord(raw)) return out as FigmaProps;
  for (const k of Object.keys(raw)) {
    if (BLOCKED_KEYS.has(k) || !/^[A-Za-z][A-Za-z0-9]{0,40}$/.test(k)) continue;
    const v = raw[k];
    if (typeof v === "string") out[k] = v.slice(0, 20000);
    else if (typeof v === "number" && isFinite(v)) out[k] = v;
    else if (typeof v === "boolean") out[k] = v;
  }
  return out as FigmaProps;
}

const strField = (v: unknown, max = 200): string => {
  if (typeof v !== "string" || v.length > max) throw new WbError(BAD_EDITS, 400);
  return v;
};
const intField = (v: unknown): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 1000000) throw new WbError(BAD_EDITS, 400);
  return v;
};

function normalizeEdits(raw: unknown): FigmaEdits {
  if (!isRecord(raw) || raw.format !== EDITS_FORMAT || raw.version !== 1) throw new WbError(BAD_EDITS, 400);
  if (!Array.isArray(raw.nodes)) throw new WbError(BAD_EDITS, 400);
  const added = raw.added === undefined ? [] : raw.added;
  const removed = raw.removed === undefined ? [] : raw.removed;
  if (!Array.isArray(added) || !Array.isArray(removed)) throw new WbError(BAD_EDITS, 400);
  if (raw.nodes.length > 30000 || added.length > 5000 || removed.length > 5000) throw new WbError("ไฟล์แก้ไขจาก Figma มีรายการมากเกินไป", 413);
  const nodes: FigmaEditNode[] = raw.nodes.map((n: unknown): FigmaEditNode => {
    if (!isRecord(n)) throw new WbError(BAD_EDITS, 400);
    const bp = n.bp;
    if (typeof bp !== "string" || (BREAKPOINTS as readonly string[]).indexOf(bp) < 0) throw new WbError(BAD_EDITS, 400);
    const parent = n.parentMarsosId === null || n.parentMarsosId === undefined ? null : strField(n.parentMarsosId);
    const rejects = Array.isArray(n.rejects)
      ? n.rejects.slice(0, 50).map((r: unknown) => {
        if (!isRecord(r)) throw new WbError(BAD_EDITS, 400);
        const code = strField(r.code, 60);
        const value = typeof r.value === "string" ? r.value.slice(0, 300) : typeof r.value === "number" || typeof r.value === "boolean" ? r.value : undefined;
        return value === undefined ? { code } : { code, value };
      })
      : [];
    return {
      figmaId: strField(n.figmaId), marsosId: strField(n.marsosId), bp: bp as Bp, hashAtExport: strField(n.hashAtExport, 64), hashNow: strField(n.hashNow, 64),
      parentMarsosId: parent, index: intField(n.index), type: strField(n.type, 60), props: cleanProps(n.props), rejects,
    };
  });
  const addedNodes: FigmaAddedNode[] = added.map((a: unknown): FigmaAddedNode => {
    if (!isRecord(a)) throw new WbError(BAD_EDITS, 400);
    if (typeof a.kind !== "string" || ADDED_KINDS.indexOf(a.kind) < 0) throw new WbError(BAD_EDITS, 400);
    const parent = a.parentMarsosId === null || a.parentMarsosId === undefined ? null : strField(a.parentMarsosId);
    const out: FigmaAddedNode = {
      figmaId: strField(a.figmaId), parentMarsosId: parent, index: intField(a.index), kind: a.kind as FigmaAddedKind, props: cleanProps(a.props),
    };
    if (a.parentFigmaId !== undefined && a.parentFigmaId !== null) out.parentFigmaId = strField(a.parentFigmaId);
    return out;
  });
  return {
    format: EDITS_FORMAT, version: 1, docId: strField(raw.docId), exportId: strField(raw.exportId), nodes, added: addedNodes,
    removed: removed.map((r: unknown) => strField(r)),
  };
}

function assertEditsSize(editsFile: unknown): void {
  let size = 0;
  try {
    size = Buffer.byteLength(JSON.stringify(editsFile) ?? "", "utf8");
  } catch {
    throw new WbError(BAD_EDITS, 400);
  }
  if (size > MAX_EDITS_BYTES) throw new WbError("ไฟล์แก้ไขจาก Figma ใหญ่เกิน 2 MB", 413);
}

// ---------- Figma: reasons in Thai ----------

const REASON_TEXT: Readonly<Record<string, string>> = {
  ONLY_FIGMA_CHANGED: "แก้ใน Figma เท่านั้น",
  BOTH_CHANGED: "ค่านี้ถูกแก้ทั้งใน Figma และในหน้าเว็บ",
  COLOR_NOT_TOKEN: "สีนี้ไม่อยู่ในชุดสีของดีไซน์",
  NOT_EXPORTED: "ค่านี้ไม่ได้ส่งออกไป Figma",
  REMOVED_IN_FIGMA: "ถูกลบใน Figma",
  REMOVED_BUT_EDITED_IN_MARSOS: "ถูกลบใน Figma แต่ในหน้าเว็บมีการแก้ไขหลังส่งออก",
  ADDED_IN_FIGMA: "เพิ่มใหม่ใน Figma",
  MOVED_IN_BOTH: "ถูกย้ายทั้งใน Figma และในหน้าเว็บ",
  ROTATION: "การหมุนใช้ใน Elementor ไม่ได้",
  ABSOLUTE_POSITION: "ตำแหน่งแบบลอย (absolute) ใช้ใน Elementor ไม่ได้",
  VECTOR: "รูปทรงเวกเตอร์ใช้ใน Elementor ไม่ได้",
  BOOLEAN_OP: "การรวมรูปทรง (boolean) ใช้ใน Elementor ไม่ได้",
  MASK: "มาสก์ใช้ใน Elementor ไม่ได้",
  BLUR: "เอฟเฟกต์เบลอใช้ใน Elementor ไม่ได้",
  GRID_LAYOUT: "เลย์เอาต์แบบ Grid ของ Figma ใช้ไม่ได้",
  CONSTRAINTS: "Constraints ของ Figma ใช้ใน Elementor ไม่ได้",
  TEXT_ON_PATH: "ข้อความบนเส้นโค้งใช้ใน Elementor ไม่ได้",
  UNSUPPORTED_NODE: "ชนิดองค์ประกอบนี้ไม่มีใน Elementor",
  LOCKED_NODE: "องค์ประกอบถูกล็อกใน Figma",
  NO_TREE_FIELD: "โครงหน้าไม่มีช่องสำหรับค่านี้",
  OPAQUE_NODE: "องค์ประกอบนี้ส่งออกเป็นกรอบเปล่า แก้จาก Figma ไม่ได้",
  EXPORT_MISMATCH: "ไฟล์แก้ไขนี้ไม่ได้มาจากการส่งออกครั้งนี้",
  EXPORT_HASH_MISMATCH: "องค์ประกอบนี้ไม่ตรงกับตอนส่งออก",
  UNKNOWN_NODE: "ไม่พบองค์ประกอบนี้ในการส่งออก",
  ORPHAN_EDIT: "องค์ประกอบนี้ไม่มีในหน้าแล้ว",
  ORPHAN_PARENT: "องค์ประกอบแม่ไม่มีในหน้าแล้ว",
  INVALID_PARENT: "ย้ายไปไว้ในองค์ประกอบนั้นไม่ได้",
  ADDED_IMAGE_UNSUPPORTED: "รูปที่เพิ่มใน Figma นำเข้าไม่ได้ ต้องอัปโหลดผ่านคลังรูป",
  ALREADY_REMOVED: "องค์ประกอบนี้ถูกลบจากหน้าไปแล้ว",
};
const reasonText = (code: string): string => (Object.prototype.hasOwnProperty.call(REASON_TEXT, code) ? (REASON_TEXT[code] as string) : code);

// ---------- Figma: preview ----------

interface FigmaContext {
  projectId: string;
  doc: WbDocument;
  edits: FigmaEdits;
  treeHashAtExport: string | null;
  preview: ReturnType<typeof previewFigmaImport>;
}

async function figmaContext(orgId: string, pageId: string, editsFile: unknown): Promise<FigmaContext> {
  assertEditsSize(editsFile);
  const edits = normalizeEdits(editsFile);
  const { doc, project } = await loadPageAndProject(orgId, pageId);
  const exportRow = await prisma.wbInterchange.findFirst({
    where: { id: edits.exportId, organizationId: orgId, pageId, target: "figma", direction: "export" },
  });
  const stored = exportRow ? readJson<unknown>(exportRow.diff, null) : null;
  if (!exportRow || !isRecord(stored) || !isRecord(stored.snapshot)) {
    throw new WbError("ไม่พบการส่งออกที่ตรงกับไฟล์นี้ กรุณาส่งออกไป Figma ใหม่อีกครั้ง", 404);
  }
  const snapshot = stored.snapshot as unknown as FigmaSnapshot;
  const design = await getProjectDesign(orgId, project.id);
  const preview = previewFigmaImport(doc, snapshot, edits, design.ds);
  return { projectId: project.id, doc, edits, treeHashAtExport: typeof stored.treeHash === "string" ? stored.treeHash : null, preview };
}

function toStatus(c: DiffItem["class"]): FigmaChangeStatus {
  return c;
}

function buildPreviewDto(ctx: FigmaContext): FigmaPreviewDto {
  const { preview, doc } = ctx;
  const groups: FigmaNodeChangesDto[] = [];
  const index: Record<string, FigmaNodeChangesDto> = {};
  const rejected: FigmaRejectedDto[] = [];
  for (const it of preview.items) {
    const label = it.added
      ? `เพิ่มใหม่ใน Figma: ${it.added.kind}${typeof it.added.props.text === "string" && it.added.props.text ? " " + clipText(it.added.props.text, 40) : ""}`
      : nodeLabel(doc, it.nodeId);
    if (it.class === "reject") {
      rejected.push({
        id: it.key, nodeId: it.nodeId, label, bp: it.bp, prop: it.prop, reason: it.reason, reasonText: reasonText(it.reason),
        value: safeValue(it.figma), note: it.note ?? null,
      });
      continue;
    }
    const change: FigmaChangeDto = {
      id: it.key, kind: it.kind, status: toStatus(it.class), reason: it.reason, reasonText: reasonText(it.reason), bp: it.bp, prop: it.prop,
      before: safeValue(it.before), after: safeValue(it.figma), current: safeValue(it.current),
      flagged: it.class === "flag" || it.class === "conflict", selectable: it.class === "flag" || it.class === "conflict", note: it.note ?? null,
    };
    const gk = it.nodeId ?? it.key;
    let g = Object.prototype.hasOwnProperty.call(index, gk) ? index[gk] : undefined;
    if (!g) {
      g = { nodeId: it.nodeId, label, changes: [] };
      index[gk] = g;
      groups.push(g);
    }
    g.changes.push(change);
  }
  const revisionChanged = preview.currentRevision !== preview.baseRevision;
  const treeChanged = ctx.treeHashAtExport === null ? null : ctx.treeHashAtExport !== doc.treeHash;
  return {
    exportId: preview.exportId, baseRevision: preview.baseRevision, currentRevision: preview.currentRevision,
    revisionChanged, treeChanged, pageChanged: revisionChanged || treeChanged === true,
    counts: preview.counts, untouchedCount: preview.untouched.length, nodes: groups, rejected,
  };
}

export async function figmaExport(orgId: string, userId: string, pageId: string): Promise<FigmaExportDto> {
  const { page, doc, project } = await loadPageAndProject(orgId, pageId);
  const design = await getProjectDesign(orgId, project.id);
  const interchangeId = newRowId();
  const { exchange, snapshot } = exportToFigma(doc, design.ds, { docId: page.id, exportId: interchangeId, baseRevision: page.revision });
  const nodeIds = Object.keys(snapshot.nodes);
  await record(orgId, userId, {
    id: interchangeId, projectId: project.id, pageId: page.id, target: "figma", direction: "export", status: "DONE", baseRevision: page.revision,
    summary: {
      nodes: nodeIds.length,
      opaque: nodeIds.filter((id) => (snapshot.nodes[id] as { opaque: boolean }).opaque).length,
      tokens: Object.keys(exchange.tokens).length,
    },
    // The server keeps the snapshot: it is never trusted from Figma.
    diff: { snapshot, treeHash: doc.treeHash },
  });
  return { interchangeId, fileName: `${fileSafe(page.slug)}.marsos-figma.json`, file: exchange };
}

export async function figmaPreview(orgId: string, pageId: string, editsFile: unknown): Promise<FigmaPreviewDto> {
  return buildPreviewDto(await figmaContext(orgId, pageId, editsFile));
}

export async function figmaApply(orgId: string, userId: string, pageId: string, input: FigmaApplyInput): Promise<FigmaApplyDto> {
  if (!isRecord(input)) throw new WbError("ข้อมูลไม่ถูกต้อง", 400);
  const ticked = input.acceptFlagged === undefined ? [] : input.acceptFlagged;
  if (!Array.isArray(ticked) || ticked.length > 5000 || ticked.some((t) => typeof t !== "string" || t.length > 300)) {
    throw new WbError("รายการที่เลือกไม่ถูกต้อง", 400);
  }
  const ctx = await figmaContext(orgId, pageId, input.editsFile);
  assertBaseRevision(input.baseRevision, ctx.doc.revision);
  const { preview, doc } = ctx;

  const tickSet = new Set<string>(ticked);
  const applied: string[] = [];
  const skipped: FigmaApplyDto["skipped"] = [];
  for (const it of preview.items) {
    const take = it.class === "accept" || ((it.class === "flag" || it.class === "conflict") && tickSet.has(it.key));
    if (take) applied.push(it.key);
    else skipped.push({ id: it.key, status: toStatus(it.class), reason: it.reason });
  }
  const patch = buildFigmaPatch(doc, preview, ticked);
  if (patch.ops.length === 0) {
    throw new PageError("ไม่มีการเปลี่ยนแปลงที่นำเข้าได้จากไฟล์นี้", 422, { code: "NOTHING_TO_APPLY", skipped });
  }

  try {
    await saveVersion(orgId, userId, pageId, { label: "ก่อนนำเข้าจาก Figma", reason: "AUTO" });
    const result = await applyPagePatch(orgId, userId, pageId, { baseRevision: doc.revision, patch });
    const interchangeId = await record(orgId, userId, {
      projectId: ctx.projectId, pageId, target: "figma", direction: "import", status: "DONE", baseRevision: doc.revision,
      summary: { applied: applied.length, skipped: skipped.length, ops: patch.ops.length, exportId: preview.exportId },
      diff: { applied, skipped, opCount: patch.ops.length, changed: result.changed, removed: result.removed },
    });
    return { doc: result.doc, revision: result.revision, applied, skipped, opCount: patch.ops.length, interchangeId };
  } catch (e) {
    await recordFailure(orgId, userId, ctx.projectId, pageId, "figma", doc.revision, e);
    throw e;
  }
}

// ---------- Stitch ----------

function htmlHash(html: string): string {
  return createHash("sha256").update(html, "utf8").digest("hex").slice(0, 16);
}

function assertHtml(html: unknown): string {
  if (typeof html !== "string" || html.trim() === "") throw new WbError("กรุณาวางหรือเลือกไฟล์ HTML จาก Stitch", 400);
  if (Buffer.byteLength(html, "utf8") > MAX_HTML_BYTES) throw new WbError("ไฟล์ HTML ใหญ่เกิน 2 MB", 413);
  return html;
}

function assertDesignMd(v: unknown): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string") throw new WbError("DESIGN.md ไม่ถูกต้อง", 400);
  if (v.length > MAX_DESIGN_MD_CHARS) throw new WbError("DESIGN.md ยาวเกิน 200,000 ตัวอักษร", 413);
  return v;
}

function languageOf(v: string): "th" | "en" | "both" {
  return v === "en" || v === "both" ? v : "th";
}

export async function stitchExport(orgId: string, userId: string, pageId: string): Promise<StitchExportDto> {
  const { page, doc, project } = await loadPageAndProject(orgId, pageId);
  const design = await getProjectDesign(orgId, project.id);
  const handoff = exportToStitch(doc, design.ds, { projectName: project.name, pageTitle: page.title, language: languageOf(project.language) });
  const interchangeId = await record(orgId, userId, {
    projectId: project.id, pageId: page.id, target: "stitch", direction: "export", status: "DONE", baseRevision: page.revision,
    summary: { outline: handoff.outline.length, promptChars: handoff.prompt.length, designMdChars: handoff.designMd.length },
  });
  return { interchangeId, prompt: handoff.prompt, designMd: handoff.designMd, outline: handoff.outline };
}

function outlineOf(n: StitchNewNode, pending: ReadonlySet<string>): StitchOutlineNodeDto {
  const text = clipText(nodeText(n.node), 80);
  const out: StitchOutlineNodeDto = { tempId: n.tempId, type: n.node.type, children: n.children.map((c) => outlineOf(c, pending)) };
  if (text) out.text = text;
  if (pending.has(n.tempId)) out.pendingImage = true;
  return out;
}

function runStitchImport(doc: WbDocument, html: string, tokens: Parameters<typeof importStitchHtml>[1]["tokens"], baseDepth: number): StitchImportResult {
  return importStitchHtml(html, {
    tokens, existingIds: collectDocumentIds(doc.nodes), idSeed: `${doc.pageId}:${htmlHash(html)}`, baseDepth,
    // Images stay pending: there is no automatic download and the server never fetches a URL found in the HTML.
    assetIdForUrl: () => undefined,
  });
}

export async function stitchPreview(orgId: string, pageId: string, input: StitchPreviewInput): Promise<StitchPreviewDto> {
  if (!isRecord(input)) throw new WbError("ข้อมูลไม่ถูกต้อง", 400);
  const html = assertHtml(input.html);
  const designMd = assertDesignMd(input.designMd);
  const { doc, project } = await loadPageAndProject(orgId, pageId);
  const design = await getProjectDesign(orgId, project.id);
  const result = runStitchImport(doc, html, design.ds, 0);
  const pending = new Set<string>(result.pendingImages.map((p) => p.tempId));
  return {
    stats: result.stats, issues: result.issues, pendingImages: result.pendingImages,
    newNodes: result.nodes.map((n) => outlineOf(n, pending)),
    designMdDiff: designMd === null ? null : diffStitchDesignMd(design.ds, designMd),
  };
}

function depthUnder(doc: WbDocument, parentId: string | null): number {
  let depth = 0;
  let up: string | null = parentId;
  for (let guard = 0; up !== null && guard < 64; guard++) {
    depth++;
    const n: WbNodeInput | undefined = Object.prototype.hasOwnProperty.call(doc.nodes, up) ? doc.nodes[up] : undefined;
    up = n ? n.parentId : null;
  }
  return depth;
}

/** Removes the image nodes still waiting for an upload. Images are leaves, so the rest of the tree stays whole. */
function dropImages(n: StitchNewNode, drop: ReadonlySet<string>): StitchNewNode {
  return { tempId: n.tempId, node: n.node, children: n.children.filter((c) => !drop.has(c.tempId)).map((c) => dropImages(c, drop)) };
}

function preOrder(n: StitchNewNode, out: string[] = []): string[] {
  out.push(n.tempId);
  n.children.forEach((c) => preOrder(c, out));
  return out;
}

function countNodes(n: StitchNewNode): number {
  return 1 + n.children.reduce((s, c) => s + countNodes(c), 0);
}

export async function stitchApply(orgId: string, userId: string, pageId: string, input: StitchApplyInput): Promise<StitchApplyDto> {
  if (!isRecord(input)) throw new WbError("ข้อมูลไม่ถูกต้อง", 400);
  const html = assertHtml(input.html);
  const pos = input.position;
  if (!isRecord(pos) || (pos.parentId !== null && typeof pos.parentId !== "string") || typeof pos.index !== "number" || !Number.isInteger(pos.index) || pos.index < 0) {
    throw new WbError("ตำแหน่งที่จะแทรกไม่ถูกต้อง", 400);
  }
  if (input.dropPendingImages !== undefined && typeof input.dropPendingImages !== "boolean") throw new WbError("dropPendingImages ต้องเป็นจริงหรือเท็จ", 400);
  const parentId = pos.parentId as string | null;
  const index = pos.index;
  const { doc, project } = await loadPageAndProject(orgId, pageId);
  assertBaseRevision(input.baseRevision, doc.revision);

  if (parentId !== null) {
    const parent: WbNodeInput | undefined = Object.prototype.hasOwnProperty.call(doc.nodes, parentId) ? doc.nodes[parentId] : undefined;
    if (!parent) throw new WbError("ไม่พบตำแหน่งที่จะแทรก", 400);
    if (parent.type !== "container") throw new WbError("แทรกได้เฉพาะในกล่อง (container) เท่านั้น", 400);
  }
  const siblings = parentId === null ? doc.roots.length : (doc.nodes[parentId] as WbNodeInput).children.length;
  if (index > siblings) throw new WbError("ตำแหน่งที่จะแทรกเกินจำนวนรายการที่มีอยู่", 400);

  const design = await getProjectDesign(orgId, project.id);
  let result = runStitchImport(doc, html, design.ds, depthUnder(doc, parentId));
  const top = result.nodes[0];
  if (!top || result.issues.some((i) => i.severity === "error")) {
    throw new PageError("นำเข้า HTML นี้ไม่ได้", 422, { code: "IMPORT_FAILED", issues: result.issues });
  }

  let droppedImages: { url: string; alt: string }[] = [];
  if (result.pendingImages.length > 0) {
    if (input.dropPendingImages !== true) {
      throw new PageError(
        "ในไฟล์มีรูปที่ยังไม่ได้อัปโหลดเข้าคลังรูป หน้าจะคอมไพล์ไม่ได้จนกว่าจะแนบรูป เลือกตัดรูปเหล่านี้ออกแล้วนำเข้า หรืออัปโหลดรูปก่อน",
        422, { code: "PENDING_IMAGES", issues: result.issues, pendingImages: result.pendingImages },
      );
    }
    const dropSet = new Set<string>(result.pendingImages.map((p) => p.tempId));
    const pruned = dropImages(top, dropSet);
    if (countNodes(pruned) < 2) {
      throw new PageError("หลังตัดรูปที่ยังไม่ได้อัปโหลดออก ไม่เหลือเนื้อหาให้นำเข้า", 422, { code: "NO_CONTENT_AFTER_DROP", issues: result.issues });
    }
    droppedImages = result.pendingImages.map((p) => ({ url: p.url, alt: p.alt }));
    result = {
      ...result, nodes: [pruned], pendingImages: [],
      plannedIds: preOrder(pruned).map((t) => result.idMap[t] as string),
    };
  }

  let patch;
  try {
    patch = buildStitchPatch(doc, result, { parentId, index, reason: "Import from Google Stitch HTML" });
  } catch {
    throw new PageError("ส่วนที่นำเข้าใหญ่เกินกว่าจะแทรกในครั้งเดียว", 422, { code: "TOO_LARGE", issues: result.issues });
  }

  try {
    await saveVersion(orgId, userId, pageId, { label: "ก่อนนำเข้าจาก Google Stitch", reason: "AUTO" });
    // applyPagePatch cannot take an id generator, so the patch is applied here with the planned ids and stored with replacePageTree.
    const applied = applyPatch(doc, patch, { actor: "import", takenIds: collectDocumentIds(doc.nodes), generateId: stitchIdGenerator(result.plannedIds) });
    if (!applied.ok) {
      throw new PageError(
        applied.status === 409 ? "patch ขัดแย้งกับเวอร์ชันปัจจุบันของหน้า" : "นำเข้า HTML นี้ไม่ได้ เพราะโครงสร้างไม่ผ่านการตรวจสอบ",
        applied.status, { code: applied.code, revision: applied.revision, issues: applied.issues },
      );
    }
    const stored = await replacePageTree(orgId, userId, pageId, { baseRevision: doc.revision, doc: applied.doc });
    const insertedIds = Object.keys(applied.idMap).map((t) => applied.idMap[t] as string);
    const rootId = applied.idMap[top.tempId] ?? null;
    const interchangeId = await record(orgId, userId, {
      projectId: project.id, pageId, target: "stitch", direction: "import", status: "DONE", baseRevision: doc.revision,
      summary: { nodes: insertedIds.length, droppedImages: droppedImages.length, issues: result.issues.length, htmlHash: htmlHash(html) },
      diff: { rootId, insertedIds, parentId, index, droppedImages },
    });
    return { doc: stored.doc, revision: stored.revision, rootId, insertedIds, issues: result.issues, droppedImages, interchangeId };
  } catch (e) {
    await recordFailure(orgId, userId, project.id, pageId, "stitch", doc.revision, e);
    throw e;
  }
}

// ---------- history ----------

export async function listInterchanges(orgId: string, pageId: string, limit = 50): Promise<InterchangeDto[]> {
  const page = await prisma.wbPage.findFirst({ where: { id: pageId, organizationId: orgId }, select: { id: true } });
  if (!page) throw new WbError(NO_PAGE, 404);
  const take = Math.max(1, Math.min(200, Math.floor(limit) || 50));
  const rows = await prisma.wbInterchange.findMany({
    where: { organizationId: orgId, pageId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take,
    // The diff column of an export row holds the whole snapshot, so it is read separately and only for imports.
    select: {
      id: true, pageId: true, target: true, direction: true, status: true, baseRevision: true, summary: true, error: true, createdById: true, createdAt: true,
    },
  });
  const importIds = rows.filter((r) => r.direction === "import").map((r) => r.id);
  const diffs = importIds.length
    ? await prisma.wbInterchange.findMany({ where: { organizationId: orgId, id: { in: importIds } }, select: { id: true, diff: true } })
    : [];
  const diffById: Record<string, string> = {};
  diffs.forEach((d) => {
    diffById[d.id] = d.diff;
  });
  return rows.map((r) => ({
    id: r.id,
    pageId: r.pageId,
    target: (INTERCHANGE_TARGETS as readonly string[]).indexOf(r.target) >= 0 ? (r.target as InterchangeTarget) : "figma",
    direction: r.direction === "import" ? "import" : "export",
    status: r.status,
    baseRevision: r.baseRevision,
    summary: readJson<Record<string, unknown>>(r.summary, {}),
    diff: r.direction === "import" ? readJson<Record<string, unknown>>(diffById[r.id], {}) : null,
    error: r.error,
    createdById: r.createdById,
    createdAt: r.createdAt.toISOString(),
  }));
}
