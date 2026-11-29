/** Run: npx tsx src/lib/website-builder/elementor/site.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EXAMPLE_TREE } from "../tree/fixtures/example-tree";
import { validateDocument } from "../tree/validate-tree";
import type { WbDocument, WbDocumentInput } from "../tree/types";
import {
  MAX_DESIGN_MD_BYTES, checkPackageLimits, isAllowedPackagePath, makeFile, partRequestBody, planParts, reassembleParts, splitIntoParts,
} from "./package";
import { compileSite } from "./site";
import type { PackageFile, SiteInput } from "./site-types";
import { EXAMPLE_ASSETS, EXAMPLE_CAPS, EXAMPLE_DESIGN_SYSTEM, EXAMPLE_LINKS } from "./fixtures";
import type { BridgeCapabilities } from "./types";

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const sha = (b: Uint8Array | string) => `sha256:${createHash("sha256").update(b).digest("hex")}`;

function reverseKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(reverseKeys);
  if (typeof v === "object" && v !== null) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v).reverse()) out[k] = reverseKeys((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}

const box = (n: number) => ({ top: n, right: n, bottom: n, left: n });
const ABOUT_INPUT: WbDocumentInput = {
  schemaVersion: 1,
  pageId: "cm4about001",
  kind: "page",
  revision: 1,
  roots: ["d1e2f30"],
  settings: { title: "เกี่ยวกับเรา", slug: "about", template: "elementor_header_footer", hideTitle: true },
  nodes: {
    d1e2f30: {
      id: "d1e2f30", type: "container", parentId: null, children: ["e2f3041", "1a2b3c4"],
      content: { htmlTag: "section" },
      style: { contentWidth: "boxed", direction: "column", alignItems: "center", padding: box(64) },
      advanced: {}, responsive: {},
      tokens: { "style.background": "color.background" },
      assets: {},
    },
    e2f3041: {
      id: "e2f3041", type: "heading", parentId: "d1e2f30", children: [],
      content: { text: "เราคือทีมงานของคุณ", tag: "h1" }, style: { align: "center" },
      advanced: {}, responsive: {},
      tokens: { "style.color": "color.primary", "style.typography": "type.h1" },
      assets: {},
    },
    "1a2b3c4": {
      id: "1a2b3c4", type: "image", parentId: "d1e2f30", children: [],
      content: {}, style: {}, advanced: {}, responsive: {},
      tokens: {}, assets: { "content.image": { assetId: "asset0001", alt: "ทีมงานกำลังประชุม" } },
    },
  },
} as never;

function about(): WbDocument {
  const { doc } = validateDocument(ABOUT_INPUT);
  if (!doc) throw new Error("about page failed to normalise");
  return doc;
}

const capsWith = (limits: Partial<BridgeCapabilities["limits"]>): BridgeCapabilities => ({
  ...EXAMPLE_CAPS, limits: { ...EXAMPLE_CAPS.limits, ...limits },
});

const input = (over: Partial<SiteInput> = {}): SiteInput => ({
  projectId: "proj0001",
  packageId: "pkg0001",
  deploymentId: "dep0001",
  compilerVersion: "0.1.0",
  target: { siteUrl: "https://example.test", mode: "final" },
  pages: [{ doc: EXAMPLE_TREE }, { doc: about() }],
  designSystem: EXAMPLE_DESIGN_SYSTEM,
  assets: EXAMPLE_ASSETS,
  assetFiles: [{ assetId: "asset0001", sha256: sha("hero"), decorative: false }],
  links: EXAMPLE_LINKS,
  caps: EXAMPLE_CAPS,
  designMd: "# ระบบการออกแบบ\n\nสีหลัก #1B2B3A\n",
  frontPage: "cm4home0001",
  identity: { name: "Example", description: "ตัวอย่าง", logoAssetId: "asset0001" },
  seo: {
    cm4home0001: { title: "หน้าแรก | Example", metadesc: "คำอธิบายหน้าแรก", focuskw: "เว็บไซต์" },
    cm4about001: { title: "เกี่ยวกับเรา", metadesc: "ทีมงานของเรา", focuskw: "ทีมงาน", noindex: false },
  },
  navigation: [{
    key: "primary", name: "MarsOS Primary",
    items: [
      { id: "home", label: "หน้าแรก", pageId: "cm4home0001" },
      { id: "about", label: "เกี่ยวกับเรา", pageId: "cm4about001", children: [{ id: "ext", label: "ภายนอก", url: "https://example.org/" }] },
    ],
  }],
  ...over,
});

function okPackage(over: Partial<SiteInput> = {}) {
  const pkg = compileSite(input(over));
  assert.equal(pkg.ok, true, JSON.stringify(pkg.issues));
  if (!pkg.ok) throw new Error("unreachable");
  return pkg;
}

const hasCode = (issues: { code: string }[], code: string) => issues.some((i) => i.code === code);

test("two pages compile into the expected package; manifest lists every file with the right sha256 and size", () => {
  const pkg = okPackage();
  assert.deepEqual(pkg.files.map((f) => f.path), [
    "DESIGN.md", "design-system.json", "site-settings.json",
    "pages/cm4about001.json", "pages/cm4home0001.json",
    "navigation.json", "seo.json", "assets/index.json", "required-dependencies.json",
  ]);
  assert.deepEqual(pkg.issues, []);
  assert.equal(pkg.manifest.files.length, pkg.files.length);
  pkg.files.forEach((f, i) => {
    const entry = pkg.manifest.files[i];
    assert.ok(entry);
    assert.equal(entry.path, f.path);
    assert.equal(entry.sha256, sha(Buffer.from(f.text, "utf8")));
    assert.equal(f.sha256, entry.sha256);
    assert.equal(entry.bytes, Buffer.byteLength(f.text, "utf8"));
    assert.equal(f.size, entry.bytes);
    assert.equal(f.bytes.length, entry.bytes);
  });
  const m = pkg.manifest;
  assert.equal(m.format, "marsos-site-package");
  assert.equal(m.formatVersion, 1);
  assert.deepEqual(m.counts, { pages: 2, templates: 0, menus: 1, assets: 1 });
  assert.deepEqual(m.generator, { compilerVersion: "0.1.0" });
  assert.deepEqual(m.target, { siteUrl: "https://example.test", mode: "final" });
  assert.equal(m.packageHash, pkg.packageHash);
  assert.ok(!pkg.manifest.files.some((f) => f.path === "manifest.json"));
  assert.equal(JSON.parse(pkg.manifestFile.text).packageHash, pkg.packageHash);
});

test("the files carry what the bridge reads", () => {
  const pkg = okPackage();
  const get = (p: string): unknown => JSON.parse(pkg.files.find((f) => f.path === p)?.text ?? "null");
  const page = get("pages/cm4home0001.json") as Record<string, unknown>;
  assert.deepEqual(Object.keys(page).sort(), ["compiledHash", "elementorData", "marsosPageId", "pageSettings", "slug", "status", "template", "title"]);
  assert.equal(page.marsosPageId, "cm4home0001");
  assert.equal(page.slug, "home");
  assert.equal(page.status, "publish");
  assert.deepEqual(get("site-settings.json"), { frontPage: "cm4home0001", unpublishMissing: true });
  const idx = get("assets/index.json") as Array<Record<string, unknown>>;
  assert.deepEqual(idx, [{ alt: "ทีมงานกำลังประชุม", assetId: "asset0001", attachmentId: 42, decorative: false, sha256: sha("hero") }]);
  const ds = get("design-system.json") as { kit: { settings: Record<string, unknown> }; tokens: Record<string, unknown> };
  assert.ok(Array.isArray(ds.kit.settings.custom_colors));
  assert.equal(ds.kit.settings.site_name, "Example");
  assert.deepEqual(ds.kit.settings.site_logo, { id: 42, url: "https://example.test/wp-content/uploads/hero.jpg" });
  assert.deepEqual(Object.keys(ds.tokens), ["colors", "spacing", "typography"]);
  const seo = get("seo.json") as { pages: Record<string, Record<string, unknown>> };
  assert.deepEqual(Object.keys(seo.pages), ["cm4about001", "cm4home0001"]);
  assert.equal(seo.pages.cm4about001?.noindex, false);
  const nav = get("navigation.json") as { menus: Array<{ key: string; items: unknown[] }> };
  assert.equal(nav.menus[0]?.key, "primary");
  const deps = get("required-dependencies.json") as Record<string, unknown>;
  assert.deepEqual(deps.elementor, { min: "3.25.0", tested: "4.4.2" });
  assert.equal(deps.pro, false);
  assert.equal(deps.theme, "hello-elementor");
  assert.deepEqual(deps.plugins, [{ required: false, slug: "wordpress-seo" }]);
  assert.ok((deps.features as string[]).includes("container"));
});

test("same input twice gives identical bytes, including file order and manifest", () => {
  const a = okPackage();
  const b = okPackage();
  assert.deepEqual(a.files.map((f) => f.path), b.files.map((f) => f.path));
  a.files.forEach((f, i) => assert.deepEqual(f.bytes, b.files[i]?.bytes));
  assert.deepEqual(a.manifestFile.bytes, b.manifestFile.bytes);
});

test("shuffled input key order and page order give identical bytes", () => {
  const a = okPackage();
  const base = input();
  const shuffled: SiteInput = {
    ...base,
    pages: [...base.pages].reverse(),
    assets: reverseKeys(base.assets) as SiteInput["assets"],
    links: reverseKeys(base.links) as SiteInput["links"],
    designSystem: reverseKeys(base.designSystem) as SiteInput["designSystem"],
    seo: reverseKeys(base.seo) as SiteInput["seo"],
    assetFiles: [...base.assetFiles].reverse(),
  };
  const b = compileSite(shuffled);
  assert.equal(b.ok, true, JSON.stringify(b.issues));
  if (!b.ok) return;
  assert.deepEqual(a.files.map((f) => f.path), b.files.map((f) => f.path));
  a.files.forEach((f, i) => assert.equal(f.text, b.files[i]?.text));
  assert.equal(a.manifestFile.text, b.manifestFile.text);
});

test("a page with a validation error gives ok:false, the issues and no files", () => {
  const bad = clone(about());
  const heading = bad.nodes.e2f3041;
  assert.ok(heading);
  heading.tokens = { "style.color": "color.doesnotexist", "style.typography": "type.h1" };
  const pkg = compileSite(input({ pages: [{ doc: EXAMPLE_TREE }, { doc: bad }] }));
  assert.equal(pkg.ok, false);
  assert.deepEqual(pkg.files, []);
  assert.equal(pkg.manifest, null);
  assert.ok(pkg.issues.some((i) => i.severity === "error" && i.path.startsWith("pages/cm4about001#")), JSON.stringify(pkg.issues));
});

test("limit: package size (maxPackageBytes) rejects", () => {
  const pkg = compileSite(input({ caps: capsWith({ maxPackageBytes: 1000 }) }));
  assert.equal(pkg.ok, false);
  assert.ok(hasCode(pkg.issues, "E-S23"));
  assert.deepEqual(pkg.files, []);
});

test("limit: file count (maxParts) rejects", () => {
  const pkg = compileSite(input({ caps: capsWith({ maxParts: 5 }) }));
  assert.equal(pkg.ok, false);
  assert.ok(hasCode(pkg.issues, "E-S22"));
});

test("limit: pages per import (maxPages) rejects", () => {
  const pkg = compileSite(input({ caps: capsWith({ maxPages: 1 }) }));
  assert.equal(pkg.ok, false);
  assert.ok(hasCode(pkg.issues, "E-S26"));
});

test("limit: DESIGN.md over 256 KiB rejects", () => {
  const pkg = compileSite(input({ designMd: "x".repeat(MAX_DESIGN_MD_BYTES + 1) }));
  assert.equal(pkg.ok, false);
  assert.ok(hasCode(pkg.issues, "E-S25"));
  assert.equal(okPackage({ designMd: "x".repeat(MAX_DESIGN_MD_BYTES) }).ok, true);
});

test("limit: a page file over 2 MiB, duplicate paths and bad paths are rejected by checkPackageLimits", () => {
  const limits = EXAMPLE_CAPS.limits;
  const big = makeFile("pages/big.json", "x".repeat(2 * 1024 * 1024 + 1));
  assert.ok(hasCode(checkPackageLimits([big], { ...limits, maxPackageBytes: 1 << 30 }), "E-S24"));
  const a = makeFile("seo.json", "{}");
  assert.ok(hasCode(checkPackageLimits([a, a], limits), "E-S21"));
  assert.ok(hasCode(checkPackageLimits([makeFile("manifest.json", "{}")], limits), "E-S20"));
  assert.deepEqual(checkPackageLimits([a], limits), []);
});

test("path rules: bad page ids are rejected, and the path predicate refuses escapes", () => {
  for (const id of ["../evil", "a/b", "a\\b", "has space", "x.y", "", "a".repeat(65)]) {
    const doc = { ...clone(about()), pageId: id };
    const pkg = compileSite(input({ pages: [{ doc }], frontPage: null, navigation: [], seo: {} }));
    assert.equal(pkg.ok, false, `pageId ${JSON.stringify(id)} must be rejected`);
    assert.ok(hasCode(pkg.issues, "E-S03"), id);
  }
  for (const p of ["/etc/passwd", "../x.json", "pages/../x.json", "pages\\a.json", "pages//a.json", "pages/a/b.json", "pages/a.JSON", "manifest.json", "other.json", "pages/.json", "./seo.json"]) {
    assert.equal(isAllowedPackagePath(p), false, p);
  }
  for (const p of ["DESIGN.md", "pages/cm4home0001.json", "templates/hdr_1.json", "assets/index.json", "seo.json"]) {
    assert.equal(isAllowedPackagePath(p), true, p);
  }
});

test("no path in the package escapes the root", () => {
  const pkg = okPackage();
  for (const f of [...pkg.files, pkg.manifestFile]) {
    assert.ok(!f.path.includes(".."), f.path);
    assert.ok(!f.path.includes("\\"), f.path);
    assert.ok(!f.path.startsWith("/"), f.path);
  }
  for (const f of pkg.files) assert.equal(isAllowedPackagePath(f.path), true, f.path);
  assert.equal(new Set(pkg.files.map((f) => f.path)).size, pkg.files.length);
});

test("package rules: element ids unique, front page in package, unique slugs, media in index", () => {
  const dupEl = compileSite(input({ pages: [{ doc: EXAMPLE_TREE }, { doc: { ...EXAMPLE_TREE, pageId: "cm4copy0001", settings: { ...EXAMPLE_TREE.settings, slug: "copy" } } }] }));
  assert.equal(dupEl.ok, false);
  assert.ok(hasCode(dupEl.issues, "E-S09"));
  const dupSlug = compileSite(input({ pages: [{ doc: EXAMPLE_TREE }, { doc: { ...about(), settings: { ...about().settings, slug: "home" } } }] }));
  assert.ok(hasCode(dupSlug.issues, "E-S05"));
  assert.ok(hasCode(compileSite(input({ frontPage: "nope" })).issues, "E-S07"));
  assert.ok(hasCode(compileSite(input({ assetFiles: [], identity: {} })).issues, "E-S10"));
  assert.ok(hasCode(compileSite(input({ pages: [] , frontPage: null, navigation: [], seo: {} })).issues, "E-S02"));
});

test("seo and navigation are validated", () => {
  const long = compileSite(input({ seo: { cm4home0001: { title: "t", metadesc: "m".repeat(321), focuskw: "k" } } }));
  assert.ok(hasCode(long.issues, "E-S11"));
  assert.equal(okPackage({ seo: { cm4home0001: { title: "t", metadesc: "m".repeat(320), focuskw: "k".repeat(100) } } }).ok, true);
  assert.ok(hasCode(compileSite(input({ seo: { ghost: { title: "t", metadesc: "m", focuskw: "k" } } })).issues, "E-S11"));
  assert.ok(hasCode(compileSite(input({ seo: { cm4home0001: { title: "<b>", metadesc: "m", focuskw: "k" } } })).issues, "E-S11"));
  const nav = (items: NonNullable<SiteInput["navigation"]>[number]["items"]) => compileSite(input({ navigation: [{ key: "primary", name: "P", items }] }));
  assert.ok(hasCode(nav([{ id: "a", label: "x", url: "javascript:alert(1)" }]).issues, "E-S12"));
  assert.ok(hasCode(nav([{ id: "a", label: "x", pageId: "ghost" }]).issues, "E-S12"));
  assert.ok(hasCode(nav([{ id: "a", label: "x" }]).issues, "E-S12"));
  assert.ok(hasCode(nav([{ id: "a", label: "x", url: "/a", children: [{ id: "b", label: "y", url: "/b", children: [{ id: "c", label: "z", url: "/c" }] }] }]).issues, "E-S12"));
  const many = Array.from({ length: 31 }, (_, i) => ({ id: `i${i}`, label: "x", url: "/x" }));
  assert.ok(hasCode(nav(many).issues, "E-S12"));
  assert.equal(nav(many.slice(0, 30)).ok, true);
});

test("a non-page document is skipped with a warning without Pro", () => {
  const header = { ...clone(about()), pageId: "cm4header01", kind: "header" as const };
  const pkg = okPackage({ pages: [{ doc: EXAMPLE_TREE }, { doc: about() }, { doc: header }] });
  assert.ok(pkg.issues.some((i) => i.code === "W-S01"));
  assert.equal(pkg.manifest.counts.templates, 0);
  assert.ok(!pkg.files.some((f) => f.path.startsWith("templates/")));
});

test("chunking: chunks reassemble to the original bytes and the hashes match", () => {
  const text = "สวัสดีชาวโลก ".repeat(230000); // ~ 2.6 MiB of 3-byte characters: chunk edges fall inside characters
  const file = makeFile("DESIGN.md", text);
  const maxPartBytes = 1048576;
  const parts = splitIntoParts(file, maxPartBytes);
  assert.equal(parts.length, Math.ceil(file.size / maxPartBytes));
  assert.ok(parts.length >= 3);
  for (const p of parts) {
    assert.ok(p.chunkBytes <= maxPartBytes);
    assert.equal(p.sha256, file.sha256);
    assert.equal(p.chunks, parts.length);
    assert.equal(p.chunkSha256, sha(Buffer.from(p.content, "base64")));
  }
  const back = reassembleParts([...parts].reverse());
  assert.deepEqual(back, file.bytes);
  assert.equal(sha(back), file.sha256);
  assert.equal(Buffer.from(back).toString("utf8"), text);
  const tampered = parts.map((p, i) => (i === 1 ? { ...p, content: Buffer.from("zz").toString("base64") } : p));
  assert.throws(() => reassembleParts(tampered));
  assert.throws(() => reassembleParts(parts.slice(1)));
});

test("chunking: package parts, request body, empty file, part limits", () => {
  const pkg = okPackage();
  const plan = planParts(pkg.files, EXAMPLE_CAPS.limits);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.equal(plan.parts.length, pkg.files.length);
  const first = plan.parts[0];
  assert.ok(first);
  assert.deepEqual(Object.keys(partRequestBody("a".repeat(32), first)).sort(), ["action", "chunk", "chunks", "content", "jobId", "path", "sha256"]);
  const empty = splitIntoParts(makeFile("DESIGN.md", ""), 1024);
  assert.equal(empty.length, 1);
  assert.equal(empty[0]?.content, "");
  assert.deepEqual(reassembleParts(empty), new Uint8Array());
  // More parts than maxParts, and more than 1000 chunks for one file.
  const many = planParts(pkg.files, { maxPartBytes: 64, maxParts: 5 });
  assert.equal(many.ok, false);
  const huge = planParts([makeFile("DESIGN.md", "x".repeat(2000))], { maxPartBytes: 1, maxParts: 5000 });
  assert.equal(huge.ok, false);
  if (!huge.ok) assert.ok(hasCode(huge.issues, "E-S27"));
  assert.throws(() => splitIntoParts(pkg.files[0] as PackageFile, 0));
});

test("source check: the builder uses no Date, Math.random or process.env", () => {
  for (const name of ["site.ts", "package.ts", "site-types.ts"]) {
    const src = readFileSync(join(__dirname, name), "utf8");
    assert.ok(!/\bDate\b/.test(src), `${name} uses Date`);
    assert.ok(!/Math\.random/.test(src), `${name} uses Math.random`);
    assert.ok(!/process\.env/.test(src), `${name} uses process.env`);
    assert.ok(!/performance\.now|crypto\.randomUUID|randomBytes/.test(src), `${name} uses clock or randomness`);
  }
});
