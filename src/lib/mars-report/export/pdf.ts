/**
 * Mars Report: slide pictures as a PDF, A4 landscape. The pages are JPEG pictures placed as they are, so no PDF
 * package is needed. Pure: runs in Node and in the browser.
 */
export interface PdfPicture { jpeg: Uint8Array; /** pixels of the JPEG */ pixelWidth: number; pixelHeight: number; /** size it was laid out at */ width: number; height: number }
export interface Placed { picture: PdfPicture; x: number; y: number; w: number; h: number }

export const PAGE_W = 841.89;
export const PAGE_H = 595.28;
const MARGIN = 18;
/** Tallest picture, in CSS px, that stays readable on one page. Longer slides continue on the next page. */
export const PDF_SLICE = 1080;

const BOX_W = PAGE_W - MARGIN * 2;
const BOX_H = PAGE_H - MARGIN * 2;

/** One picture to a page, centred. `notes` go under the last picture when there is room, else on a page of their own. y is from the top. */
export function layoutPages(slides: PdfPicture[], notes: PdfPicture[] = []): Placed[][] {
  const pages = slides.map((p): Placed[] => {
    const k = Math.min(BOX_W / p.width, BOX_H / p.height);
    return [{ picture: p, x: (PAGE_W - p.width * k) / 2, y: (PAGE_H - p.height * k) / 2, w: p.width * k, h: p.height * k }];
  });
  if (!notes.length) return pages;
  const k = BOX_W / Math.max(...notes.map((n) => n.width));
  const need = notes.reduce((sum, n) => sum + n.height * k, 0);
  const last = pages[pages.length - 1]?.[0];
  let y = MARGIN;
  let page = pages[pages.length - 1];
  if (last && last.h + need <= BOX_H) {
    last.y = (PAGE_H - last.h - need) / 2; // the slide and its notes are centred together
    y = last.y + last.h;
  } else {
    page = [];
    pages.push(page);
  }
  for (const n of notes) {
    page.push({ picture: n, x: MARGIN, y, w: n.width * k, h: n.height * k });
    y += n.height * k;
  }
  return pages;
}

const n2 = (x: number) => x.toFixed(2);
/** PDF text as UTF-16, so Thai titles are kept */
const hexText = (s: string) => `<FEFF${Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16).padStart(4, "0")).join("").toUpperCase()}>`;

export function buildPdf(pages: Placed[][], title: string, language = "th-TH"): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let size = 0;
  const write = (p: string | Uint8Array) => {
    const b = typeof p === "string" ? enc.encode(p) : p;
    parts.push(b);
    size += b.length;
  };
  const object = (id: number, ...body: (string | Uint8Array)[]) => {
    offsets[id] = size;
    write(`${id} 0 obj\n`);
    body.forEach(write);
    write("\nendobj\n");
  };
  // 1 catalog, 2 page list, 3 info, then for each page: page, content, pictures
  let next = 4;
  const plan = pages.map((items) => {
    const page = next++;
    const content = next++;
    return { items, page, content, pictures: items.map(() => next++) };
  });

  write("%PDF-1.4\n");
  write(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // marks the file as binary
  object(1, `<< /Type /Catalog /Pages 2 0 R /Lang (${language}) /ViewerPreferences << /DisplayDocTitle true >> >>`);
  object(2, `<< /Type /Pages /Count ${plan.length} /Kids [${plan.map((p) => `${p.page} 0 R`).join(" ")}] >>`);
  object(3, `<< /Title ${hexText(title)} /Producer (MarsOS) >>`);
  for (const p of plan) {
    const names = p.pictures.map((id, i) => `/P${i} ${id} 0 R`).join(" ");
    const draw = p.items.map((it, i) => `q ${n2(it.w)} 0 0 ${n2(it.h)} ${n2(it.x)} ${n2(PAGE_H - it.y - it.h)} cm /P${i} Do Q`).join("\n");
    object(p.page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /XObject << ${names} >> >> /Contents ${p.content} 0 R >>`);
    object(p.content, `<< /Length ${enc.encode(draw).length} >>\nstream\n${draw}\nendstream`);
    p.items.forEach((it, i) => object(p.pictures[i],
      `<< /Type /XObject /Subtype /Image /Width ${it.picture.pixelWidth} /Height ${it.picture.pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${it.picture.jpeg.length} >>\nstream\n`,
      it.picture.jpeg, "\nendstream"));
  }
  const start = size;
  write(`xref\n0 ${next}\n0000000000 65535 f \n`);
  for (let id = 1; id < next; id++) write(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  write(`trailer\n<< /Size ${next} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${start}\n%%EOF\n`);

  const out = new Uint8Array(size);
  let at = 0;
  for (const b of parts) { out.set(b, at); at += b.length; }
  return out;
}
