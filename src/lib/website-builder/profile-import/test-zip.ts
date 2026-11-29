/** Test helper: a tiny zip writer (stored + deflate) and OOXML fixture builders. Not used by production code. */
import { deflateRawSync } from "node:zlib";

export interface TestZipEntry {
  name: string;
  data: Buffer | string;
  method?: 0 | 8;
  /** Override the declared uncompressed size in both headers (to fake a zip bomb). */
  declaredSize?: number;
}

export function buildZip(entries: TestZipEntry[]): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const raw = typeof e.data === "string" ? Buffer.from(e.data, "utf8") : e.data;
    const method = e.method ?? 8;
    const stored = method === 8 ? deflateRawSync(raw) : raw;
    const name = Buffer.from(e.name, "utf8");
    const usize = e.declaredSize ?? raw.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(0, 14); // crc (the reader does not check it)
    local.writeUInt32LE(stored.length, 18);
    local.writeUInt32LE(usize, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, stored);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(stored.length, 20);
    central.writeUInt32LE(usize, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + stored.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, eocd]));
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function docxXml(paras: { text: string; style?: string }[]): string {
  const body = paras
    .map((p) => `<w:p>${p.style ? `<w:pPr><w:pStyle w:val="${p.style}"/></w:pPr>` : ""}<w:r><w:t xml:space="preserve">${esc(p.text)}</w:t></w:r></w:p>`)
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`;
}

export function buildDocx(paras: { text: string; style?: string }[], rawXml?: string): Uint8Array {
  return buildZip([
    { name: "[Content_Types].xml", data: "<Types/>" },
    { name: "word/document.xml", data: rawXml ?? docxXml(paras) },
  ]);
}

export function buildPptx(slides: string[][]): Uint8Array {
  const entries: TestZipEntry[] = [{ name: "ppt/presentation.xml", data: "<p:presentation/>" }];
  slides.forEach((lines, i) => {
    const paras = lines.map((l) => `<a:p><a:r><a:t>${esc(l)}</a:t></a:r></a:p>`).join("");
    entries.push({ name: `ppt/slides/slide${i + 1}.xml`, data: `<p:sld><p:cSld><p:spTree><p:sp><p:txBody>${paras}</p:txBody></p:sp></p:spTree></p:cSld></p:sld>` });
  });
  return buildZip(entries);
}

/** `rows` of cells; a cell is a plain string (shared string) or { f, v } for a formula with a cached value. */
export function buildXlsx(rows: (string | { f: string; v: string })[][]): Uint8Array {
  const shared: string[] = [];
  const idx = (s: string) => {
    let i = shared.indexOf(s);
    if (i < 0) i = shared.push(s) - 1;
    return i;
  };
  const colName = (j: number) => String.fromCharCode(65 + j);
  const sheetRows = rows
    .map((r, i) => {
      const cells = r
        .map((c, j) =>
          typeof c === "string"
            ? `<c r="${colName(j)}${i + 1}" t="s"><v>${idx(c)}</v></c>`
            : `<c r="${colName(j)}${i + 1}" t="str"><f>${esc(c.f)}</f><v>${esc(c.v)}</v></c>`,
        )
        .join("");
      return `<row r="${i + 1}">${cells}</row>`;
    })
    .join("");
  const sheet = `<worksheet><sheetData>${sheetRows}</sheetData></worksheet>`;
  const sst = `<sst>${shared.map((s) => `<si><t>${esc(s)}</t></si>`).join("")}</sst>`;
  return buildZip([
    { name: "xl/workbook.xml", data: "<workbook/>" },
    { name: "xl/sharedStrings.xml", data: sst },
    { name: "xl/worksheets/sheet1.xml", data: sheet },
  ]);
}
