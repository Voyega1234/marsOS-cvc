// Tests for scripts/wb-visual-qa-lib.mjs and scripts/wb-visual-qa.mjs.
// Run with: node scripts/wb-visual-qa.test.mjs
// The end-to-end test needs a Chromium that Playwright can launch; it is skipped when none is available.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  UsageError,
  buildReport,
  classifyMarsosResponse,
  compareRgba,
  cropRows,
  themeChrome,
  comparePngs,
  decodePng,
  encodePng,
  formatShotLine,
  parseArgs,
  parseCookieHeader,
  validatePlan,
} from "./wb-visual-qa-lib.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

function solid(width, height, [r, g, b, a = 255]) {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = a;
  }
  return { width, height, data };
}

function goodPlan() {
  return {
    deploymentId: "dep1",
    siteUrl: "https://example.com",
    viewports: [1440, 768, 390],
    pages: [{ pageId: "p1", title: "Home", wpUrl: "https://example.com/", marsosPath: "/api/website-builder/pages/p1/canvas" }],
  };
}

/* ------------------------------------------------------------------ comparison */

test("identical buffers give 0", () => {
  const r = compareRgba(solid(10, 10, [10, 20, 30]), solid(10, 10, [10, 20, 30]));
  assert.equal(r.differing, 0);
  assert.equal(r.total, 100);
  assert.equal(r.diffRatio, 0);
});

test("one differing pixel gives 1/total", () => {
  const a = solid(10, 10, [0, 0, 0]);
  const b = solid(10, 10, [0, 0, 0]);
  b.data[(3 * 10 + 4) * 4] = 200;
  const r = compareRgba(a, b);
  assert.equal(r.differing, 1);
  assert.equal(r.diffRatio, 0.01);
});

test("different heights: the missing rows count as different", () => {
  const r = compareRgba(solid(10, 10, [5, 5, 5]), solid(10, 5, [5, 5, 5]));
  assert.equal(r.total, 100);
  assert.equal(r.differing, 50);
  assert.equal(r.diffRatio, 0.5);
});

test("different widths: the missing columns count as different", () => {
  const r = compareRgba(solid(10, 4, [5, 5, 5]), solid(5, 4, [5, 5, 5]));
  assert.equal(r.differing, 20);
  assert.equal(r.total, 40);
});

test("tolerance: small channel differences are ignored, large ones are not", () => {
  const a = solid(4, 4, [100, 100, 100]);
  const small = solid(4, 4, [116, 100, 100]);
  const large = solid(4, 4, [117, 100, 100]);
  assert.equal(compareRgba(a, small, { tolerance: 16 }).differing, 0);
  assert.equal(compareRgba(a, large, { tolerance: 16 }).differing, 16);
  assert.equal(compareRgba(a, small, { tolerance: 0 }).differing, 16);
});

test("diff image marks differing pixels red and has the union size", () => {
  const a = solid(2, 1, [0, 0, 0]);
  const b = solid(2, 2, [0, 0, 0]);
  b.data[0] = 255;
  const r = compareRgba(a, b, { wantDiff: true });
  assert.equal(r.diff.length, 2 * 2 * 4);
  assert.deepEqual([...r.diff.subarray(0, 4)], [255, 0, 0, 255]);
  assert.deepEqual([...r.diff.subarray(8, 12)], [255, 0, 0, 255]);
});

test("cropRows keeps the asked rows and clamps to the image", () => {
  const img = solid(4, 10, [1, 2, 3]);
  img.data[(3 * 4 + 0) * 4] = 99; // first pixel of row 3
  const c = cropRows(img, 3, 5);
  assert.equal(c.width, 4);
  assert.equal(c.height, 5);
  assert.equal(c.data.length, 4 * 5 * 4);
  assert.equal(c.data[0], 99);
  assert.equal(cropRows(img, 8, 50).height, 2);
  assert.equal(cropRows(img, -5, 3).height, 0);
  assert.equal(cropRows(img, -2, 5).height, 3);
  assert.equal(cropRows(img, 40, 3).height, 0);
});

test("themeChrome: nothing outside the document on a Canvas page, header and footer otherwise", () => {
  assert.equal(themeChrome(null), null);
  assert.equal(themeChrome({ top: 0, height: 0, bodyTop: 0, bodyHeight: 500 }), null);
  assert.equal(themeChrome({ top: 0, height: 820, bodyTop: 0, bodyHeight: 820 }), null);
  assert.equal(themeChrome({ top: 0.4, height: 819.2, bodyTop: 0, bodyHeight: 820 }), null);
  assert.deepEqual(themeChrome({ top: 80, height: 700, bodyTop: 0, bodyHeight: 900 }), { above: 80, below: 120 });
  assert.deepEqual(themeChrome({ top: 0, height: 700, bodyTop: 0, bodyHeight: 760 }), { above: 0, below: 60 });
});

test("PNG round trip and comparePngs", () => {
  const img = solid(7, 5, [1, 2, 3]);
  img.data[4] = 99;
  const png = encodePng(img);
  const back = decodePng(png);
  assert.equal(back.width, 7);
  assert.equal(back.height, 5);
  assert.deepEqual([...back.data], [...img.data]);
  const r = comparePngs(png, encodePng(solid(7, 5, [1, 2, 3])), { tolerance: 0 });
  assert.equal(r.differing, 1);
  assert.equal(r.heightA, 5);
});

test("decodePng rejects non-PNG data", () => {
  assert.throws(() => decodePng(Buffer.from("hello world, this is not a png file at all")), /Not a PNG/);
});

/* ------------------------------------------------------------------ plan and arguments */

test("a good plan is accepted", () => {
  const p = validatePlan(goodPlan());
  assert.equal(p.pages.length, 1);
  assert.deepEqual(p.viewports, [1440, 768, 390]);
});

test("bad plans are rejected", () => {
  const bad = (mutate, re) => {
    const p = goodPlan();
    mutate(p);
    assert.throws(() => validatePlan(p), (e) => e instanceof UsageError && re.test(e.message));
  };
  bad((p) => (p.pages[0].wpUrl = "https://evil.example.org/"), /same site/);
  bad((p) => (p.pages[0].wpUrl = "https://example.com:8443/"), /same site/);
  bad((p) => (p.pages[0].wpUrl = "ftp://example.com/"), /http/);
  bad((p) => (p.pages[0].marsosPath = "/api/../secret"), /marsosPath/);
  bad((p) => (p.pages[0].marsosPath = "//evil.example.org/x"), /marsosPath/);
  bad((p) => (p.pages[0].marsosPath = "api/x"), /marsosPath/);
  bad((p) => (p.viewports = [1440, 1000]), /unknown viewport/);
  bad((p) => (p.viewports = []), /viewports/);
  bad((p) => (p.pages = []), /pages/);
  bad((p) => (p.deploymentId = ""), /deploymentId/);
  bad((p) => p.pages.push({ ...p.pages[0] }), /twice/);
  bad(
    (p) => (p.pages = Array.from({ length: 201 }, (_, i) => ({ ...p.pages[0], pageId: `p${i}` }))),
    /at most 200/,
  );
  assert.throws(() => validatePlan(null), UsageError);
});

test("argument parsing", () => {
  const o = parseArgs(["--plan", "plan.json", "--marsos", "https://m.example.com/", "--threshold", "0.05", "--only=p1"]);
  assert.equal(o.marsosOrigin, "https://m.example.com");
  assert.equal(o.threshold, 0.05);
  assert.equal(o.only, "p1");
  assert.equal(o.tolerance, 16);
  assert.equal(o.timeoutMs, 45000);
  assert.throws(() => parseArgs(["--marsos", "https://m.example.com"]), UsageError);
  assert.throws(() => parseArgs(["--plan", "p.json", "--marsos", "http://m.example.com"]), /https/);
  assert.doesNotThrow(() => parseArgs(["--plan", "p.json", "--marsos", "http://127.0.0.1:3000"]));
  assert.throws(() => parseArgs(["--plan", "p.json", "--marsos", "https://m.example.com", "--threshold", "2"]), UsageError);
  assert.throws(() => parseArgs(["--plan", "p.json", "--marsos", "https://m.example.com", "--bogus", "1"]), /Unknown/);
});

test("cookie header parsing", () => {
  assert.deepEqual(parseCookieHeader("Cookie: a=1; b=two=2;\n"), [
    { name: "a", value: "1" },
    { name: "b", value: "two=2" },
  ]);
  assert.deepEqual(parseCookieHeader(""), []);
});

test("MarsOS response classification", () => {
  const origin = "https://m.example.com";
  assert.match(classifyMarsosResponse({ status: 401, finalUrl: origin + "/x", marsosOrigin: origin }), /cookie/);
  assert.match(classifyMarsosResponse({ status: 200, finalUrl: origin + "/login?next=/x", marsosOrigin: origin }), /cookie/);
  assert.match(classifyMarsosResponse({ status: 200, finalUrl: "https://accounts.google.com/", marsosOrigin: origin }), /cookie/);
  assert.match(classifyMarsosResponse({ status: 500, finalUrl: origin + "/x", marsosOrigin: origin }), /HTTP 500/);
  assert.equal(classifyMarsosResponse({ status: 200, finalUrl: origin + "/api/x/canvas", marsosOrigin: origin }), null);
});

/* ------------------------------------------------------------------ report */

test("report: ok only when every shot is within the threshold", () => {
  const shot = (diffRatio) => ({ viewport: 1440, diffRatio, marsosHeight: 100, wpHeight: 100, note: null });
  const make = (ratios) =>
    buildReport({ deploymentId: "d", threshold: 0.02, pageResults: [{ pageId: "p", title: "T", shots: ratios.map(shot) }] });
  assert.equal(make([0, 0.02]).ok, true);
  assert.equal(make([0, 0.0201]).ok, false);
  assert.equal(make([0, null]).ok, false);
  const r = make([0.1234567891]);
  assert.equal(r.format, 1);
  assert.equal(r.pages[0].shots[0].diffRatio, 0.123457);
  assert.match(r.ranAt, /^\d{4}-\d\d-\d\dT/);
  assert.equal(buildReport({ deploymentId: "d", threshold: 0.02, pageResults: [] }).ok, false);
  assert.match(formatShotLine("Home", shot(0.0123), 0.02), /Home\s+1440px\s+1\.23%\s+PASS/);
  assert.match(formatShotLine("Home", shot(null), 0.02), /FAIL/);
});

/* ------------------------------------------------------------------ CLI input errors */

function runCli(args) {
  return new Promise((resolveRun) => {
    const child = spawn(process.execPath, [join(HERE, "wb-visual-qa.mjs"), ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => resolveRun({ code, out }));
  });
}

test("CLI exits with 2 on bad input before opening a browser", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wbvqa-"));
  try {
    const bad = goodPlan();
    bad.pages[0].wpUrl = "https://other.example.org/";
    writeFileSync(join(dir, "bad.json"), JSON.stringify(bad));
    const r = await runCli(["--plan", join(dir, "bad.json"), "--marsos", "https://m.example.com"]);
    assert.equal(r.code, 2);
    assert.match(r.out, /same site/);
    const r2 = await runCli(["--plan", join(dir, "missing.json"), "--marsos", "https://m.example.com"]);
    assert.equal(r2.code, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ end to end */

async function chromiumAvailable() {
  try {
    const { chromium } = await import("playwright");
    for (const opts of [{ headless: true }, { headless: true, channel: "chrome" }]) {
      try {
        const b = await chromium.launch(opts);
        await b.close();
        return true;
      } catch {
        /* try the next one */
      }
    }
  } catch {
    /* playwright missing */
  }
  return false;
}

function page(blockColour) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;font-family:Arial,sans-serif;background:#fff}
.hero{height:300px;background:#123456;color:#fff;padding:40px;font-size:32px}
.block{height:400px;background:${blockColour}}
.foot{height:100px;background:#eee}
</style></head><body><div class="hero">Hello</div><div class="block"></div><div class="foot">Footer</div></body></html>`;
}

function listen(handler) {
  return new Promise((resolveListen) => {
    const server = createServer(handler);
    server.listen(0, "127.0.0.1", () => resolveListen(server));
  });
}

test("end to end with two local fixtures", async (t) => {
  if (!(await chromiumAvailable())) {
    t.skip("Chromium cannot be launched on this machine");
    return;
  }
  const secret = "sid=test-session-value";
  let wpSawCookie = false;
  const marsos = await listen((req, res) => {
    if (req.headers.cookie !== secret) {
      res.writeHead(401, { "content-type": "text/plain" });
      res.end("login required");
      return;
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page("#33aa55"));
  });
  const wp = await listen((req, res) => {
    if (req.headers.cookie) wpSawCookie = true;
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page(req.url.startsWith("/same") ? "#33aa55" : "#cc3355"));
  });
  const dir = mkdtempSync(join(tmpdir(), "wbvqa-e2e-"));
  try {
    const marsosOrigin = `http://127.0.0.1:${marsos.address().port}`;
    const wpOrigin = `http://127.0.0.1:${wp.address().port}`;
    const mkPlan = (kind) => ({
      deploymentId: "dep-e2e",
      siteUrl: wpOrigin,
      viewports: [1440, 390],
      pages: [{ pageId: `page-${kind}`, title: kind, wpUrl: `${wpOrigin}/${kind}`, marsosPath: `/${kind}` }],
    });
    writeFileSync(join(dir, "cookie.txt"), secret);

    // Identical pair.
    writeFileSync(join(dir, "same.json"), JSON.stringify(mkPlan("same")));
    const same = await runCli([
      "--plan", join(dir, "same.json"), "--marsos", marsosOrigin, "--cookie-file", join(dir, "cookie.txt"),
      "--out", join(dir, "same-report.json"), "--shots", join(dir, "shots"), "--timeout", "20000",
    ]);
    assert.equal(same.code, 0, same.out);
    const sameReport = JSON.parse(readFileSync(join(dir, "same-report.json"), "utf8"));
    assert.equal(sameReport.ok, true);
    assert.equal(sameReport.deploymentId, "dep-e2e");
    assert.deepEqual(sameReport.pages[0].shots.map((s) => s.diffRatio), [0, 0]);
    assert.ok(existsSync(join(dir, "shots", "page-same-1440-diff.png")));
    assert.equal(wpSawCookie, false, "the cookie must not reach the WordPress side");

    // Changed colour block.
    writeFileSync(join(dir, "diff.json"), JSON.stringify(mkPlan("diff")));
    const diff = await runCli([
      "--plan", join(dir, "diff.json"), "--marsos", marsosOrigin, "--cookie-file", join(dir, "cookie.txt"),
      "--out", join(dir, "diff-report.json"), "--timeout", "20000",
    ]);
    assert.equal(diff.code, 1, diff.out);
    const diffReport = JSON.parse(readFileSync(join(dir, "diff-report.json"), "utf8"));
    assert.equal(diffReport.ok, false);
    for (const s of diffReport.pages[0].shots) {
      assert.ok(s.diffRatio > 0.1, `ratio ${s.diffRatio}`);
      assert.ok(s.marsosHeight > 0 && s.wpHeight > 0);
    }

    // No cookie: MarsOS answers 401, the shot is null with a note.
    const nocookie = await runCli([
      "--plan", join(dir, "same.json"), "--marsos", marsosOrigin, "--out", join(dir, "nc-report.json"), "--timeout", "20000",
    ]);
    assert.equal(nocookie.code, 1, nocookie.out);
    const nc = JSON.parse(readFileSync(join(dir, "nc-report.json"), "utf8"));
    assert.equal(nc.pages[0].shots[0].diffRatio, null);
    assert.match(nc.pages[0].shots[0].note, /cookie is missing or expired/);
    assert.equal(nocookie.out.includes(secret), false);
  } finally {
    marsos.close();
    wp.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
