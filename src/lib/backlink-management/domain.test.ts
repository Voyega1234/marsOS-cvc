/** Run: npx tsx src/lib/backlink-management/domain.test.ts */
import assert from "node:assert/strict";
import { ensureHttpUrl } from "./domain";

let n = 0;
function t(name: string, fn: () => void) { fn(); n++; console.log("ok -", name); }

t("keeps a full http/https URL as typed", () => {
  assert.equal(ensureHttpUrl("https://thaipr.net/general/3789452"), "https://thaipr.net/general/3789452");
  assert.equal(ensureHttpUrl("  http://a.com/p?x=1  "), "http://a.com/p?x=1");
  assert.equal(ensureHttpUrl("HTTPS://A.com/P"), "HTTPS://A.com/P");
});
t("adds https:// when the scheme is missing", () => {
  assert.equal(ensureHttpUrl("thaipr.net/general/3789452"), "https://thaipr.net/general/3789452");
  assert.equal(ensureHttpUrl("www.example.com"), "https://www.example.com");
  assert.equal(ensureHttpUrl("Example.co.th/บทความ?id=1#top"), "https://Example.co.th/บทความ?id=1#top");
  assert.equal(ensureHttpUrl("//example.com/p"), "https://example.com/p");
});
t("rejects what is not a web address", () => {
  for (const v of ["", "   ", "ลิงก์อยู่หน้าแรก", "example", "a b.com/p", "ftp://x.com/a", "javascript:alert(1)", "mailto:a@b.com", "data:text/html,x", "user@example.com", 42, null, undefined]) {
    assert.equal(ensureHttpUrl(v), "", String(v));
  }
});
console.log(`${n} passed`);
