// Pure helpers for scripts/wb-visual-qa.mjs: argument parsing, plan validation,
// PNG decoding/encoding, pixel comparison over raw RGBA buffers and report assembly.
// No browser and no network here, so everything in this file can be unit tested.

import { deflateSync, inflateSync } from "node:zlib";

export const ALLOWED_VIEWPORTS = [1440, 768, 390];
export const MAX_PAGES = 200;
export const DEFAULT_THRESHOLD = 0.02;
export const DEFAULT_TOLERANCE = 16;
export const DEFAULT_TIMEOUT_MS = 45000;

/** Bad input from the user: the CLI prints the message and exits with code 2. */
export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = "UsageError";
  }
}

/* ------------------------------------------------------------------ arguments */

const VALUE_FLAGS = new Set([
  "--plan",
  "--marsos",
  "--cookie-file",
  "--out",
  "--shots",
  "--threshold",
  "--tolerance",
  "--only",
  "--timeout",
]);

function isLocalHost(hostname) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1";
}

/** Returns the origin ("https://host[:port]") of an http(s) URL, or throws UsageError. */
export function httpOrigin(value, label) {
  let u;
  try {
    u = new URL(String(value));
  } catch {
    throw new UsageError(`${label} is not a valid URL.`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new UsageError(`${label} must start with http:// or https://.`);
  if (u.username || u.password) throw new UsageError(`${label} must not contain a user name or password.`);
  return u.origin;
}

/** Parses process.argv.slice(2). Returns { help: true } or the validated options. */
export function parseArgs(argv) {
  const raw = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") return { help: true };
    let name = arg;
    let value;
    const eq = arg.indexOf("=");
    if (arg.startsWith("--") && eq > 0) {
      name = arg.slice(0, eq);
      value = arg.slice(eq + 1);
    }
    if (!VALUE_FLAGS.has(name)) throw new UsageError(`Unknown argument: ${name}`);
    if (value === undefined) {
      value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) throw new UsageError(`${name} needs a value.`);
      i++;
    }
    raw[name] = value;
  }

  if (!raw["--plan"]) throw new UsageError("--plan <plan.json> is required.");
  if (!raw["--marsos"]) throw new UsageError("--marsos <https://marsos-host> is required.");

  const marsosOrigin = httpOrigin(raw["--marsos"], "--marsos");
  const marsosUrl = new URL(marsosOrigin);
  if (marsosUrl.protocol === "http:" && !isLocalHost(marsosUrl.hostname)) {
    throw new UsageError("--marsos must use https:// (the session cookie would travel unencrypted).");
  }

  const number = (flag, fallback, min, max, integer) => {
    if (raw[flag] === undefined) return fallback;
    const n = Number(raw[flag]);
    if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
      throw new UsageError(`${flag} must be ${integer ? "an integer" : "a number"} between ${min} and ${max}.`);
    }
    return n;
  };

  return {
    help: false,
    plan: raw["--plan"],
    marsosOrigin,
    cookieFile: raw["--cookie-file"] || null,
    out: raw["--out"] || "wb-visual-qa-report.json",
    shotsDir: raw["--shots"] || null,
    threshold: number("--threshold", DEFAULT_THRESHOLD, 0, 1, false),
    tolerance: number("--tolerance", DEFAULT_TOLERANCE, 0, 255, true),
    only: raw["--only"] || null,
    timeoutMs: number("--timeout", DEFAULT_TIMEOUT_MS, 1000, 300000, true),
  };
}

/* ------------------------------------------------------------------ plan */

/** Validates the plan file content. Returns a normalised copy or throws UsageError. */
export function validatePlan(plan) {
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) throw new UsageError("Plan: expected a JSON object.");
  const str = (v) => typeof v === "string" && v.trim().length > 0;

  if (!str(plan.deploymentId) || plan.deploymentId.length > 200) throw new UsageError("Plan: deploymentId must be a non-empty string.");
  if (!str(plan.siteUrl)) throw new UsageError("Plan: siteUrl must be a non-empty string.");
  const siteOrigin = httpOrigin(plan.siteUrl, "Plan: siteUrl");

  if (!Array.isArray(plan.viewports) || plan.viewports.length === 0) throw new UsageError("Plan: viewports must be a non-empty array.");
  const viewports = [];
  for (const v of plan.viewports) {
    if (!ALLOWED_VIEWPORTS.includes(v)) throw new UsageError(`Plan: unknown viewport ${JSON.stringify(v)} (allowed: ${ALLOWED_VIEWPORTS.join(", ")}).`);
    if (!viewports.includes(v)) viewports.push(v);
  }

  if (!Array.isArray(plan.pages) || plan.pages.length === 0) throw new UsageError("Plan: pages must be a non-empty array.");
  if (plan.pages.length > MAX_PAGES) throw new UsageError(`Plan: at most ${MAX_PAGES} pages are allowed (got ${plan.pages.length}).`);

  const seen = new Set();
  const pages = plan.pages.map((p, i) => {
    const at = `Plan: pages[${i}]`;
    if (!p || typeof p !== "object") throw new UsageError(`${at} must be an object.`);
    if (!str(p.pageId) || p.pageId.length > 200) throw new UsageError(`${at}.pageId must be a non-empty string.`);
    if (seen.has(p.pageId)) throw new UsageError(`${at}.pageId "${p.pageId}" appears twice.`);
    seen.add(p.pageId);
    if (typeof p.title !== "string") throw new UsageError(`${at}.title must be a string.`);
    if (!str(p.wpUrl)) throw new UsageError(`${at}.wpUrl must be a non-empty string.`);
    const wpOrigin = httpOrigin(p.wpUrl, `${at}.wpUrl`);
    if (wpOrigin !== siteOrigin) throw new UsageError(`${at}.wpUrl must be on the same site as siteUrl (${siteOrigin}).`);
    if (!str(p.marsosPath)) throw new UsageError(`${at}.marsosPath must be a non-empty string.`);
    const mp = p.marsosPath;
    if (!mp.startsWith("/") || mp.includes("//") || mp.includes("..") || mp.includes("\\") || /[\u0000-\u001f\u007f\s]/.test(mp)) {
      throw new UsageError(`${at}.marsosPath must be a plain path starting with "/" (no "//", "..", backslash or spaces).`);
    }
    return { pageId: p.pageId, title: p.title, wpUrl: p.wpUrl, marsosPath: mp };
  });

  return { deploymentId: plan.deploymentId, siteUrl: plan.siteUrl, viewports, pages };
}

/** Parses the text of a cookie file ("a=b; c=d") into [{ name, value }]. Never logs values. */
export function parseCookieHeader(text) {
  const header = String(text ?? "")
    .replace(/^\s*cookie\s*:\s*/i, "")
    .replace(/[\r\n]+/g, " ")
    .trim();
  const out = [];
  for (const part of header.split(";")) {
    const p = part.trim();
    if (!p) continue;
    const eq = p.indexOf("=");
    if (eq <= 0) continue;
    out.push({ name: p.slice(0, eq).trim(), value: p.slice(eq + 1).trim() });
  }
  return out;
}

/**
 * Decides whether a MarsOS response is usable. Returns null when fine, otherwise a short note.
 * A 401/403, or a redirect to a login page or another origin, means the session cookie is missing or expired.
 */
export function classifyMarsosResponse({ status, finalUrl, marsosOrigin }) {
  const sessionNote = "MarsOS session cookie is missing or expired (got a login page instead of the render).";
  if (status === 401 || status === 403) return sessionNote;
  try {
    const u = new URL(finalUrl);
    if (u.origin !== marsosOrigin) return sessionNote;
    if (/^\/(client-)?login(\/|$)/.test(u.pathname)) return sessionNote;
  } catch {
    /* fall through to the status check */
  }
  if (typeof status === "number" && status >= 400) return `MarsOS returned HTTP ${status}.`;
  return null;
}

/* ------------------------------------------------------------------ PNG */

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Decodes an 8-bit, non-interlaced PNG (grey, grey+alpha, RGB, RGBA) into { width, height, data: RGBA }. */
export function decodePng(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error("Not a PNG file.");
  let pos = 8;
  let width = 0;
  let height = 0;
  let colorType = -1;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("latin1", pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const bitDepth = body[8];
      colorType = body[9];
      if (bitDepth !== 8) throw new Error(`Unsupported PNG bit depth ${bitDepth}.`);
      if (body[12] !== 0) throw new Error("Interlaced PNG is not supported.");
      if (![0, 2, 4, 6].includes(colorType)) throw new Error(`Unsupported PNG colour type ${colorType}.`);
    } else if (type === "IDAT") {
      idat.push(body);
    } else if (type === "IEND") {
      break;
    }
    pos += 12 + len;
  }
  if (!width || !height || colorType < 0) throw new Error("PNG header missing.");
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(idat));
  if (raw.length < (stride + 1) * height) throw new Error("PNG data is truncated.");

  const cur = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? cur[dst + x - channels] : 0;
      const up = y > 0 ? cur[dst - stride + x] : 0;
      const upLeft = y > 0 && x >= channels ? cur[dst - stride + x - channels] : 0;
      let add;
      switch (filter) {
        case 0:
          add = 0;
          break;
        case 1:
          add = left;
          break;
        case 2:
          add = up;
          break;
        case 3:
          add = (left + up) >> 1;
          break;
        case 4: {
          const p = left + up - upLeft;
          const pa = Math.abs(p - left);
          const pb = Math.abs(p - up);
          const pc = Math.abs(p - upLeft);
          add = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
          break;
        }
        default:
          throw new Error(`Bad PNG filter ${filter}.`);
      }
      cur[dst + x] = (raw[src + x] + add) & 0xff;
    }
  }

  if (colorType === 6) return { width, height, data: cur };
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0, n = width * height; i < n; i++) {
    const o = i * 4;
    if (colorType === 2) {
      data[o] = cur[i * 3];
      data[o + 1] = cur[i * 3 + 1];
      data[o + 2] = cur[i * 3 + 2];
      data[o + 3] = 255;
    } else if (colorType === 0) {
      data[o] = data[o + 1] = data[o + 2] = cur[i];
      data[o + 3] = 255;
    } else {
      data[o] = data[o + 1] = data[o + 2] = cur[i * 2];
      data[o + 3] = cur[i * 2 + 1];
    }
  }
  return { width, height, data };
}

function chunk(type, body) {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, "latin1");
  body.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}

/** Encodes { width, height, data: RGBA } as a PNG buffer. */
export function encodePng({ width, height, data }) {
  if (data.length !== width * height * 4) throw new Error("PNG encode: data length does not match the size.");
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(data.buffer, data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([PNG_SIGNATURE, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/* ------------------------------------------------------------------ comparison */

/**
 * Compares two RGBA images over the union of their areas. A pixel that exists in only one image
 * (the shorter or narrower one is missing it) counts as different. A pixel that exists in both
 * differs when any channel differs by more than `tolerance`.
 * Each image is { width, height, data } with data as RGBA bytes.
 * Returns { differing, total, diffRatio, width, height, diff } where `diff` (only when wantDiff)
 * is an RGBA buffer of the union size: red = different, faded original = same.
 */
export function compareRgba(a, b, { tolerance = DEFAULT_TOLERANCE, wantDiff = false } = {}) {
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);
  const total = width * height;
  const diff = wantDiff ? Buffer.alloc(total * 4) : null;
  let differing = 0;

  for (let y = 0; y < height; y++) {
    const inA = y < a.height;
    const inB = y < b.height;
    for (let x = 0; x < width; x++) {
      const hasA = inA && x < a.width;
      const hasB = inB && x < b.width;
      let different;
      const ai = hasA ? (y * a.width + x) * 4 : -1;
      const bi = hasB ? (y * b.width + x) * 4 : -1;
      if (hasA && hasB) {
        different =
          Math.abs(a.data[ai] - b.data[bi]) > tolerance ||
          Math.abs(a.data[ai + 1] - b.data[bi + 1]) > tolerance ||
          Math.abs(a.data[ai + 2] - b.data[bi + 2]) > tolerance ||
          Math.abs(a.data[ai + 3] - b.data[bi + 3]) > tolerance;
      } else {
        different = true;
      }
      if (different) differing++;
      if (diff) {
        const o = (y * width + x) * 4;
        if (different) {
          diff[o] = 255;
          diff[o + 1] = 0;
          diff[o + 2] = 0;
          diff[o + 3] = 255;
        } else {
          // Same pixel: show the first image washed out so the red stands out.
          diff[o] = 128 + (a.data[ai] >> 1);
          diff[o + 1] = 128 + (a.data[ai + 1] >> 1);
          diff[o + 2] = 128 + (a.data[ai + 2] >> 1);
          diff[o + 3] = 255;
        }
      }
    }
  }
  return { differing, total, diffRatio: total === 0 ? 0 : differing / total, width, height, diff };
}

/** Rows [top, top + height) of an RGBA image, clamped to the image. */
export function cropRows(img, top, height) {
  const from = Math.min(img.height, Math.max(0, Math.round(top)));
  const to = Math.min(img.height, Math.max(from, Math.round(top + height)));
  return { width: img.width, height: to - from, data: img.data.subarray(from * img.width * 4, to * img.width * 4) };
}

/**
 * How much of a WordPress page lies outside the Elementor content: a theme header above it and a
 * theme footer (plus any filler the theme adds) below it. `region` is { top, height, bodyTop, bodyHeight }
 * in page pixels, or null when the page has no Elementor document. Returns { above, below } (whole pixels), or null when there is
 * nothing outside (a Canvas-template page).
 */
export function themeChrome(region) {
  if (!region || !(region.height > 0)) return null;
  const above = Math.max(0, Math.round(region.top - region.bodyTop));
  const below = Math.max(0, Math.round(region.bodyTop + region.bodyHeight - (region.top + region.height)));
  return above > 1 || below > 1 ? { above, below } : null;
}

/** Compares two PNG buffers. Returns the compareRgba result plus each image's own height. */
export function comparePngs(pngA, pngB, opts = {}) {
  const a = decodePng(pngA);
  const b = decodePng(pngB);
  const result = compareRgba(a, b, opts);
  return { ...result, heightA: a.height, heightB: b.height };
}

/* ------------------------------------------------------------------ report */

export function roundRatio(r) {
  return r === null ? null : Math.round(r * 1e6) / 1e6;
}

/** A shot passes when its comparison was made and is at or under the threshold. */
export function shotPasses(shot, threshold) {
  return shot.diffRatio !== null && shot.diffRatio <= threshold;
}

/**
 * pageResults: [{ pageId, title, shots: [{ viewport, diffRatio, marsosHeight, wpHeight, note }] }].
 * Returns an object matching QaVisualReport in src/lib/website-builder/deploy-types.ts.
 */
export function buildReport({ deploymentId, threshold, pageResults, ranAt = new Date().toISOString() }) {
  const pages = pageResults.map((p) => ({
    pageId: p.pageId,
    title: p.title,
    shots: p.shots.map((s) => ({
      viewport: s.viewport,
      diffRatio: roundRatio(s.diffRatio),
      marsosHeight: s.marsosHeight ?? null,
      wpHeight: s.wpHeight ?? null,
      note: s.note ?? null,
    })),
  }));
  const ok = pages.length > 0 && pages.every((p) => p.shots.length > 0 && p.shots.every((s) => shotPasses(s, threshold)));
  return { format: 1, ranAt, deploymentId, threshold, ok, pages };
}

/** One console line per shot. */
export function formatShotLine(title, shot, threshold) {
  const pct = shot.diffRatio === null ? "  n/a " : `${(shot.diffRatio * 100).toFixed(2).padStart(5)}%`;
  const verdict = shotPasses(shot, threshold) ? "PASS" : "FAIL";
  const note = shot.note ? `  (${shot.note})` : "";
  return `${title}  ${String(shot.viewport).padStart(4)}px  ${pct}  ${verdict}${note}`;
}

/** Makes a page id safe to use in a file name. */
export function safeFileName(s) {
  return String(s).replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 80) || "page";
}
