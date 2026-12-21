/**
 * Mars Report: the report on the screen as one HTML file. Same markup and same CSS as the app, with fonts and pictures
 * inside the file, so it opens anywhere without MarsOS. Browser only. Always light.
 */
import { prepareCards } from "./cards";

const cache = new Map<string, Promise<string | null>>();

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** null = could not be read (another site without CORS, or gone) */
function embed(url: string): Promise<string | null> {
  let p = cache.get(url);
  if (!p) {
    p = fetch(url, { credentials: new URL(url, location.href).origin === location.origin ? "same-origin" : "omit" })
      .then(async (r) => (r.ok ? toDataUrl(await r.blob()) : null))
      .catch(() => null);
    cache.set(url, p);
  }
  return p;
}

const plain = (s: string) => s.replace(/["'\s]/g, "").toLowerCase();

/** Fonts come in many files, one per group of characters. Only those this page has loaded are needed. */
function fontIsLoaded(rule: CSSFontFaceRule): boolean {
  const family = plain(rule.style.getPropertyValue("font-family"));
  const range = plain(rule.style.getPropertyValue("unicode-range"));
  let known = false;
  let loaded = false;
  document.fonts.forEach((f) => {
    if (plain(f.family) !== family) return;
    known = true;
    if (f.status === "loaded" && (!range || plain(f.unicodeRange) === range)) loaded = true;
  });
  return loaded || !known;
}

async function pageCss(): Promise<string> {
  const parts: { text: string; base: string }[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; } // style sheet of another site
    const base = sheet.href || location.href;
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSFontFaceRule && !fontIsLoaded(rule)) continue;
      parts.push({ text: rule.cssText, base });
    }
  }
  const done = await Promise.all(parts.map(async ({ text, base }) => {
    let out = text;
    for (const m of Array.from(text.matchAll(/url\((["']?)([^"')]+)\1\)/g))) {
      if (/^(data:|#)/.test(m[2])) continue;
      const data = await embed(new URL(m[2], base).href);
      out = out.split(m[0]).join(data ? `url("${data}")` : "none");
    }
    return out;
  }));
  return done.join("\n");
}

const EXTRA_CSS = `
.report-file{max-width:72rem;margin:0 auto;padding:2rem 1.5rem}
.report-file button,.report-file select,.report-file input{pointer-events:none}
@media (max-width:640px){.report-file{padding:1rem .75rem}}
@page{size:A4 landscape;margin:10mm}
@media print{.report-file{max-width:none;padding:0}.report-slide{break-after:page;break-inside:auto;box-shadow:none}.report-file section>*,.report-file tr{break-inside:avoid}body::before{print-color-adjust:exact;-webkit-print-color-adjust:exact}}`;

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export async function buildReportHtml(article: HTMLElement, title: string, language = "th"): Promise<string> {
  const copy = article.cloneNode(true) as HTMLElement;
  // What the user has chosen on the screen is a property, not markup: write it down in the copy
  const live = Array.from(article.querySelectorAll<HTMLSelectElement | HTMLInputElement>("select,input"));
  Array.from(copy.querySelectorAll<HTMLSelectElement | HTMLInputElement>("select,input")).forEach((el, i) => {
    const from = live[i];
    if (el instanceof HTMLSelectElement) Array.from(el.options).forEach((o) => o.toggleAttribute("selected", o.value === from.value));
    else if (from instanceof HTMLInputElement) { el.setAttribute("value", from.value); el.toggleAttribute("checked", from.checked); }
  });
  copy.querySelectorAll("[data-export-hide],script").forEach((el) => el.remove());
  prepareCards(copy, language);
  copy.querySelectorAll("button,select,input").forEach((el) => el.setAttribute("tabindex", "-1"));
  copy.querySelectorAll("*").forEach((el) => {
    for (const a of Array.from(el.attributes)) if (a.name.startsWith("on")) el.removeAttribute(a.name);
  });
  copy.querySelectorAll<HTMLAnchorElement>("a[href]").forEach((a) => {
    const href = a.getAttribute("href") || "";
    if (href.startsWith("#")) return;
    let url: URL | null = null;
    try { url = new URL(href, location.href); } catch { /* not an address */ }
    if (url && /^https?:$/.test(url.protocol)) { a.setAttribute("href", url.href); a.setAttribute("target", "_blank"); a.setAttribute("rel", "noopener noreferrer"); }
    else a.removeAttribute("href");
  });
  const [css] = await Promise.all([
    pageCss(),
    ...Array.from(copy.querySelectorAll("img")).map(async (img) => {
      const src = img.getAttribute("src");
      img.removeAttribute("srcset");
      img.removeAttribute("loading");
      if (!src || src.startsWith("data:")) return;
      const abs = new URL(src, location.href).href;
      const data = await embed(abs);
      img.setAttribute("src", data ?? abs);
    }),
  ]);
  const html = document.documentElement;
  const rootClass = Array.from(html.classList).filter((c) => c !== "dark").join(" ");
  return `<!DOCTYPE html>
<html lang="${language}" class="${escapeHtml(rootClass)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: https:; font-src data:; base-uri 'none'; form-action 'none'">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>${css.replace(/<\/style/gi, "<\\/style")}${EXTRA_CSS}</style>
</head>
<body class="${escapeHtml(document.body.className)}" style="${escapeHtml(document.body.getAttribute("style") || "")}">
<main class="report-file">${copy.outerHTML}</main>
</body>
</html>`;
}
