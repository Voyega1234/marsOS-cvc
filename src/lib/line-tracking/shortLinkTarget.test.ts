import { test } from "node:test";
import assert from "node:assert/strict";
import { validateShortLinkTarget } from "./shortLinkTarget";

const OWN = "https://hub.example.com";
const ok = (url: string, base = OWN) => validateShortLinkTarget(url, base).ok;

test("accepts public http and https addresses and our own tracking addresses", () => {
  for (const url of [
    "https://example.com/page?utm_campaign={campaign}",
    "http://example.com/",
    `${OWN}/go/YOUR-PROJECT-SLUG?utm_source=facebook`,
    `${OWN}/t/YOUR-PROJECT-SLUG`,
    `${OWN}/line/start?project=YOUR-PROJECT-SLUG`,
  ]) {
    assert.equal(ok(url), true, url);
  }
  assert.equal(ok("http://localhost:12123/go/YOUR-PROJECT-SLUG", "http://localhost:12123"), true);
});

test("refuses relative text and other schemes", () => {
  for (const url of ["", "example.com/page", "/go/x", "javascript:alert(1)", "ftp://example.com/", "line://ti/p/x"]) {
    assert.equal(ok(url), false, url);
  }
});

test("refuses internal hosts and IP literals", () => {
  for (const url of [
    "http://localhost:12123/go/x",
    "http://localhost./x",
    "http://app.localhost/x",
    "http://127.0.0.1/",
    "http://2130706433/",
    "http://10.0.0.5/",
    "http://169.254.169.254/latest/meta-data/",
    "http://8.8.8.8/",
    "http://[::1]/",
    "http://[2606:4700:4700::1111]/",
    "http://service.internal/",
    "http://printer.local/",
  ]) {
    assert.equal(ok(url), false, url);
  }
});

test("refuses a short link that points at another short link, with a Thai message", () => {
  for (const url of [`${OWN}/s/abc123`, "http://hub.example.com/s/abc123", `${OWN}//s/abc123`]) {
    const result = validateShortLinkTarget(url, OWN);
    assert.equal(result.ok, false, url);
    assert.match(result.ok ? "" : result.error, /ลิงก์สั้น/);
  }
  assert.equal(ok("https://example.com/s/abc123"), true);
});
