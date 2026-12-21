/**
 * Mars Report: pictures of the report's sections for Google Docs and Google Sheets, which cannot show the app's own
 * layout. They are taken from the HTML file laid out 1280px wide, so they look the same whatever the user's screen is.
 */
import { isSourceId, type SourceId } from "../types";

export interface Shot { data: ArrayBuffer; dataUrl: string; width: number; height: number }
export type Shots = Partial<Record<SourceId, Shot[]>>;

const VIEW_WIDTH = 1280;
const PAD = 12; // room for shadows

/** Places where a section can be cut without going through a line of text, a picture or a table row. */
export function sliceAt(height: number, maxSlice: number, solid: { top: number; bottom: number }[], preferred: number[]): number[] {
  const cuts = [0];
  const free = (y: number) => !solid.some((b) => b.top < y - 0.5 && b.bottom > y + 0.5);
  let from = 0;
  while (height - from > maxSlice) {
    const limit = from + maxSlice;
    // 1. between two cards, 2. between two rows, 3. at the page end
    const card = preferred.filter((y) => y > from + maxSlice * 0.4 && y <= limit && free(y)).pop();
    let y = card;
    if (y === undefined) for (let t = Math.floor(limit); t > from + maxSlice * 0.3; t -= 2) if (free(t)) { y = t; break; }
    from = y ?? limit;
    cuts.push(from);
  }
  cuts.push(height);
  return cuts;
}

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

/** `maxSlice` = height in CSS px of one piece. `scale` = picture pixels per CSS px. */
export async function takeShots(html: string, o: { maxSlice: number; scale: number }): Promise<Shots> {
  const frame = await frameFor(html);
  try {
    const doc = frame.contentDocument;
    if (!doc) throw new Error("สร้างภาพรายงานไม่สำเร็จ");
    await doc.fonts.ready;
    await Promise.all(Array.from(doc.images).map((i) => i.decode().catch(() => undefined)));
    const css = Array.from(doc.querySelectorAll("style")).map((s) => s.textContent || "").join("\n");
    const out: Shots = {};
    for (const el of Array.from(doc.querySelectorAll<HTMLElement>("[data-snapshot]"))) {
      const source = el.dataset.snapshot;
      if (!isSourceId(source)) continue;
      // Pictures of other sites that could not be put in the file would stay blank: keep the space only
      el.querySelectorAll("img").forEach((i) => { if (!(i.getAttribute("src") || "").startsWith("data:")) i.style.visibility = "hidden"; });
      // A list that scrolls on the screen is shown in full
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
      const box = el.getBoundingClientRect();
      if (box.width < 1 || box.height < 1) continue;
      out[source] = await shoot(doc, el, box, css, o);
    }
    return out;
  } finally {
    frame.remove();
  }
}

async function shoot(doc: Document, el: HTMLElement, box: DOMRect, css: string, o: { maxSlice: number; scale: number }): Promise<Shot[]> {
  const width = Math.ceil(box.width) + PAD * 2;
  const height = Math.ceil(box.height);
  const solid = Array.from(el.querySelectorAll("svg,img,tr,p,h2,h3,h4,h5,button,select,li,dt,dd,span"))
    .map((x) => x.getBoundingClientRect())
    .filter((r) => r.height > 0 && r.height < o.maxSlice)
    .map((r) => ({ top: r.top - box.top, bottom: r.bottom - box.top }));
  const root = el.firstElementChild ?? el;
  const preferred: number[] = [];
  const kids = Array.from(root.children).map((c) => c.getBoundingClientRect());
  kids.forEach((r, i) => { if (i > 0 && r.top >= kids[i - 1].bottom) preferred.push((kids[i - 1].bottom + r.top) / 2 - box.top); });
  const cuts = sliceAt(height, o.maxSlice, solid, preferred);

  const background = doc.defaultView!.getComputedStyle(doc.documentElement).getPropertyValue("--page-gradient").trim();
  const xhtml = "http://www.w3.org/1999/xhtml";
  const page = document.implementation.createDocument(xhtml, "html", null);
  const html = page.documentElement;
  html.setAttribute("class", doc.documentElement.className);
  const style = page.createElementNS(xhtml, "style");
  style.textContent = `${css}\nbody::before{display:none!important}*{scrollbar-width:none!important}*::-webkit-scrollbar{display:none!important}`;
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
    const canvas = drawPart(img, width, top, h, o.scale);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
    if (!blob) throw new Error("สร้างภาพรายงานไม่สำเร็จ");
    shots.push({ data: await blob.arrayBuffer(), dataUrl: canvas.toDataURL("image/png"), width, height: h });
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
