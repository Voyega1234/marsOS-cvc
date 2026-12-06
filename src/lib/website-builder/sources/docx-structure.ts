/**
 * Reads a .docx with its structure kept (headings, lists, tables) and renders it as a compact outline for the model.
 * Pure. The file is hostile: sizes are capped, XML is read with a single linear scan, nothing is evaluated.
 */
import { readZipEntries, readZipEntry } from "../zip-read";
import { cleanText, decodeEntities } from "../profile-import/ooxml-text";
import { SOURCE_LIMITS, type DocBlock, type DocSection, type DocStructure } from "./types";

const MAX_BLOCKS = 2_000;
const MAX_ROWS = 200;
const MAX_CELLS = 12;
const MAX_TEXT = 2_000;
const DOC_XML_BYTES = 8 * 1024 * 1024;

interface Tag {
  name: string;
  closing: boolean;
  selfClosing: boolean;
  raw: string;
}

/** Linear scan: calls onTag for each element tag and onText for text between tags. Stops when onTag/onText returns true. */
function scanXml(xml: string, onTag: (t: Tag) => boolean | void, onText: (s: string) => void): void {
  let i = 0;
  const n = xml.length;
  while (i < n) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) {
      onText(xml.slice(i));
      return;
    }
    if (lt > i) onText(xml.slice(i, lt));
    if (xml.startsWith("<!--", lt)) {
      const e = xml.indexOf("-->", lt + 4);
      i = e < 0 ? n : e + 3;
      continue;
    }
    const gt = xml.indexOf(">", lt + 1);
    if (gt < 0) return;
    const inner = xml.slice(lt + 1, gt);
    i = gt + 1;
    const c = inner.charCodeAt(0);
    if (c === 63 /* ? */ || c === 33 /* ! */) continue;
    const closing = c === 47; // "/"
    const body = closing ? inner.slice(1) : inner;
    const selfClosing = !closing && inner.endsWith("/");
    let end = 0;
    while (end < body.length && !/[\s/]/.test(body[end])) end++;
    if (onTag({ name: body.slice(0, end), closing, selfClosing, raw: body }) === true) return;
  }
}

function attr(raw: string, name: string): string {
  const m = new RegExp(`(?:^|\\s)${name.replace(":", "\\:")}\\s*=\\s*"([^"]*)"`).exec(raw);
  return m ? decodeEntities(m[1]) : "";
}

function tidy(s: string): string {
  return cleanText(s).replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
}

/** numId -> level -> ordered? Empty map when numbering.xml is missing or unreadable. */
function parseNumbering(xml: string): Map<string, Map<number, boolean>> {
  const abstracts = new Map<string, Map<number, boolean>>();
  const nums = new Map<string, string>();
  let curAbs = "";
  let curLvl = -1;
  let curNum = "";
  scanXml(
    xml,
    (t) => {
      if (t.name === "w:abstractNum") curAbs = t.closing ? "" : attr(t.raw, "w:abstractNumId");
      else if (t.name === "w:lvl") {
        curLvl = t.closing ? -1 : Number(attr(t.raw, "w:ilvl") || "0");
        if (!t.closing && curAbs && !abstracts.has(curAbs)) abstracts.set(curAbs, new Map());
      } else if (t.name === "w:numFmt" && !t.closing && curAbs && curLvl >= 0) {
        abstracts.get(curAbs)?.set(curLvl, attr(t.raw, "w:val") !== "bullet");
      } else if (t.name === "w:num") curNum = t.closing ? "" : attr(t.raw, "w:numId");
      else if (t.name === "w:abstractNumId" && !t.closing && curNum) nums.set(curNum, attr(t.raw, "w:val"));
    },
    () => undefined,
  );
  const out = new Map<string, Map<number, boolean>>();
  nums.forEach((absId, numId) => {
    const levels = abstracts.get(absId);
    if (levels) out.set(numId, levels);
  });
  return out;
}

export async function parseDocxStructure(bytes: Uint8Array): Promise<DocStructure> {
  const entries = readZipEntries(bytes);
  const docEntry = entries.find((e) => e.name === "word/document.xml");
  if (!docEntry) throw new Error("not a Word document");
  const xml = new TextDecoder("utf-8").decode(await readZipEntry(bytes, docEntry, DOC_XML_BYTES));
  let numbering = new Map<string, Map<number, boolean>>();
  const numEntry = entries.find((e) => e.name === "word/numbering.xml");
  if (numEntry) {
    try {
      numbering = parseNumbering(new TextDecoder("utf-8").decode(await readZipEntry(bytes, numEntry)));
    } catch {
      numbering = new Map();
    }
  }

  const sections: DocSection[] = [];
  let current: DocSection | null = null;
  let blockCount = 0;
  let tableCount = 0;
  let totalChars = 0;
  let truncated = false;
  let lastList: Extract<DocBlock, { t: "list" }> | null = null;

  const startSection = (heading: string, level: number) => {
    current = { ref: `S${sections.length + 1}`, heading, level, blocks: [] };
    sections.push(current);
  };
  const canAdd = (chars: number): boolean => {
    if (blockCount >= MAX_BLOCKS || totalChars + chars > SOURCE_LIMITS.docChars) {
      truncated = true;
      return false;
    }
    return true;
  };
  const addBlock = (b: DocBlock) => {
    if (!current) startSection("", 0);
    (current as DocSection).blocks.push(b);
    blockCount++;
  };

  // paragraph state
  let pDepth = 0;
  let parts: string[] = [];
  let style = "";
  let inPPr = false;
  let inT = false;
  let delDepth = 0;
  let inNumPr = false;
  let numId = "";
  let hasNum = false;
  let ilvl = 0;
  // table state
  let tblDepth = 0;
  let rows: string[][] = [];
  let rowCells: string[] | null = null;
  let cellParts: string[] = [];
  let inCell = false;

  const finishParagraph = () => {
    const text = tidy(parts.join(""));
    const st = style.toLowerCase().replace(/\s+/g, "");
    const wasNum = hasNum;
    const lvl = ilvl;
    const nid = numId;
    parts = [];
    style = "";
    hasNum = false;
    numId = "";
    ilvl = 0;
    if (!text) return;
    if (tblDepth > 0) {
      cellParts.push(text);
      return;
    }
    if (!canAdd(text.length)) return;
    const hm = /^heading([1-6])$/.exec(st);
    if (hm || st === "title") {
      lastList = null;
      totalChars += text.length;
      const level = hm ? Number(hm[1]) : 1;
      startSection(text, level);
      (current as DocSection).blocks.push({ t: "heading", level, text });
      blockCount++;
      return;
    }
    totalChars += text.length;
    if (wasNum) {
      const item = { level: lvl, text };
      if (lastList && current && current.blocks[current.blocks.length - 1] === lastList) {
        lastList.items.push(item);
      } else {
        const ordered = numbering.get(nid)?.get(lvl) ?? false;
        const block: Extract<DocBlock, { t: "list" }> = { t: "list", ordered, items: [item] };
        addBlock(block);
        lastList = block;
      }
      return;
    }
    lastList = null;
    addBlock({ t: "para", text });
  };

  scanXml(
    xml,
    (t) => {
      const { name, closing, selfClosing } = t;
      if (name === "w:del" || name === "w:moveFrom") {
        if (!selfClosing) delDepth += closing ? -1 : 1;
        if (delDepth < 0) delDepth = 0;
        return;
      }
      if (name === "w:p") {
        if (selfClosing) return;
        if (!closing) pDepth++;
        else if (pDepth > 0 && --pDepth === 0) {
          finishParagraph();
          inPPr = false;
          inT = false;
          if (truncated) return true;
        }
        return;
      }
      if (pDepth > 0) {
        if (name === "w:pPr") inPPr = !closing && !selfClosing;
        else if (name === "w:pStyle" && !closing && pDepth === 1) style = attr(t.raw, "w:val");
        else if (name === "w:numPr") inNumPr = !closing && !selfClosing;
        else if (name === "w:ilvl" && !closing && inNumPr) {
          hasNum = true;
          ilvl = Math.max(0, Math.min(8, Number(attr(t.raw, "w:val")) || 0));
        } else if (name === "w:numId" && !closing && inNumPr) {
          hasNum = attr(t.raw, "w:val") !== "0";
          numId = attr(t.raw, "w:val");
        } else if (name === "w:t") inT = !closing && !selfClosing;
        else if ((name === "w:tab" || name === "w:br" || name === "w:cr") && !closing && !inPPr) parts.push(" ");
        return;
      }
      if (name === "w:tbl") {
        if (closing) {
          if (tblDepth > 0 && --tblDepth === 0) {
            lastList = null;
            if (canAdd(0)) {
              addBlock({ t: "table", rows });
              tableCount++;
            }
            rows = [];
            if (truncated) return true;
          }
        } else {
          if (tblDepth === 0) rows = [];
          tblDepth++;
        }
        return;
      }
      if (tblDepth === 1) {
        if (name === "w:tr") {
          if (closing) {
            if (rowCells && rows.length < MAX_ROWS) rows.push(rowCells);
            rowCells = null;
          } else if (!selfClosing) rowCells = [];
        } else if (name === "w:tc") {
          if (closing) {
            if (inCell && rowCells) {
              const text = cellParts.join(" / ").slice(0, MAX_TEXT);
              totalChars += text.length;
              if (rowCells.length < MAX_CELLS) rowCells.push(text);
            }
            inCell = false;
            cellParts = [];
          } else if (!selfClosing) {
            inCell = true;
            cellParts = [];
          }
        }
      }
    },
    (s) => {
      if (inT && pDepth > 0 && delDepth === 0) parts.push(decodeEntities(s));
    },
  );

  // The scanner resets pDepth only on balanced input; flush a paragraph left open by a cut-off file.
  if (pDepth > 0) finishParagraph();

  return { sections, blockCount, tableCount, truncated };
}

export function docStructureToText(doc: DocStructure, maxChars: number = SOURCE_LIMITS.docChars): string {
  const lines: string[] = [];
  for (const s of doc.sections) {
    lines.push(s.heading ? `## [${s.ref}] ${s.heading}` : `## [${s.ref}]`);
    for (const b of s.blocks) {
      if (b.t === "heading") continue; // the section line already carries it
      if (b.t === "para") lines.push(b.text);
      else if (b.t === "list") {
        const counters: number[] = [];
        for (const it of b.items) {
          counters.length = it.level + 1;
          for (let k = 0; k <= it.level; k++) counters[k] = counters[k] ?? 0;
          counters[it.level]++;
          const mark = b.ordered ? `${counters[it.level]}.` : "-";
          lines.push(`${"  ".repeat(it.level)}${mark} ${it.text}`);
        }
      } else for (const r of b.rows) lines.push(`| ${r.join(" | ")} |`);
    }
  }
  let out = "";
  for (const line of lines) {
    const next = out ? `${out}\n${line}` : line;
    if (next.length > maxChars) break;
    out = next;
  }
  return out;
}
