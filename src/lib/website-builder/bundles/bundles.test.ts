/**
 * Generated plugin bundles must match their sources.
 * Run: npx tsx src/lib/website-builder/bundles/bundles.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { readZipEntries, readZipEntry, type ZipEntry } from "../zip-read";
import {
  buildFigmaCodeJs,
  FIGMA_DIR,
  packBridgePlugin,
  packFigmaPlugin,
  renderBundleModule,
  BRIDGE_MODULE,
  FIGMA_MODULE,
  type PackedBundle,
} from "../../../../scripts/wb-pack-bundles";
import { bridgePluginBundle } from "./bridge-plugin.generated";
import { figmaPluginBundle } from "./figma-plugin.generated";

const HINT = "run npx tsx scripts/wb-pack-bundles.ts";

function bytesOf(b: PackedBundle): Uint8Array {
  return new Uint8Array(Buffer.from(b.base64, "base64"));
}

async function readEntry(zip: Uint8Array, entries: ZipEntry[], name: string): Promise<Uint8Array> {
  const entry = entries.find((e) => e.name === name);
  assert.ok(entry, `missing zip entry ${name}`);
  return readZipEntry(zip, entry);
}

function assertFresh(label: string, generated: PackedBundle, fresh: PackedBundle): void {
  assert.equal(generated.sha256, fresh.sha256, `${label} bundle is out of date: ${HINT}`);
  assert.equal(generated.base64, fresh.base64, `${label} bundle is out of date: ${HINT}`);
  assert.equal(generated.fileCount, fresh.fileCount, `${label} bundle is out of date: ${HINT}`);
  assert.equal(generated.fileName, fresh.fileName, `${label} bundle is out of date: ${HINT}`);
}

test("bridge plugin bundle is up to date and consistent", async () => {
  assertFresh("bridge-plugin", bridgePluginBundle, packBridgePlugin());
  const zip = bytesOf(bridgePluginBundle);
  assert.equal(createHash("sha256").update(zip).digest("hex"), bridgePluginBundle.sha256);
  const entries = readZipEntries(zip);
  assert.equal(entries.length, bridgePluginBundle.fileCount);
  const names = entries.map((e) => e.name);
  assert.ok(names.includes("marsos-website-bridge/marsos-website-bridge.php"), "main plugin file missing");
  assert.ok(names.every((n) => n.indexOf("marsos-website-bridge/") === 0), "everything must sit in the plugin folder");
  const main = await readEntry(zip, entries, "marsos-website-bridge/marsos-website-bridge.php");
  assert.match(new TextDecoder().decode(main), /Plugin Name:/);
});

test("figma plugin bundle is up to date and consistent", async () => {
  assertFresh("figma-plugin", figmaPluginBundle, packFigmaPlugin());
  const zip = bytesOf(figmaPluginBundle);
  assert.equal(createHash("sha256").update(zip).digest("hex"), figmaPluginBundle.sha256);
  const entries = readZipEntries(zip);
  const names = entries.map((e) => e.name).sort();
  assert.deepEqual(names, [
    "marsos-figma-plugin/README.md",
    "marsos-figma-plugin/code.js",
    "marsos-figma-plugin/manifest.json",
    "marsos-figma-plugin/ui.html",
  ]);
  assert.equal(entries.length, figmaPluginBundle.fileCount);
  const manifest = JSON.parse(new TextDecoder().decode(await readEntry(zip, entries, "marsos-figma-plugin/manifest.json")));
  assert.equal(manifest.main, "code.js");
  assert.deepEqual(manifest.networkAccess.allowedDomains, ["none"]);
});

test("figma code.js on disk equals core.js + main.js", () => {
  const onDisk = readFileSync(join(FIGMA_DIR, "code.js"), "utf8");
  assert.equal(onDisk, buildFigmaCodeJs(), `plugin/code.js is out of date: ${HINT}`);
});

test("figma archive carries the current code.js", async () => {
  const zip = bytesOf(figmaPluginBundle);
  const code = new TextDecoder().decode(await readEntry(zip, readZipEntries(zip), "marsos-figma-plugin/code.js"));
  assert.equal(code, buildFigmaCodeJs(), `code.js in the archive is out of date: ${HINT}`);
});

test("generated modules have the expected source text", () => {
  for (const [mod, bundle] of [
    [BRIDGE_MODULE, bridgePluginBundle],
    [FIGMA_MODULE, figmaPluginBundle],
  ] as const) {
    const onDisk = readFileSync(join(__dirname, mod.file), "utf8");
    assert.equal(onDisk, renderBundleModule(mod.exportName, bundle), `${mod.file} is out of date: ${HINT}`);
  }
});

test("packing twice gives identical bytes", () => {
  assert.equal(packFigmaPlugin().sha256, packFigmaPlugin().sha256);
  assert.equal(packBridgePlugin().sha256, packBridgePlugin().sha256);
});
