/** Run: npx tsx src/lib/mars-report/outside.test.ts */
import assert from "node:assert/strict";
import { MAX_OUTSIDE, parseOutside } from "./outside";

const found = [{ url: "https://www.example.com/news/core-update" }, { url: "https://example.org/a" }];
const note = (url: unknown, title: unknown = "หัวข้อ") => ({ title, detail: "รายละเอียด", url });
const parse = (notes: unknown, pages = found) => parseOutside(JSON.stringify({ notes }), pages);

assert.equal(parseOutside("ไม่ใช่ JSON", found), null);
assert.equal(parseOutside('{"notes":"x"}', found), null);
assert.deepEqual(parse([]), []);

// Only pages the search returned: an invented link never reaches the report
const kept = parse([note("https://www.example.com/news/core-update"), note("https://invented.example/x"), note("javascript:alert(1)"), note(null), null])!;
assert.deepEqual(kept.map((n) => [n.url, n.site]), [["https://www.example.com/news/core-update", "example.com"]]);

assert.equal(parse([note("https://example.org/a"), note("https://example.org/a")])!.length, 1, "one note for one page");
assert.equal(parse([note("https://example.org/a", "")])!.length, 0, "no title");
const many = Array.from({ length: 9 }, (_, i) => ({ url: `https://example.org/${i}` }));
assert.equal(parse(many.map((p) => note(p.url)), many)!.length, MAX_OUTSIDE);

console.log("mars-report outside: ok");
