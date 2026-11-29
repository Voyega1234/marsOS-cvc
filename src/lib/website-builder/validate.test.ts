/** Run: npx tsx src/lib/website-builder/validate.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import {
  LIMITS, normalizeSiteUrl, readConnectionInput, readCustomerInput, readProfileInput, readProjectInput, readSettingsInput,
} from "./validate";
import { checkImageUpload, detectImageMime, MAX_ASSET_BYTES } from "./assets";
import { computeProjectSteps } from "./steps";
import type { ProjectProgress } from "./types";

const ok = <T,>(r: { ok: boolean; value?: T; error?: string }): T => {
  assert.equal(r.ok, true, r.error);
  return r.value as T;
};
const bad = (r: { ok: boolean; error?: string }): string => {
  assert.equal(r.ok, false);
  assert.ok(r.error && r.error.length > 0);
  return r.error as string;
};

test("normalizeSiteUrl: adds https, strips slash/query/hash, keeps sub-directory", () => {
  assert.equal(ok(normalizeSiteUrl("example.com")), "https://example.com");
  assert.equal(ok(normalizeSiteUrl("  https://Example.com/  ")), "https://example.com");
  assert.equal(ok(normalizeSiteUrl("https://example.com/blog/?a=1#x")), "https://example.com/blog");
  assert.equal(ok(normalizeSiteUrl("https://example.com:8443/")), "https://example.com:8443");
});

test("normalizeSiteUrl: http is upgraded to https", () => {
  assert.equal(ok(normalizeSiteUrl("http://example.com/")), "https://example.com");
});

test("normalizeSiteUrl: rejects credentials, odd schemes, junk, empty, too long", () => {
  bad(normalizeSiteUrl("https://user:pass@example.com"));
  bad(normalizeSiteUrl("https://user@example.com"));
  bad(normalizeSiteUrl("ftp://example.com"));
  bad(normalizeSiteUrl("javascript:alert(1)"));
  bad(normalizeSiteUrl(""));
  bad(normalizeSiteUrl(42));
  bad(normalizeSiteUrl(`https://example.com/${"a".repeat(400)}`));
});

test("normalizeSiteUrl: http kept only for local hosts when allowLocalHttp", () => {
  assert.equal(ok(normalizeSiteUrl("http://127.0.0.1:8081/", { allowLocalHttp: true })), "http://127.0.0.1:8081");
  assert.equal(ok(normalizeSiteUrl("http://localhost:8081", { allowLocalHttp: true })), "http://localhost:8081");
  assert.equal(ok(normalizeSiteUrl("http://example.com", { allowLocalHttp: true })), "https://example.com");
  assert.equal(ok(normalizeSiteUrl("http://127.0.0.1:8081")), "https://127.0.0.1:8081");
});

test("customer input: create requires a name and checks email and website", () => {
  bad(readCustomerInput({}, "create"));
  bad(readCustomerInput({ name: "   " }, "create"));
  bad(readCustomerInput({ name: "A", contactEmail: "nope" }, "create"));
  bad(readCustomerInput({ name: "A", website: "https://u:p@x.com" }, "create"));
  const v = ok(readCustomerInput({ name: " Acme ", website: "acme.com/", contactEmail: "a@b.co" }, "create"));
  assert.equal(v.name, "Acme");
  assert.equal(v.website, "https://acme.com");
  assert.equal(v.notes, null);
  assert.equal(v.contactEmail, "a@b.co");
});

test("customer input: caps", () => {
  bad(readCustomerInput({ name: "x".repeat(LIMITS.name + 1) }, "create"));
  ok(readCustomerInput({ name: "x".repeat(LIMITS.name) }, "create"));
  bad(readCustomerInput({ name: "A", notes: "x".repeat(LIMITS.notes + 1) }, "create"));
  bad(readCustomerInput({ name: "A", status: "WEIRD" }, "create"));
  bad(readCustomerInput("text", "create"));
});

test("customer input: update only carries the fields that were sent", () => {
  const v = ok(readCustomerInput({ notes: "hi", status: "ARCHIVED" }, "update"));
  assert.deepEqual(Object.keys(v).sort(), ["notes", "status"]);
  bad(readCustomerInput({ name: "" }, "update"));
});

test("profile input: lists, colours, urls and caps", () => {
  const v = ok(readProfileInput({
    businessSummary: "s", services: [" a ", "", "b"], brandColors: [{ name: "Main", value: "red" }, { name: "", value: "" }],
    sourceUrls: ["https://example.com/a?b=1"], logoAssetId: "abc123",
  }));
  assert.deepEqual(v.services, ["a", "b"]);
  assert.deepEqual(v.brandColors, [{ name: "Main", value: "red" }]);
  assert.equal(v.logoAssetId, "abc123");
  bad(readProfileInput({ services: Array.from({ length: 31 }, (_, i) => `s${i}`) }));
  ok(readProfileInput({ services: Array.from({ length: 30 }, (_, i) => `s${i}`) }));
  bad(readProfileInput({ services: ["x".repeat(301)] }));
  bad(readProfileInput({ businessSummary: "x".repeat(LIMITS.summary + 1) }));
  ok(readProfileInput({ sourceNotes: "x".repeat(LIMITS.sourceNotes) }));
  bad(readProfileInput({ sourceNotes: "x".repeat(LIMITS.sourceNotes + 1) }));
  bad(readProfileInput({ sourceUrls: ["not a url"] }));
  bad(readProfileInput({ sourceUrls: ["javascript:alert(1)"] }));
  bad(readProfileInput({ brandColors: [{ name: "x", value: "" }] }));
  bad(readProfileInput({ logoAssetId: "../x" }));
  bad(readProfileInput({ services: "a" }));
});

test("project input: create and update rules", () => {
  bad(readProjectInput({ name: "P" }, "create")); // no customer
  bad(readProjectInput({ customerId: "c1" }, "create")); // no name
  bad(readProjectInput({ customerId: "c1", name: "P", language: "fr" }, "create"));
  bad(readProjectInput({ customerId: "c1", name: "P", status: "DRAFT" }, "create"));
  const v = ok(readProjectInput({ customerId: "c1", name: "P" }, "create"));
  assert.equal(v.language, "th");
  assert.equal(v.siteType, null);
  bad(readProjectInput({ customerId: "c1", name: "P", brief: "x".repeat(LIMITS.notes + 1) }, "create"));
  // only DRAFT <-> ARCHIVED by hand
  assert.equal(ok(readProjectInput({ status: "ARCHIVED" }, "update")).status, "ARCHIVED");
  bad(readProjectInput({ status: "DEPLOYED" }, "update"));
  bad(readProjectInput({ status: "IN_REVIEW" }, "update"));
  assert.equal(ok(readProjectInput({ expectedRevision: 3 }, "update")).expectedRevision, 3);
  bad(readProjectInput({ expectedRevision: -1 }, "update"));
  bad(readProjectInput({ expectedRevision: 1.5 }, "update"));
});

test("connection input", () => {
  const base = { name: "WP", role: "DESTINATION", siteUrl: "https://example.com/", username: "admin", appPassword: "abcd efgh ijkl" };
  const v = ok(readConnectionInput(base, "create"));
  assert.equal(v.siteUrl, "https://example.com");
  assert.equal(v.appPassword, "abcdefghijkl"); // spaces are not part of the password
  assert.equal(v.customerId, null);
  bad(readConnectionInput({ ...base, appPassword: "" }, "create"));
  bad(readConnectionInput({ ...base, username: "" }, "create"));
  bad(readConnectionInput({ ...base, role: "X" }, "create"));
  bad(readConnectionInput({ ...base, siteUrl: "https://u:p@example.com" }, "create"));
  bad(readConnectionInput({ ...base, name: "x".repeat(121) }, "create"));
  bad(readConnectionInput({ ...base, appPassword: "x".repeat(201) }, "create"));
  // local http only with the flag
  assert.equal(ok(readConnectionInput({ ...base, siteUrl: "http://127.0.0.1:8081" }, "create", { allowLocalHttp: true })).siteUrl, "http://127.0.0.1:8081");
  assert.equal(ok(readConnectionInput({ ...base, siteUrl: "http://127.0.0.1:8081" }, "create")).siteUrl, "https://127.0.0.1:8081");
  // update ignores everything but name/role/customerId; password mode only wants the password
  assert.deepEqual(Object.keys(ok(readConnectionInput({ name: "N", siteUrl: "evil" }, "update"))), ["name"]);
  assert.deepEqual(ok(readConnectionInput({ appPassword: "a b" }, "password")), { appPassword: "ab" });
  bad(readConnectionInput({}, "password"));
});

test("settings input ranges", () => {
  const good = { defaultLanguage: "th", previewLinkDays: 14, maxHomepageVariants: 3, autosaveSeconds: 15 };
  ok(readSettingsInput(good));
  bad(readSettingsInput({ ...good, previewLinkDays: 0 }));
  bad(readSettingsInput({ ...good, previewLinkDays: 91 }));
  bad(readSettingsInput({ ...good, maxHomepageVariants: 4 }));
  bad(readSettingsInput({ ...good, autosaveSeconds: 4 }));
  bad(readSettingsInput({ ...good, autosaveSeconds: 121 }));
  bad(readSettingsInput({ ...good, defaultLanguage: "jp" }));
  bad(readSettingsInput({ ...good, autosaveSeconds: "15" }));
});

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

test("image upload check: magic bytes, claimed type, size", () => {
  assert.equal(detectImageMime(PNG), "image/png");
  assert.equal(checkImageUpload(PNG, "image/png").ok, true);
  assert.equal(checkImageUpload(PNG, "image/jpeg").ok, false); // claimed type disagrees
  assert.equal(checkImageUpload(new TextEncoder().encode("<svg onload=alert(1)>"), "image/png").ok, false);
  assert.equal(checkImageUpload(PNG, "image/svg+xml").ok, false);
  assert.equal(checkImageUpload(new Uint8Array(0), "image/png").ok, false);
  const big = new Uint8Array(MAX_ASSET_BYTES + 1);
  big.set(PNG);
  const r = checkImageUpload(big, "image/png");
  assert.equal(r.ok, false);
});

test("project steps: first undone step is current, the rest are todo", () => {
  const none: ProjectProgress = {
    hasProfile: false, variantCount: 0, critiqueCount: 0, hasSelectedVariant: false, hasDesignMd: false,
    pageCount: 0, pageVersionCount: 0, previewCount: 0, approved: false, deployedCount: 0, handoverCompleted: false,
  };
  let s = computeProjectSteps(none);
  assert.equal(s.length, 10);
  assert.equal(s[0].state, "current");
  assert.ok(s.slice(1).every((x) => x.state === "todo"));
  s = computeProjectSteps({ ...none, hasProfile: true, variantCount: 2 });
  assert.deepEqual(s.slice(0, 3).map((x) => x.state), ["done", "done", "current"]);
  assert.ok(s.every((x) => x.href === undefined));
});
