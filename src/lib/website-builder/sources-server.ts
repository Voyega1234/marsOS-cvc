/**
 * Project sources: Word documents, Figma exports, screenshots, a free note and contact links.
 * Every function takes the organization id first and checks the project belongs to it.
 * No import from @/lib/auth, so tests can call it directly.
 */
import { prisma } from "@/lib/prisma";
import { WbError, isMissingStorage } from "./util";
import { getProject } from "./projects-server";
import { extractFile } from "./profile-import/ooxml-text";
import { docStructureToText, parseDocxStructure } from "./sources/docx-structure";
import { figmaOutline } from "./sources/figma-outline";
import { normalizeChannels } from "./sources/channels-logic";
import { checkScreenshotImages, cleanSourceName, sourceKindForFile } from "./sources/upload-logic";
import { readSampleScan, type SampleScan } from "./sources/sample-scan-logic";
import {
  EMPTY_CHANNELS,
  SCREENSHOT_LIMITS,
  SOURCE_FILES_PER_PROJECT,
  SOURCE_LIMITS,
  type ChannelLinks,
  type SourceDto,
  type SourceKind,
  type SourceMeta,
  type SourcesAnswer,
  type SourcesForAi,
} from "./sources/types";

const MISSING_TABLE = "ยังไม่ได้สร้างตารางเก็บข้อมูลตั้งต้น (รัน scripts/sql/add-wb-project-sources-table.sql ก่อน)";

async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isMissingStorage(e)) throw new WbError(MISSING_TABLE, 409);
    throw e;
  }
}

async function requireProject(orgId: string, projectId: string): Promise<void> {
  const p = await getProject(orgId, projectId);
  if (!p) throw new WbError("ไม่พบโปรเจกต์", 404);
}

const stripNul = (s: string): string => s.replace(/\u0000/g, "");
const FILE_KINDS = ["doc", "figma", "screenshot"];

function parseMeta(raw: string): SourceMeta {
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const meta = { ...(v as SourceMeta) };
    // The scan is only passed on when it still reads as a scan.
    const scan = readSampleScan(meta.scan);
    if (scan) meta.scan = scan;
    else delete meta.scan;
    return meta;
  } catch {
    return {};
  }
}

function parseChannels(raw: string): ChannelLinks {
  try {
    return normalizeChannels(JSON.parse(raw)).value;
  } catch {
    return normalizeChannels(null).value;
  }
}

interface ListRow {
  id: string;
  kind: string;
  name: string;
  text: string;
  meta: string;
  sizeBytes: number;
  createdAt: Date;
}

function toDto(r: ListRow): SourceDto {
  return {
    id: r.id,
    kind: r.kind as SourceKind,
    name: r.name,
    sizeBytes: r.sizeBytes,
    chars: r.text.length,
    preview: r.text.slice(0, 300),
    meta: parseMeta(r.meta),
    createdAt: r.createdAt.toISOString(),
  };
}

const LIST_SELECT = { id: true, kind: true, name: true, text: true, meta: true, sizeBytes: true, createdAt: true } as const;

export async function listSources(orgId: string, projectId: string): Promise<SourcesAnswer> {
  await requireProject(orgId, projectId);
  return guard(async () => {
    const rows = await prisma.wbProjectSource.findMany({
      where: { organizationId: orgId, projectId },
      select: { ...LIST_SELECT },
      orderBy: { createdAt: "desc" },
    });
    const channelsRow = rows.find((r) => r.kind === "channels");
    const noteRow = rows.find((r) => r.kind === "note");
    return {
      sources: rows.filter((r) => FILE_KINDS.includes(r.kind)).map(toDto),
      channels: channelsRow ? parseChannels(channelsRow.text) : normalizeChannels(null).value,
      note: noteRow ? noteRow.text : "",
    };
  });
}

async function assertFileCount(orgId: string, projectId: string, kinds: string[], max: number, message: string): Promise<void> {
  const n = await prisma.wbProjectSource.count({ where: { organizationId: orgId, projectId, kind: { in: kinds } } });
  if (n >= max) throw new WbError(message, 409);
}

export async function addFileSource(
  orgId: string,
  userId: string,
  projectId: string,
  input: { bytes: Uint8Array; fileName: string },
): Promise<SourceDto> {
  await requireProject(orgId, projectId);
  const { bytes } = input;
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new WbError("ไม่พบไฟล์ที่ส่งมา", 400);
  if (bytes.length > SOURCE_LIMITS.fileBytes) throw new WbError("ไฟล์ใหญ่เกิน 4 MB", 413);
  const kind = sourceKindForFile(input.fileName);
  if (!kind) throw new WbError("รองรับเฉพาะไฟล์ Word (.docx), Excel (.xlsx), PowerPoint (.pptx), CSV, ข้อความ (.txt, .md) และ Figma JSON (.json)", 415);

  const ext = (/\.([A-Za-z0-9]+)$/.exec(input.fileName.trim())?.[1] ?? "").toLowerCase();
  let text: string;
  let meta: SourceMeta;
  if (kind === "figma") {
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder("utf-8").decode(bytes));
    } catch {
      throw new WbError("อ่านไฟล์ JSON ไม่ได้ ไฟล์ไม่ถูกต้อง", 422);
    }
    const out = figmaOutline(json);
    if (!out.ok) throw new WbError(out.problem, 422);
    text = out.value.text;
    meta = { nodeCount: out.value.nodeCount, truncated: out.value.truncated };
  } else if (ext === "docx") {
    try {
      const doc = await parseDocxStructure(bytes);
      text = docStructureToText(doc);
      meta = { blockCount: doc.blockCount, tableCount: doc.tableCount, truncated: doc.truncated };
    } catch (e) {
      // A damaged or renamed file fails inside the ZIP or XML reader; all of those are the uploader's file, not a server fault.
      if (e instanceof WbError) throw e;
      throw new WbError("ไฟล์นี้ไม่ใช่เอกสาร Word ที่อ่านได้", 422);
    }
  } else if (ext === "txt" || ext === "md") {
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new WbError("อ่านข้อความจากไฟล์นี้ไม่ได้", 422);
    }
    meta = {};
  } else {
    const ex = await extractFile(bytes, input.fileName);
    text = ex.text;
    meta = { truncated: ex.truncated };
  }

  let truncated = meta.truncated === true;
  text = stripNul(text).trim();
  if (text.length > SOURCE_LIMITS.textChars) {
    text = text.slice(0, SOURCE_LIMITS.textChars);
    truncated = true;
  }
  if (!text) throw new WbError("อ่านข้อความจากไฟล์นี้ไม่ได้", 422);
  meta = { ...meta, truncated };

  return guard(async () => {
    await assertFileCount(orgId, projectId, ["doc", "figma"], SOURCE_FILES_PER_PROJECT, `เพิ่มไฟล์ได้สูงสุด ${SOURCE_FILES_PER_PROJECT} ไฟล์ต่อโปรเจกต์`);
    const row = await prisma.wbProjectSource.create({
      data: {
        organizationId: orgId,
        projectId,
        kind,
        name: cleanSourceName(input.fileName),
        text,
        meta: JSON.stringify(meta),
        sizeBytes: bytes.length,
        createdById: userId,
      },
      select: { ...LIST_SELECT },
    });
    return toDto(row);
  });
}

const dimension = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 20000 ? v : undefined;

export async function addScreenshotSource(
  orgId: string,
  userId: string,
  projectId: string,
  input: { name: unknown; images: unknown; width?: unknown; height?: unknown },
): Promise<SourceDto> {
  await requireProject(orgId, projectId);
  const checked = checkScreenshotImages(input.images);
  if (!checked.ok) throw new WbError(checked.problem, 422);
  const meta: SourceMeta = { imageCount: checked.value.length };
  const width = dimension(input.width);
  const height = dimension(input.height);
  if (width !== undefined) meta.width = width;
  if (height !== undefined) meta.height = height;
  return guard(async () => {
    await assertFileCount(orgId, projectId, ["screenshot"], SCREENSHOT_LIMITS.perProject, `เพิ่มภาพหน้าเว็บได้สูงสุด ${SCREENSHOT_LIMITS.perProject} ชุดต่อโปรเจกต์`);
    const row = await prisma.wbProjectSource.create({
      data: {
        organizationId: orgId,
        projectId,
        kind: "screenshot",
        name: cleanSourceName(input.name),
        text: "",
        meta: JSON.stringify(meta),
        images: JSON.stringify(checked.value),
        sizeBytes: checked.value.reduce((n, s) => n + s.length, 0),
        createdById: userId,
      },
      select: { ...LIST_SELECT },
    });
    return toDto(row);
  });
}

/** Writes the single row of a kind (channels or note): updates it when it exists, creates it otherwise. */
async function upsertSingle(orgId: string, userId: string, projectId: string, kind: "channels" | "note", name: string, text: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const existing = await tx.wbProjectSource.findFirst({ where: { organizationId: orgId, projectId, kind }, select: { id: true } });
    if (existing) {
      await tx.wbProjectSource.update({ where: { id: existing.id }, data: { text, sizeBytes: text.length } });
    } else {
      await tx.wbProjectSource.create({
        data: { organizationId: orgId, projectId, kind, name, text, sizeBytes: text.length, createdById: userId },
      });
    }
  });
}

export async function saveChannels(orgId: string, userId: string, projectId: string, input: unknown): Promise<{ channels: ChannelLinks; problems: string[] }> {
  await requireProject(orgId, projectId);
  const { value, problems } = normalizeChannels(input);
  await guard(() => upsertSingle(orgId, userId, projectId, "channels", "channels", JSON.stringify(value)));
  return { channels: value, problems };
}

export async function saveNote(orgId: string, userId: string, projectId: string, text: unknown): Promise<{ note: string }> {
  await requireProject(orgId, projectId);
  if (typeof text !== "string") throw new WbError("รูปแบบข้อมูลไม่ถูกต้อง", 400);
  const note = stripNul(text).trim().slice(0, SOURCE_LIMITS.noteChars);
  await guard(async () => {
    if (!note) {
      await prisma.wbProjectSource.deleteMany({ where: { organizationId: orgId, projectId, kind: "note" } });
      return;
    }
    await upsertSingle(orgId, userId, projectId, "note", "note", note);
  });
  return { note };
}

export async function deleteSource(orgId: string, projectId: string, sourceId: string): Promise<boolean> {
  await requireProject(orgId, projectId);
  return guard(async () => {
    const r = await prisma.wbProjectSource.deleteMany({ where: { id: sourceId, organizationId: orgId, projectId, kind: { in: FILE_KINDS } } });
    return r.count > 0;
  });
}

export async function loadSourcesForAi(orgId: string, projectId: string): Promise<SourcesForAi> {
  const empty = (): SourcesForAi => ({ docs: [], figma: [], note: "", channels: { ...EMPTY_CHANNELS, youtube: [], phones: [], emails: [] }, images: [] });
  await requireProject(orgId, projectId);
  let rows: Array<{ kind: string; name: string; text: string; images: string }>;
  try {
    rows = await prisma.wbProjectSource.findMany({
      where: { organizationId: orgId, projectId },
      select: { kind: true, name: true, text: true, images: true },
      orderBy: { createdAt: "asc" },
    });
  } catch (e) {
    if (isMissingStorage(e)) return empty();
    throw e;
  }
  const out = empty();
  for (const r of rows) {
    if (r.kind === "doc") out.docs.push({ name: r.name, text: r.text });
    else if (r.kind === "figma") out.figma.push({ name: r.name, text: r.text });
    else if (r.kind === "note") out.note = r.text;
    else if (r.kind === "channels") out.channels = parseChannels(r.text);
    else if (r.kind === "screenshot") {
      try {
        const checked = checkScreenshotImages(JSON.parse(r.images));
        if (checked.ok) out.images.push(...checked.value);
      } catch {
        // a damaged row is skipped
      }
    }
  }
  return out;
}

/* ---------- page-design images: slices and the AI scan ---------- */

export interface ScreenshotSlices {
  images: string[];
  /** Size of the original picture in pixels, when the upload reported it. */
  width?: number;
  height?: number;
  scan: SampleScan | null;
}

/** The stored slices of one screenshot source of the project, or null when there is no such source. */
export async function readScreenshotSlices(orgId: string, projectId: string, sourceId: string): Promise<ScreenshotSlices | null> {
  await requireProject(orgId, projectId);
  return guard(async () => {
    const row = await prisma.wbProjectSource.findFirst({
      where: { id: sourceId, organizationId: orgId, projectId, kind: "screenshot" },
      select: { images: true, meta: true },
    });
    if (!row) return null;
    let images: string[] = [];
    try {
      const checked = checkScreenshotImages(JSON.parse(row.images));
      if (checked.ok) images = checked.value;
    } catch {
      images = [];
    }
    const meta = parseMeta(row.meta);
    return { images, width: meta.width, height: meta.height, scan: meta.scan ?? null };
  });
}

/** Stores what the AI read from a screenshot source beside its other facts. False when the source is gone. */
export async function saveSampleScan(orgId: string, projectId: string, sourceId: string, scan: SampleScan): Promise<boolean> {
  await requireProject(orgId, projectId);
  return guard(async () => {
    const where = { id: sourceId, organizationId: orgId, projectId, kind: "screenshot" };
    const row = await prisma.wbProjectSource.findFirst({ where, select: { meta: true } });
    if (!row) return false;
    const r = await prisma.wbProjectSource.updateMany({ where, data: { meta: JSON.stringify({ ...parseMeta(row.meta), scan }) } });
    return r.count > 0;
  });
}

/** The scan of the oldest screenshot that has one (the build reads the oldest screenshot first), or null. */
export async function loadSampleScan(orgId: string, projectId: string): Promise<SampleScan | null> {
  let rows: Array<{ meta: string }>;
  try {
    rows = await prisma.wbProjectSource.findMany({
      where: { organizationId: orgId, projectId, kind: "screenshot" },
      select: { meta: true },
      orderBy: { createdAt: "asc" },
    });
  } catch (e) {
    if (isMissingStorage(e)) return null;
    throw e;
  }
  for (const r of rows) {
    const scan = parseMeta(r.meta).scan;
    if (scan) return scan;
  }
  return null;
}
