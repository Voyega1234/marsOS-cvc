/** Run: npx tsx --test src/lib/website-builder/profile-import/google-links.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { parseGoogleLink } from "./google-links";

const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789";

test("document link", () => {
  const g = parseGoogleLink(`https://docs.google.com/document/d/${ID}/edit?usp=sharing&x=1#heading=h.abc`);
  assert.deepEqual(g, { kind: "google_doc", id: ID, exportUrl: `https://docs.google.com/document/d/${ID}/export?format=txt` });
});

test("sheet link: gid from the query, from the hash, default 0", () => {
  const base = `https://docs.google.com/spreadsheets/d/${ID}`;
  assert.equal(parseGoogleLink(`${base}/edit?gid=123#gid=999`)?.exportUrl, `${base}/export?format=csv&gid=123`);
  assert.equal(parseGoogleLink(`${base}/edit#gid=456`)?.exportUrl, `${base}/export?format=csv&gid=456`);
  assert.equal(parseGoogleLink(`${base}/edit?usp=sharing`)?.exportUrl, `${base}/export?format=csv&gid=0`);
  assert.equal(parseGoogleLink(`${base}/edit?gid=12abc`)?.exportUrl, `${base}/export?format=csv&gid=0`);
  assert.equal(parseGoogleLink(`${base}`)?.kind, "google_sheet");
});

test("slides link has a pptx fallback", () => {
  const g = parseGoogleLink(`https://docs.google.com/presentation/d/${ID}/edit#slide=id.p`);
  assert.equal(g?.kind, "google_slides");
  assert.equal(g?.exportUrl, `https://docs.google.com/presentation/d/${ID}/export/txt`);
  assert.equal(g?.fallbackExportUrl, `https://docs.google.com/presentation/d/${ID}/export/pptx`);
});

test("/u/0/ form", () => {
  assert.equal(parseGoogleLink(`https://docs.google.com/document/u/0/d/${ID}/edit`)?.id, ID);
  assert.equal(parseGoogleLink(`https://docs.google.com/spreadsheets/u/1/d/${ID}/edit`)?.kind, "google_sheet");
});

test("rejected links", () => {
  const bad = [
    `http://docs.google.com/document/d/${ID}/edit`,
    `https://docs.google.com.evil.com/document/d/${ID}/edit`,
    `https://evil.com/document/d/${ID}/edit`,
    `https://evil.com/?u=https://docs.google.com/document/d/${ID}`,
    `https://user@docs.google.com/document/d/${ID}/edit`,
    `https://user:pw@docs.google.com/document/d/${ID}/edit`,
    `https://docs.google.com:8080/document/d/${ID}/edit`,
    `https://docs.google.com/document/d/short/edit`,
    `https://docs.google.com/document/d/${ID}x/../../etc`.replace(ID + "x", "a".repeat(101)),
    `https://drive.google.com/file/d/${ID}/view`,
    `https://docs.google.com/forms/d/${ID}/edit`,
    `https://docs.google.com/document/d/${ID}extra!/edit`,
    "not a url",
    "",
  ];
  for (const b of bad) assert.equal(parseGoogleLink(b), null, b);
});

test("nothing else from the user's URL reaches the export URL", () => {
  const g = parseGoogleLink(`https://docs.google.com/document/d/${ID}/edit?evil=1&format=pdf#x`);
  assert.equal(g?.exportUrl, `https://docs.google.com/document/d/${ID}/export?format=txt`);
});
