#!/usr/bin/env node
// Website Builder visual QA (runs on a staff computer, not on the server).
//
// What it does: for every page in a plan it opens the page as MarsOS renders it and the same page as the
// customer's WordPress serves it after a push, at 1440 / 768 / 390 px wide, takes a full-page screenshot of
// each, compares them pixel by pixel and writes a JSON report. It runs locally because a browser cannot run
// on the serverless host.
//
// 1. Plan file: on the Website Builder push screen (QA section) press the button that downloads the plan
//    file (plan.json).
// 2. Cookie file: log in to MarsOS in your browser, open the developer tools, Network tab, click any request
//    to the MarsOS host and copy the value of the "Cookie" request header into a plain text file, for
//    example cookie.txt. The file stays on your computer; the cookie is sent only to the MarsOS host, never
//    to the WordPress site, and is never printed. Do not commit this file.
// 3. Run (needs the Chromium that Playwright installed for this project, or Google Chrome):
//      node scripts/wb-visual-qa.mjs --plan plan.json --marsos https://your-marsos-host \
//        --cookie-file cookie.txt --out report.json --shots ./qa-shots
//    Other options: --threshold 0.02 (largest allowed share of differing pixels), --tolerance 16 (per-channel
//    difference of 0-255 that still counts as the same), --only <pageId>, --timeout 45000 (milliseconds).
// 4. Upload report.json on the same push screen (visual QA upload).
//
// Exit code: 0 all shots within the threshold, 1 at least one shot failed or could not be compared,
// 2 bad input, 3 the browser could not be started.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  buildReport,
  classifyMarsosResponse,
  compareRgba,
  cropRows,
  decodePng,
  encodePng,
  formatShotLine,
  parseArgs,
  parseCookieHeader,
  safeFileName,
  shotPasses,
  themeChrome,
  UsageError,
  validatePlan,
} from "./wb-visual-qa-lib.mjs";

const USAGE = `Usage: node scripts/wb-visual-qa.mjs --plan plan.json --marsos https://<marsos-host>
         [--cookie-file cookie.txt] [--out report.json] [--shots <dir>]
         [--threshold 0.02] [--tolerance 16] [--only <pageId>] [--timeout 45000]`;

const VIEWPORT_HEIGHT = 900;

// Injected into every page: no animations, no caret, no WordPress admin bar.
const STABILISE_CSS = `
*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; scroll-behavior: auto !important; }
#wpadminbar { display: none !important; }
html.wp-toolbar { padding-top: 0 !important; }
html { margin-top: 0 !important; }
`;

async function launchBrowser() {
  const { chromium } = await import("playwright");
  const attempts = [{ headless: true }, { headless: true, channel: "chrome" }];
  let lastError;
  for (const opts of attempts) {
    try {
      return await chromium.launch(opts);
    } catch (e) {
      lastError = e;
    }
  }
  throw new Error(`Could not start a browser (${String(lastError?.message ?? lastError).split("\n")[0]}).`);
}

/** Opens `url` in a fresh context and returns { png, height, status, finalUrl }. */
async function capture(browser, { url, viewport, timeoutMs, cookies, cookieOrigin }) {
  const context = await browser.newContext({ viewport: { width: viewport, height: VIEWPORT_HEIGHT }, deviceScaleFactor: 1 });
  try {
    if (cookies && cookies.length > 0) {
      await context.addCookies(cookies.map((c) => ({ name: c.name, value: c.value, url: cookieOrigin })));
    }
    await context.addInitScript((css) => {
      const add = () => {
        const s = document.createElement("style");
        s.textContent = css;
        (document.head || document.documentElement).appendChild(s);
      };
      if (document.documentElement) add();
      else document.addEventListener("DOMContentLoaded", add);
    }, STABILISE_CSS);
    const page = await context.newPage();
    const response = await page.goto(url, { waitUntil: "load", timeout: timeoutMs });
    const status = response ? response.status() : 0;
    const finalUrl = page.url();
    // Network idle is best effort: a page that keeps polling must not stop the run.
    await page.waitForLoadState("networkidle", { timeout: Math.min(timeoutMs, 15000) }).catch(() => {});
    await page.addStyleTag({ content: STABILISE_CSS }).catch(() => {});
    await page.evaluate(() => (document.fonts ? document.fonts.ready.then(() => undefined) : undefined)).catch(() => {});
    // Scroll through once so lazy images load, then go back to the top.
    await page
      .evaluate(async () => {
        const step = Math.max(200, window.innerHeight - 100);
        for (let y = 0, n = 0; n < 80; n++) {
          y += step;
          window.scrollTo(0, y);
          await new Promise((r) => setTimeout(r, 120));
          if (y >= document.documentElement.scrollHeight) break;
        }
        window.scrollTo(0, 0);
        await new Promise((r) => setTimeout(r, 250));
      })
      .catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
    await page.evaluate(() => (document.fonts ? document.fonts.ready.then(() => undefined) : undefined)).catch(() => {});
    // Where the Elementor content sits on the page, and where <body> sits: what lies between them is theme chrome.
    const region = await page
      .evaluate(() => {
        const el = document.querySelector('[data-elementor-type="wp-page"]');
        if (!el || !document.body) return null;
        // The content, not the wrapper: a theme may stretch the wrapper to fill the window.
        let top = Infinity;
        let bottom = -Infinity;
        Array.from(el.children).forEach((c) => {
          const r = c.getBoundingClientRect();
          if (r.width === 0 && r.height === 0) return;
          top = Math.min(top, r.top);
          bottom = Math.max(bottom, r.bottom);
        });
        if (!(bottom > top)) return null;
        const b = document.body.getBoundingClientRect();
        return { top: top + window.scrollY, height: bottom - top, bodyTop: b.top + window.scrollY, bodyHeight: b.height };
      })
      .catch(() => null);
    const png = await page.screenshot({ fullPage: true, type: "png", timeout: timeoutMs });
    return { png, status, finalUrl, region };
  } finally {
    await context.close().catch(() => {});
  }
}

function describeError(e) {
  const first = String(e?.message ?? e).split("\n")[0].slice(0, 160);
  return /timeout/i.test(first) ? `Timed out: ${first}` : first;
}

async function runShot(browser, opts, page, viewport, shotsDir) {
  const shot = { viewport, diffRatio: null, marsosHeight: null, wpHeight: null, note: null };
  const base = `${safeFileName(page.pageId)}-${viewport}`;
  let marsos;
  let wp;

  try {
    marsos = await capture(browser, {
      url: opts.marsosOrigin + page.marsosPath,
      viewport,
      timeoutMs: opts.timeoutMs,
      cookies: opts.cookies,
      cookieOrigin: opts.marsosOrigin,
    });
    const problem = classifyMarsosResponse({ status: marsos.status, finalUrl: marsos.finalUrl, marsosOrigin: opts.marsosOrigin });
    if (problem) {
      shot.note = problem;
      return shot;
    }
  } catch (e) {
    shot.note = `MarsOS side failed: ${describeError(e)}`;
    return shot;
  }

  try {
    wp = await capture(browser, { url: page.wpUrl, viewport, timeoutMs: opts.timeoutMs });
    if (wp.status >= 400) {
      shot.note = `WordPress returned HTTP ${wp.status}.`;
      return shot;
    }
  } catch (e) {
    shot.note = `WordPress side failed: ${describeError(e)}`;
    return shot;
  }

  try {
    let a = decodePng(marsos.png);
    let b = decodePng(wp.png);
    // A page on a template that keeps the theme header and footer: those parts belong to the WordPress theme,
    // MarsOS does not draw them. Compare the Elementor document only and say so in the note.
    const chrome = themeChrome(wp.region);
    let chromeNote = null;
    if (chrome && marsos.region && marsos.region.height > 0) {
      a = cropRows(a, marsos.region.top, marsos.region.height);
      b = cropRows(b, wp.region.top, wp.region.height);
      chromeNote = `WordPress theme parts outside the page content (${chrome.above}px above, ${chrome.below}px below) are not drawn by MarsOS and were left out.`;
    }
    shot.marsosHeight = a.height;
    shot.wpHeight = b.height;
    const r = compareRgba(a, b, { tolerance: opts.tolerance, wantDiff: Boolean(shotsDir) });
    shot.diffRatio = r.diffRatio;
    if (a.width !== b.width) shot.note = `Page widths differ (${a.width} vs ${b.width}).`;
    else if (a.height !== b.height) shot.note = `Page heights differ (MarsOS ${a.height}px, WordPress ${b.height}px).`;
    else if (chromeNote) shot.note = chromeNote;
    if (shotsDir) {
      writeFileSync(join(shotsDir, `${base}-marsos.png`), marsos.png);
      writeFileSync(join(shotsDir, `${base}-wp.png`), wp.png);
      writeFileSync(join(shotsDir, `${base}-diff.png`), encodePng({ width: r.width, height: r.height, data: r.diff }));
    }
  } catch (e) {
    shot.note = `Comparison failed: ${describeError(e)}`;
  }
  return shot;
}

async function main() {
  let opts;
  let plan;
  try {
    opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
      console.log(USAGE);
      return 0;
    }
    let planJson;
    try {
      planJson = JSON.parse(readFileSync(opts.plan, "utf8"));
    } catch (e) {
      throw new UsageError(`Cannot read the plan file "${opts.plan}": ${e instanceof SyntaxError ? "not valid JSON" : e.code || "read error"}.`);
    }
    plan = validatePlan(planJson);
    if (opts.only) {
      plan = { ...plan, pages: plan.pages.filter((p) => p.pageId === opts.only) };
      if (plan.pages.length === 0) throw new UsageError(`--only: no page with id "${opts.only}" in the plan.`);
    }
    opts.cookies = null;
    if (opts.cookieFile) {
      let text;
      try {
        text = readFileSync(opts.cookieFile, "utf8");
      } catch (e) {
        throw new UsageError(`Cannot read the cookie file "${opts.cookieFile}": ${e.code || "read error"}.`);
      }
      opts.cookies = parseCookieHeader(text);
      if (opts.cookies.length === 0) throw new UsageError("The cookie file has no name=value pairs.");
    }
    if (opts.shotsDir) {
      try {
        mkdirSync(opts.shotsDir, { recursive: true });
      } catch (e) {
        throw new UsageError(`Cannot create the shots folder "${opts.shotsDir}": ${e.code || "error"}.`);
      }
    }
  } catch (e) {
    if (e instanceof UsageError) {
      console.error(`Error: ${e.message}`);
      console.error(USAGE);
      return 2;
    }
    throw e;
  }

  if (!opts.cookies) console.log("No --cookie-file given: MarsOS pages are requested without a session.");

  let browser;
  try {
    browser = await launchBrowser();
  } catch (e) {
    console.error(`Error: ${e.message}`);
    return 3;
  }

  const pageResults = [];
  try {
    for (const page of plan.pages) {
      const shots = [];
      for (const viewport of plan.viewports) {
        const shot = await runShot(browser, opts, page, viewport, opts.shotsDir);
        shots.push(shot);
        console.log(formatShotLine(page.title || page.pageId, shot, opts.threshold));
      }
      pageResults.push({ pageId: page.pageId, title: page.title, shots });
    }
  } finally {
    await browser.close().catch(() => {});
  }

  const report = buildReport({ deploymentId: plan.deploymentId, threshold: opts.threshold, pageResults });
  const outPath = resolve(opts.out);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");

  const all = report.pages.flatMap((p) => p.shots);
  const passed = all.filter((s) => shotPasses(s, opts.threshold)).length;
  const unknown = all.filter((s) => s.diffRatio === null).length;
  console.log("");
  console.log(
    `${passed}/${all.length} shots within ${(opts.threshold * 100).toFixed(2)}%` +
      (unknown ? `, ${unknown} could not be compared` : "") +
      `. Result: ${report.ok ? "OK" : "NOT OK"}.`,
  );
  console.log(`Report written to ${outPath}`);
  console.log("Upload it on the push screen in MarsOS.");
  return report.ok ? 0 : 1;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (e) => {
    console.error(`Unexpected error: ${describeError(e)}`);
    process.exitCode = 3;
  },
);
