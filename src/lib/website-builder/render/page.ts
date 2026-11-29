/**
 * Complete preview document: doctype, head (charset, viewport, robots, Google Fonts), the Hello Elementor
 * theme defaults, the renderer CSS (kit variables, body background, node rules) and HTML. In "view" mode the document
 * contains no <script>. In "edit" mode the edit bridge is embedded once at the end of <body>.
 */
import { EDIT_BRIDGE_SCRIPT, EDIT_STYLE } from "./bridge";
import { renderDocumentDetail } from "./document";
import type { RenderContext } from "./document";
import { esc } from "./safe";
import type { WbDocument } from "../tree/types";

export interface PageOptions {
  title: string;
  lang: string;
  noindex?: boolean;
}

const FONT_AWESOME_URL = "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/5.15.3/css/all.min.css";

/**
 * Defaults of the Hello Elementor 3.x theme (reset + the caption rules of the theme sheet), the theme the
 * pushed page is measured against. Kept in its own <style> so the editor can swap the document sheet alone.
 */
export const HELLO_RESET_CSS: string =
  "html{line-height:1.15;-webkit-text-size-adjust:100%}" +
  "*,:after,:before{box-sizing:border-box}" +
  "body{margin:0;background-color:#fff;color:#333;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica Neue,Arial," +
  "Noto Sans,sans-serif,Apple Color Emoji,Segoe UI Emoji,Segoe UI Symbol,Noto Color Emoji;font-size:1rem;font-weight:400;" +
  "line-height:1.5;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;overflow-x:clip}" +
  "h1,h2,h3,h4,h5,h6{margin-block-start:.5rem;margin-block-end:1rem;color:inherit;font-family:inherit;font-weight:500;line-height:1.2}" +
  "h1{font-size:2.5rem}h2{font-size:2rem}h3{font-size:1.75rem}h4{font-size:1.5rem}h5{font-size:1.25rem}h6{font-size:1rem}" +
  "p{margin-block-start:0;margin-block-end:.9rem}" +
  "a{background-color:transparent;color:#c36;text-decoration:none}" +
  "a:active,a:hover{color:#336}" +
  "a:not([href]):not([tabindex]),a:not([href]):not([tabindex]):focus,a:not([href]):not([tabindex]):hover{color:inherit;text-decoration:none}" +
  "b,strong{font-weight:bolder}" +
  "small{font-size:80%}" +
  "sub,sup{position:relative;font-size:75%;line-height:0;vertical-align:baseline}" +
  "sub{bottom:-.25em}sup{top:-.5em}" +
  "img{max-width:100%;height:auto;border-style:none}" +
  "figcaption{color:#333;font-size:16px;font-style:italic;font-weight:400;line-height:1.4}" +
  "button,input,optgroup,select,textarea{margin:0;font-family:inherit;font-size:1rem;line-height:1.5}" +
  "dd,dl,dt,li,ol,ul{margin-block-start:0;margin-block-end:0;border:0;outline:0;background:transparent;font-size:100%;vertical-align:baseline}" +
  ".wp-caption{max-width:100%;margin-block-end:1.25rem}" +
  ".wp-caption img{display:block;margin-inline:auto}" +
  ".wp-caption-text{margin:0}";

function safeLang(lang: string): string {
  return /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/.test(lang) ? lang : "en";
}

function fontHref(name: string, weights: number[] | undefined): string {
  const list = (weights && weights.length > 0 ? weights.slice() : [400]).sort((a, b) => a - b);
  const family = encodeURIComponent(name).replace(/%20/g, "+");
  return "https://fonts.googleapis.com/css2?family=" + family + ":wght@" + list.join(";") + "&display=swap";
}

/** The exact stylesheet hrefs the page head uses: Google Fonts css2 per family, then Font Awesome when icons are used. */
export function buildHeadLinks(detail: {
  fontFamilies: string[];
  fontWeights: Record<string, number[]>;
  usesIcons: boolean;
}): string[] {
  const links = detail.fontFamilies.map((name) => fontHref(name, detail.fontWeights[name]));
  if (detail.usesIcons) links.push(FONT_AWESOME_URL);
  return links;
}

export function renderPageHtml(doc: WbDocument, ctx: RenderContext, opts: PageOptions): string {
  const r = renderDocumentDetail(doc, ctx);
  const edit = ctx.mode === "edit";
  const head: string[] = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
  ];
  if (opts.noindex === true) head.push('<meta name="robots" content="noindex, nofollow">');
  head.push("<title>" + esc(opts.title) + "</title>");
  if (r.fontFamilies.length > 0) {
    head.push('<link rel="preconnect" href="https://fonts.googleapis.com">');
    head.push('<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>');
  }
  buildHeadLinks(r).forEach((href) => head.push('<link rel="stylesheet" data-wb-link href="' + esc(href) + '">'));
  // Three sheets: theme defaults, the document sheet (the only one the editor replaces), editor chrome.
  head.push('<style id="wb-reset">' + HELLO_RESET_CSS + "</style>");
  head.push('<style id="wb-css">' + r.css + "</style>");
  if (edit) head.push('<style id="wb-edit">' + EDIT_STYLE + "</style>");
  return (
    "<!DOCTYPE html>\n<html lang=\"" + esc(safeLang(opts.lang)) + "\"><head>" + head.join("") + "</head><body>" +
    '<div data-elementor-type="wp-page" data-elementor-id="0" class="elementor wb-doc">' + r.html + "</div>" +
    (edit ? "<script>" + EDIT_BRIDGE_SCRIPT + "</script>" : "") +
    "</body></html>"
  );
}
