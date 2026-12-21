/**
 * Mars Report: gets the cards of the screen ready for a file. Works on the copy of the report, never on the page itself.
 * No server imports: safe in the browser.
 */
import { badgeEnglish, cardEnglish, COUNTRIES, OWN_WORDS } from "./cards-english";

/** Buttons that open something in the app. On paper they are only noise. */
export const DEAD = /^(ดูทั้งหมด|ดูคำตอบทั้งหมด|ดูคู่แข่ง|ดูคำตอบเต็ม|ดูเพิ่ม \([\d,]+\)|ย่อ|ดูรายละเอียด|ซ่อนรายละเอียด|ลองอีกครั้ง|Export|Export CSV)$/;
/** Text that tells the reader to press something */
const HINTS: [RegExp, string][] = [
  [/ ดูรายการเต็มได้ที่ปุ่ม "ดูทั้งหมด"/, ""],
  [/ · ชี้หรือแตะบนกราฟเพื่อดูค่าของแต่ละวัน คลิกเพื่อค้างค่าไว้/, ""],
];

export const withoutHints = (text: string) => HINTS.reduce((t, [re, to]) => t.replace(re, to), text);

const words = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();

function textNodes(root: Element): Text[] {
  const walker = root.ownerDocument.createTreeWalker(root, 4 /* text */);
  const out: Text[] = [];
  while (walker.nextNode()) if (walker.currentNode.nodeValue?.trim()) out.push(walker.currentNode as Text);
  return out;
}

function removeDeadControls(card: Element) {
  card.querySelectorAll("label.search-pill,svg.lucide-chevron-right,svg.lucide-chevron-down").forEach((el) => el.remove());
  // A switch keeps the choice that is on: it says what the numbers are about
  card.querySelectorAll('button[aria-pressed="false"]').forEach((el) => { if (el.parentElement?.querySelector(':scope > button[aria-pressed="true"]')) el.remove(); });
  card.querySelectorAll("button").forEach((button) => {
    const text = words(button);
    if (text === "ก่อนหน้า" && button.parentElement && words(button.parentElement).endsWith("ถัดไป")) { button.parentElement.remove(); return; }
    if (!DEAD.test(text) && !(text === "" && button.closest("td"))) return;
    const row = button.parentElement;
    button.remove();
    // A bar that held nothing but the button would leave an empty strip
    if (row && row !== card && !words(row) && !row.querySelector("svg,img,input,select,button")) row.remove();
  });
}

/** The Thai header above a cell, "" outside a table */
function headerOf(cell: HTMLTableCellElement | null, headers: Map<Element, string[]>): string {
  const table = cell?.closest("table");
  return (cell && table && headers.get(table)?.[cell.cellIndex]) || "";
}

function translate(card: Element) {
  // Read every header first: they are translated too
  const headers = new Map<Element, string[]>();
  card.querySelectorAll("table").forEach((t) => headers.set(t, Array.from(t.querySelectorAll("thead tr:first-child > *")).map(words)));
  for (const node of textNodes(card)) {
    const raw = node.nodeValue ?? "";
    const header = headerOf(node.parentElement?.closest<HTMLTableCellElement>("tbody td, tbody th") ?? null, headers);
    const text = raw.replace(/\s+/g, " ").trim();
    let to = OWN_WORDS.has(header) ? badgeEnglish(text) : header === "ประเทศ" ? COUNTRIES[text] ?? cardEnglish(text) : cardEnglish(text);
    if (to === text) continue;
    // "…in 12 of 40 answers": text that goes on after a number is not a new sentence
    if (/^\s/.test(raw) && node.previousSibling && /^[A-Z][a-z]/.test(to)) to = to[0].toLowerCase() + to.slice(1);
    node.nodeValue = (/^\s/.test(raw) ? " " : "") + to + (/\s$/.test(raw) ? " " : "");
  }
}

export function prepareCards(report: Element, language: string) {
  report.querySelectorAll("[data-snapshot]").forEach((card) => {
    // React writes "3 of 5" as separate texts: join them, so a sentence is read as a sentence
    card.normalize();
    removeDeadControls(card);
    for (const node of textNodes(card)) {
      const text = withoutHints(node.nodeValue ?? "");
      if (text !== node.nodeValue) node.nodeValue = text;
    }
    if (language !== "th") translate(card);
  });
}
