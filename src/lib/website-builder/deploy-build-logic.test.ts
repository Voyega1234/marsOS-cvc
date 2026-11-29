import test from "node:test";
import assert from "node:assert/strict";
import { isValidPackageId } from "./elementor/package";
import {
  MAX_DESIGN_MD_BYTES, capDesignMd, collectAssetIds, packageIdFor, parseRemoteMap, permalinkFor, remoteFor, seoFromStored, sha256HexOf,
} from "./deploy-build-logic";

test("parseRemoteMap tolerates garbage and drops damaged entries", () => {
  assert.deepEqual(Object.keys(parseRemoteMap("")), []);
  assert.deepEqual(Object.keys(parseRemoteMap("not json")), []);
  assert.deepEqual(Object.keys(parseRemoteMap("[1,2]")), []);
  assert.deepEqual(Object.keys(parseRemoteMap("null")), []);
  const m = parseRemoteMap(JSON.stringify({
    c1: { attachmentId: 7, url: "https://x.test/a.png", sha256: "sha256:ab" },
    c2: { attachmentId: "7", url: "u" },
    c3: { attachmentId: 0, url: "u" },
    c4: "x",
  }));
  assert.deepEqual(Object.keys(m), ["c1"]);
  assert.equal(remoteFor(m, "c1")?.attachmentId, 7);
  assert.equal(remoteFor(m, "c2"), null);
  assert.equal(remoteFor(m, "toString"), null);
});

test("sha256HexOf accepts bare hex and the sha256: form", () => {
  const hex = "ab".repeat(32);
  assert.equal(sha256HexOf(hex), hex);
  assert.equal(sha256HexOf(`sha256:${hex}`), hex);
  assert.equal(sha256HexOf(hex.toUpperCase()), hex);
  assert.equal(sha256HexOf("itest-123"), null);
  assert.equal(sha256HexOf(""), null);
});

test("collectAssetIds reads node assets and the SEO share image", () => {
  const into: Record<string, true> = {};
  collectAssetIds({ nodes: { a: { assets: { "style.backgroundImage": { assetId: "x1" } } }, b: {}, c: { assets: { p: { assetId: "bad id!" } } } } }, { ogImageAssetId: "og1" }, into);
  assert.deepEqual(Object.keys(into).sort(), ["og1", "x1"]);
  collectAssetIds(null, null, into);
  collectAssetIds("x", [], into);
});

test("permalinkFor: <siteUrl>/<slug>/ and the home page is <siteUrl>/", () => {
  assert.equal(permalinkFor("https://a.test", "about", false), "https://a.test/about/");
  assert.equal(permalinkFor("https://a.test/", "about", false), "https://a.test/about/");
  assert.equal(permalinkFor("https://a.test/", "home", true), "https://a.test/");
  assert.equal(permalinkFor("https://a.test/blog", "x", false), "https://a.test/blog/x/");
});

test("seoFromStored: preview forces noindex, unknown share image is dropped", () => {
  const known = new Set(["og1"]);
  assert.deepEqual(seoFromStored({ title: "T", ogImageAssetId: "og1" }, "final", known), { title: "T", metadesc: "", focuskw: "", ogImageAssetId: "og1" });
  assert.equal(seoFromStored({}, "preview", known).noindex, true);
  assert.equal(seoFromStored({ noindex: true }, "final", known).noindex, true);
  assert.equal(seoFromStored({ ogImageAssetId: "zzz", canonical: "https://a.test/" }, "final", known).ogImageAssetId, undefined);
  assert.equal(seoFromStored("junk", "final", known).title, "");
});

test("capDesignMd cuts on a character boundary at 256 KiB", () => {
  assert.equal(capDesignMd("abc\u0000d"), "abcd");
  const long = "ก".repeat(MAX_DESIGN_MD_BYTES); // 3 bytes each
  const cut = capDesignMd(long);
  assert.ok(Buffer.byteLength(cut) <= MAX_DESIGN_MD_BYTES);
  assert.ok(Buffer.byteLength(cut) > MAX_DESIGN_MD_BYTES - 3);
  assert.equal(cut.indexOf("�"), -1);
});

test("packageIdFor is deterministic and valid", () => {
  assert.equal(packageIdFor("cm4abc"), packageIdFor("cm4abc"));
  assert.ok(isValidPackageId(packageIdFor("cm4abc")));
  assert.ok(isValidPackageId(packageIdFor("x".repeat(200))));
  assert.ok(isValidPackageId(packageIdFor("a b/c")));
});
