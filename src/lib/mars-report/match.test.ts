/** Run: npx tsx src/lib/mars-report/match.test.ts */
import assert from "node:assert/strict";
import { matchAll, matchTargets, namePhrases, subjectOf } from "./match";
import { extractMentions } from "./sources";
import type { SourceTarget } from "./types";

const T: SourceTarget[] = [
  { id: "1", name: "Example Shop", domain: "www.example-shop.com" },
  { id: "2", name: "Example Clinic Co., Ltd.", domain: "https://clinic.example.org/th" },
  { id: "3", name: "Art", domain: "art.example.net" },
  { id: "4", name: "ร้านตัวอย่าง" },
  { id: "5", name: "Example Shop Phuket" },
];
const ids = (t: string) => matchTargets(t, T).map((x) => x.id).join(",");

assert.equal(ids("ทำรายงานเดือนพฤศจิกายน ของโปรเจค Example Shop"), "1");
assert.equal(ids("report nov 2026 for example shop phuket"), "5", "longest name wins");
assert.equal(ids("รายงานของexampleshopเดือนนี้"), "1");
assert.equal(ids("รายงานโปรเจค Example Clinic เดือน พ.ย."), "2", "part of the full name");
assert.equal(ids("รายงาน example-shop.com"), "1");
assert.equal(ids("start a chart report"), "", "Art is not inside start");
assert.equal(ids("รายงานของร้านตัวอย่างเดือนที่แล้ว"), "4");
assert.equal(ids("รายงานโปรเจค Example"), "1,2,5", "unclear: all of them");
assert.equal(ids("ทำรายงานเดือนพฤศจิกายน"), "");
assert.deepEqual(namePhrases("รายงานของโปรเจค Example Shop เดือน 11"), ["example shop"]);

const all = matchAll("รายงาน Example Shop เดือนนี้", [
  { source: "brand-radar", targets: T },
  { source: "gsc", targets: [{ id: "g1", name: "EXS (TH)", domain: "sc-domain:example-shop.com" }, { id: "g2", name: "Other", domain: "other.example" }] },
  { source: "line-tracking", targets: [{ id: "l1", name: "Something else" }] },
]);
assert.deepEqual(all.map((m) => m.matches.map((x) => x.id)), [["1"], ["g1"], []]);
assert.equal(subjectOf([T[0], T[0], T[1]]), "Example Shop");
assert.deepEqual(extractMentions("@Brand Radar @backlink management ทำรายงาน"), { sources: ["brand-radar", "backlinks"], rest: "ทำรายงาน" });
console.log("match: ok");
