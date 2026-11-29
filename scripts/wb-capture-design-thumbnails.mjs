// Website Builder — Design Library thumbnails.
// Opens each style's own public website in a headless browser, takes one screenshot of the top of the
// page and writes it as thumbnails/<style_id>.webp (960x600). The images are our own captures; nothing
// is downloaded from the catalogue the DESIGN.md documents came from.
//
// usage: node scripts/wb-capture-design-thumbnails.mjs --targets <targets.json> --out <folder> [--concurrency 6] [--only <style_id>]
//   targets.json: [{ "styleId": "<uuid>", "url": "https://…" }, …]
//   <folder>/thumbnails/<style_id>.webp is written per success, <folder>/results.json holds every outcome.
//   Re-running skips styles that already have a file, so a stopped run can be continued.
//
// The target list is untrusted input: only https URLs on public host names are opened, and every request
// a page makes to a local or private address is aborted. Nothing is clicked or typed.
import { chromium } from "playwright";
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const targetsPath = arg("--targets");
const outDir = arg("--out");
const concurrency = Math.max(1, Math.min(12, Number(arg("--concurrency")) || 6));
const only = arg("--only");
if (!targetsPath || !outDir) {
  console.error("usage: node scripts/wb-capture-design-thumbnails.mjs --targets <targets.json> --out <folder> [--concurrency 6]");
  process.exit(2);
}

const STYLE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VIEW = { width: 1440, height: 900 };
const OUT = { width: 960, height: 600 };
const MAX_BYTES = 190_000;
const BLOCK_TITLE = /just a moment|attention required|access denied|are you a robot|verify (that )?you are (a )?human|captcha|403 forbidden|page not found|404 not found|error 404|site can.?t be reached|security check/i;
const HIDE_OVERLAYS = `
  #onetrust-consent-sdk, #CybotCookiebotDialog, #usercentrics-root, .cc-window, .cky-consent-container,
  [id*="cookie" i], [class*="cookie" i], [id*="consent" i], [class*="consent" i], [aria-label*="cookie" i],
  [id*="localeswitcher" i], [class*="localeswitcher" i], [id*="locale-switcher" i], [class*="locale-switcher" i]
  { display: none !important; visibility: hidden !important; }
`;

/** True for host names that must never be opened: local names, IP literals, private ranges. */
function isPrivateHost(host) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h.includes(".") && !h.includes(":")) return true; // localhost, bare names
  if (h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".localhost")) return true;
  if (h.includes(":")) return true; // IPv6 literal
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) return true; // IPv4 literal (public or not: targets are sites, not addresses)
  return false;
}
function safeUrl(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" || u.username || u.password || isPrivateHost(u.hostname)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

const targets = JSON.parse(fs.readFileSync(targetsPath, "utf8"))
  .filter((t) => t && typeof t.styleId === "string" && STYLE_ID.test(t.styleId))
  .filter((t) => !only || t.styleId === only);
const thumbDir = path.join(outDir, "thumbnails");
fs.mkdirSync(thumbDir, { recursive: true });
const resultsPath = path.join(outDir, "results.json");
const results = fs.existsSync(resultsPath) ? JSON.parse(fs.readFileSync(resultsPath, "utf8")) : {};

const browser = await chromium.launch(process.env.WB_CHROMIUM_PATH ? { executablePath: process.env.WB_CHROMIUM_PATH } : {});

async function capture(t) {
  const url = safeUrl(t.url);
  if (!url) return { ok: false, reason: "url not allowed" };
  const ctx = await browser.newContext({
    viewport: VIEW,
    deviceScaleFactor: 1,
    serviceWorkers: "block",
    acceptDownloads: false,
    reducedMotion: "reduce",
    locale: "en-US",
  });
  try {
    await ctx.route("**/*", (route) => {
      try {
        const u = new URL(route.request().url());
        if (u.protocol === "data:" || u.protocol === "blob:") return route.continue();
        if ((u.protocol !== "https:" && u.protocol !== "http:") || isPrivateHost(u.hostname)) return route.abort();
        return route.continue();
      } catch {
        return route.abort();
      }
    });
    const page = await ctx.newPage();
    page.on("dialog", (d) => d.dismiss().catch(() => undefined));
    const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    if (!resp) return { ok: false, reason: "no response" };
    if (resp.status() >= 400) return { ok: false, reason: "http " + resp.status() };
    await page.waitForLoadState("networkidle", { timeout: 7_000 }).catch(() => undefined);
    await page.evaluate(() => document.fonts.ready.then(() => undefined)).catch(() => undefined);
    await page.addStyleTag({ content: HIDE_OVERLAYS }).catch(() => undefined);
    await page.waitForTimeout(1_200);
    const title = await page.title().catch(() => "");
    if (BLOCK_TITLE.test(title)) return { ok: false, reason: "blocked or missing page" };
    const textLength = await page.evaluate(() => (document.body?.innerText || "").trim().length).catch(() => 0);
    const png = await page.screenshot({ type: "png", clip: { x: 0, y: 0, ...VIEW }, timeout: 15_000 });
    const stats = await sharp(png).stats();
    const flat = stats.channels.slice(0, 3).every((c) => c.stdev < 3);
    if (flat) return { ok: false, reason: "blank page" };
    let webp = await sharp(png).resize(OUT.width, OUT.height, { fit: "cover", position: "top" }).webp({ quality: 68 }).toBuffer();
    if (webp.length > MAX_BYTES) webp = await sharp(png).resize(OUT.width, OUT.height, { fit: "cover", position: "top" }).webp({ quality: 45 }).toBuffer();
    if (webp.length > MAX_BYTES) return { ok: false, reason: "image too large" };
    fs.writeFileSync(path.join(thumbDir, t.styleId + ".webp"), webp);
    return { ok: true, bytes: webp.length, finalHost: new URL(page.url()).hostname, textLength };
  } catch (e) {
    return { ok: false, reason: String(e && e.message ? e.message : e).split("\n")[0].slice(0, 120) };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

const queue = targets.filter((t) => !fs.existsSync(path.join(thumbDir, t.styleId + ".webp")));
console.log(`targets ${targets.length} | already captured ${targets.length - queue.length} | to do ${queue.length} | concurrency ${concurrency}`);
let done = 0;
let okCount = 0;
async function worker() {
  for (;;) {
    const t = queue.shift();
    if (!t) return;
    const timeout = new Promise((resolve) => setTimeout(() => resolve({ ok: false, reason: "timeout" }), 60_000));
    const r = await Promise.race([capture(t), timeout]);
    results[t.styleId] = { url: t.url, ...r };
    done++;
    if (r.ok) okCount++;
    if (done % 25 === 0 || queue.length === 0) {
      fs.writeFileSync(resultsPath, JSON.stringify(results, null, 1));
      console.log(`${done} done | ok ${okCount} | failed ${done - okCount} | left ${queue.length}`);
    }
  }
}
await Promise.all(Array.from({ length: concurrency }, worker));
fs.writeFileSync(resultsPath, JSON.stringify(results, null, 1));
await browser.close();
const files = fs.readdirSync(thumbDir).filter((f) => f.endsWith(".webp")).length;
console.log(`finished | files ${files} / ${targets.length}`);
