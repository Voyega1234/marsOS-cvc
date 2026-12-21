/**
 * Mars Report: pictures of the report's cards for Google Docs, Sheets and Slides, which cannot show the app's own
 * layout. They are taken from the HTML file laid out 1280px wide, so they look the same whatever the user's screen is.
 */
import { blockById } from "../blocks";
import { sliceAt } from "./layout";

export interface Shot { data: ArrayBuffer; dataUrl: string; width: number; height: number; pixelWidth?: number; pixelHeight?: number }
/** Pictures of one slide's card, keyed by block id ("gsc.queries"). A card taller than `maxSlice` comes as several pictures. */
export type Shots = Record<string, Shot[]>;

const VIEW_WIDTH = 1280;
const DEFAULT_PAD = 12; // room for shadows
const MAX_PIXELS = 16_000_000; // Safari refuses a larger canvas
const MAX_SIDE = 16_000;

function frameFor(html: string): Promise<HTMLIFrameElement> {
  return new Promise((resolve, reject) => {
    const f = document.createElement("iframe");
    f.setAttribute("sandbox", "allow-same-origin"); // no scripts
    f.setAttribute("aria-hidden", "true");
    f.tabIndex = -1;
    f.style.cssText = `position:fixed;left:-20000px;top:0;width:${VIEW_WIDTH}px;height:1000px;border:0;visibility:hidden`;
    f.onload = () => resolve(f);
    f.onerror = () => reject(new Error("สร้างภาพรายงานไม่สำเร็จ"));
    f.srcdoc = html;
    document.body.appendChild(f);
  });
}

async function loadImage(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

const isSafari = () => /^((?!chrome|android).)*safari/i.test(navigator.userAgent);

/** Height of a page in CSS px; it can depend on the width of the card, because a wide card is shown smaller than a narrow one */
export type MaxSlice = number | ((width: number) => number);
export interface ShotOptions {
  maxSlice: MaxSlice;
  /** picture pixels per CSS px */
  scale: number;
  /** default PNG */
  jpeg?: boolean;
  /** room around the picture, default 12px */
  pad?: number;
  /** on white paper instead of the app's own background */
  white?: boolean;
}

/** Opens the HTML file out of sight, waits for its fonts and pictures, and closes it again after `work`. */
async function withPage<T>(html: string, work: (doc: Document, css: string) => Promise<T>): Promise<T> {
  const frame = await frameFor(html);
  try {
    const doc = frame.contentDocument;
    if (!doc) throw new Error("สร้างภาพรายงานไม่สำเร็จ");
    await doc.fonts.ready;
    await Promise.all(Array.from(doc.images).map((i) => i.decode().catch(() => undefined)));
    const css = Array.from(doc.querySelectorAll("style")).map((s) => s.textContent || "").join("\n");
    return await work(doc, css);
  } finally {
    frame.remove();
  }
}

/** Rows of a long list that are in a picture. The full list is in the Excel file. */
const LIST_ROWS = 15;

/** A list of tens of rows would fill page after page: the first rows, then how many more there are. */
function trimLists(doc: Document, el: HTMLElement): void {
  const thai = doc.documentElement.lang === "th";
  for (const list of Array.from(el.querySelectorAll<HTMLElement>("tbody,ul,ol,div"))) {
    if (list.childElementCount <= LIST_ROWS + 2) continue;
    const rows = Array.from(list.children).map((x) => ({ x, r: x.getBoundingClientRect() })).filter(({ r }) => r.height > 0);
    // Rows are under each other. The bars of a chart and the cells of a grid are not
    if (rows.length <= LIST_ROWS + 2 || rows.some(({ r }, i) => i > 0 && r.top < rows[i - 1].r.bottom - 2)) continue;
    const rest = rows.slice(LIST_ROWS);
    rest.forEach(({ x }) => x.remove());
    const more = thai ? `อีก ${rest.length.toLocaleString("en-US")} รายการ` : `${rest.length.toLocaleString("en-US")} more`;
    const isTable = list.tagName === "TBODY";
    const line = doc.createElement(isTable ? "td" : list.tagName === "DIV" ? "div" : "li");
    line.textContent = more;
    line.style.cssText = "padding:10px 12px;text-align:center;list-style:none;font-size:13px;color:#64748B";
    if (isTable) {
      line.setAttribute("colspan", "99");
      const tr = doc.createElement("tr");
      tr.append(line);
      list.append(tr);
    } else list.append(line);
  }
}

/** What scrolls or is hidden on the screen is made visible for the picture. */
function prepare(doc: Document, el: HTMLElement): void {
  // Pictures of other sites that could not be put in the file would stay blank: keep the space only
  el.querySelectorAll("img").forEach((i) => { if (!(i.getAttribute("src") || "").startsWith("data:")) i.style.visibility = "hidden"; });
  trimLists(doc, el);
  // A list that scrolls on the screen is shown without the scroll bar
  el.querySelectorAll<HTMLElement>("*").forEach((x) => {
    const s = doc.defaultView!.getComputedStyle(x);
    if ((s.overflowY === "auto" || s.overflowY === "scroll") && x.scrollHeight > x.clientHeight + 1 && x.scrollHeight < 4000) { x.style.maxHeight = "none"; x.style.height = "auto"; }
  });
  // A table wider than its card is made smaller until every column is in the picture
  el.querySelectorAll<HTMLElement>("*").forEach((x) => {
    const inner = x.firstElementChild;
    if (!(inner instanceof doc.defaultView!.HTMLElement) || !/auto|scroll/.test(doc.defaultView!.getComputedStyle(x).overflowX)) return;
    for (let zoom = 0.98; x.scrollWidth > x.clientWidth && zoom >= 0.5; zoom -= 0.02) inner.style.setProperty("zoom", zoom.toFixed(2));
  });
}

/** A picture of every card. A card taller than `maxSlice` comes as several pictures. */
export function takeShots(html: string, o: ShotOptions): Promise<Shots> {
  return withPage(html, async (doc, css) => {
    const out: Shots = {};
    for (const el of Array.from(doc.querySelectorAll<HTMLElement>("[data-snapshot]"))) {
      const id = el.dataset.snapshot;
      if (!id || !blockById(id)) continue;
      const shots = await picture(doc, el, css, o);
      if (shots) out[id] = shots;
    }
    return out;
  });
}

/** Every element that matches, in page order. An element taller than `maxSlice` comes as several pictures. */
export function takeElements(html: string, selector: string, o: ShotOptions): Promise<Shot[][]> {
  return withPage(html, async (doc, css) => {
    const out: Shot[][] = [];
    for (const el of Array.from(doc.querySelectorAll<HTMLElement>(selector))) {
      const shots = await picture(doc, el, css, o);
      if (shots) out.push(shots);
    }
    return out;
  });
}

async function picture(doc: Document, el: HTMLElement, css: string, o: ShotOptions): Promise<Shot[] | null> {
  prepare(doc, el);
  const box = el.getBoundingClientRect();
  return box.width < 1 || box.height < 1 ? null : shoot(doc, el, box, css, o);
}

/** CSS px above a chart where the card is never cut */
const CHART_HEAD = 32;

async function shoot(doc: Document, el: HTMLElement, box: DOMRect, css: string, o: ShotOptions): Promise<Shot[]> {
  const PAD = o.pad ?? DEFAULT_PAD;
  const width = Math.ceil(box.width) + PAD * 2;
  const height = Math.ceil(box.height);
  const maxSlice = typeof o.maxSlice === "number" ? o.maxSlice : o.maxSlice(box.width);
  const solid = Array.from(el.querySelectorAll("svg,img,tr,p,h2,h3,h4,h5,button,select,li,dt,dd,span"))
    .map((x) => ({ r: x.getBoundingClientRect(), chart: x.tagName.toLowerCase() === "svg" }))
    .filter(({ r }) => r.height > 0 && r.height < maxSlice)
    // The strip above a chart is part of it: the title or the number there belongs to the chart
    .map(({ r, chart }) => ({ top: r.top - box.top - (chart && r.height > 60 ? CHART_HEAD : 0), bottom: r.bottom - box.top }));
  let root: Element = el;
  while (root.childElementCount === 1) root = root.firstElementChild!;
  const preferred: number[] = [];
  const kids = Array.from(root.children).map((c) => c.getBoundingClientRect());
  kids.forEach((r, i) => { if (i > 0 && r.top >= kids[i - 1].bottom) preferred.push((kids[i - 1].bottom + r.top) / 2 - box.top); });
  const cuts = sliceAt(height, maxSlice, solid, preferred);

  const background = o.white ? "#FFFFFF" : doc.defaultView!.getComputedStyle(doc.documentElement).getPropertyValue("--page-gradient").trim();
  const xhtml = "http://www.w3.org/1999/xhtml";
  const page = document.implementation.createDocument(xhtml, "html", null);
  const html = page.documentElement;
  html.setAttribute("class", doc.documentElement.className);
  const style = page.createElementNS(xhtml, "style");
  // Glass blur is drawn as a plain rectangle over the text in an SVG picture
  style.textContent = `${css}\nbody::before{display:none!important}*{scrollbar-width:none!important}*::-webkit-scrollbar{display:none!important}*{-webkit-backdrop-filter:none!important;backdrop-filter:none!important}`;
  const body = page.createElementNS(xhtml, "body");
  body.setAttribute("class", doc.body.className);
  body.setAttribute("style", `${doc.body.getAttribute("style") || ""};margin:0;min-height:0;width:${width}px;height:${height + PAD * 2}px;background:${background || "transparent"}`);
  const wrap = page.createElementNS(xhtml, "div");
  wrap.setAttribute("class", "report-file");
  wrap.setAttribute("style", `margin:0;max-width:none;padding:${PAD}px;width:${Math.ceil(box.width)}px;box-sizing:content-box`);
  wrap.appendChild(page.importNode(el, true));
  body.appendChild(wrap);
  html.append(style, body);
  // Characters that are not allowed in XML would make the whole picture fail
  const xml = new XMLSerializer().serializeToString(html).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "");
  // The picture is as wide as the page was, so that the CSS picks the same layout
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${VIEW_WIDTH}" height="${height + PAD * 2}"><foreignObject x="0" y="0" width="100%" height="100%">${xml}</foreignObject></svg>`;
  const img = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
  // Safari draws embedded fonts and pictures only from the second time on
  if (isSafari()) { drawPart(img, width, 0, 50, 1); await new Promise((r) => setTimeout(r, 400)); }

  const shots: Shot[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const top = i === 0 ? 0 : cuts[i] + PAD;
    const bottom = i === cuts.length - 2 ? height + PAD * 2 : cuts[i + 1] + PAD;
    const h = Math.ceil(bottom - top);
    const canvas = drawPart(img, width, top, h, Math.min(o.scale, Math.sqrt(MAX_PIXELS / (width * h)), MAX_SIDE / h));
    const type = o.jpeg ? "image/jpeg" : "image/png";
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, type, 0.92));
    if (!blob) throw new Error("สร้างภาพรายงานไม่สำเร็จ");
    shots.push({ data: await blob.arrayBuffer(), dataUrl: canvas.toDataURL(type, 0.92), width, height: h, pixelWidth: canvas.width, pixelHeight: canvas.height });
  }
  return shots;
}

function drawPart(img: HTMLImageElement, width: number, top: number, height: number, scale: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("เบราว์เซอร์นี้สร้างภาพรายงานไม่ได้");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, -top, img.naturalWidth || VIEW_WIDTH, img.naturalHeight);
  return canvas;
}
