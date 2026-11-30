import test from "node:test";
import assert from "node:assert/strict";
import { daysLeft, domainCandidates, expiryStage, parseRdap, shouldAlert } from "./domain";

test("candidates go from the longest name to two labels, without www", () => {
  assert.deepEqual(domainCandidates("https://www.example.com/path?x=1"), ["example.com"]);
  assert.deepEqual(domainCandidates("https://shop.example.co.th"), ["shop.example.co.th", "example.co.th", "co.th"]);
  assert.deepEqual(domainCandidates("https://EXAMPLE.org.:8443/"), ["example.org"]);
  assert.deepEqual(domainCandidates("https://a.b.c.d.example.com"), ["c.d.example.com", "d.example.com", "example.com"]);
});

test("hosts without a registrable domain give no candidate", () => {
  assert.deepEqual(domainCandidates("http://203.0.113.10/"), []);
  assert.deepEqual(domainCandidates("http://[2001:db8::1]/"), []);
  assert.deepEqual(domainCandidates("http://localhost:3000"), []);
  assert.deepEqual(domainCandidates("not a url"), []);
  assert.deepEqual(domainCandidates("https://bad_label.example.com"), []);
});

test("RDAP answer: expiry is found by its action, registrar by its role", () => {
  const parsed = parseRdap({
    events: [
      { eventAction: "last changed", eventDate: "2026-01-01T00:00:00Z" },
      { eventAction: "registration", eventDate: "2010-05-01T00:00:00Z" },
      { eventAction: "expiration", eventDate: "2027-05-01T04:00:00Z" },
    ],
    entities: [
      { roles: ["technical"], vcardArray: ["vcard", [["fn", {}, "text", "Tech Person"]]] },
      {
        roles: ["registrar"],
        vcardArray: ["vcard", [["version", {}, "text", "4.0"], ["fn", {}, "text", " Example Registrar, Inc. "]]],
      },
    ],
  });
  assert.equal(parsed.expiresAt?.toISOString(), "2027-05-01T04:00:00.000Z");
  assert.equal(parsed.registrar, "Example Registrar, Inc.");
});

test("RDAP answer without the fields gives nulls, never a throw", () => {
  assert.deepEqual(parseRdap(null), { expiresAt: null, registrar: null });
  assert.deepEqual(parseRdap({ events: "x", entities: [{ roles: ["registrar"] }] }), { expiresAt: null, registrar: null });
  assert.deepEqual(parseRdap({ events: [{ eventAction: "expiration", eventDate: "nonsense" }] }), { expiresAt: null, registrar: null });
});

test("stages and the one-alert-per-stage rule", () => {
  assert.equal(expiryStage(31), null);
  assert.equal(expiryStage(30), 30);
  assert.equal(expiryStage(15), 30);
  assert.equal(expiryStage(14), 14);
  assert.equal(expiryStage(7), 7);
  assert.equal(expiryStage(-3), 7);

  assert.equal(shouldAlert(null, null), false);
  assert.equal(shouldAlert(30, null), true);
  assert.equal(shouldAlert(30, 30), false);
  assert.equal(shouldAlert(14, 30), true);
  assert.equal(shouldAlert(30, 14), false);
  assert.equal(shouldAlert(7, 7), false);
});

test("daysLeft counts whole days and goes negative after expiry", () => {
  const now = new Date("2026-06-01T12:00:00Z");
  assert.equal(daysLeft(new Date("2026-06-15T12:00:00Z"), now), 14);
  assert.equal(daysLeft(new Date("2026-06-15T11:59:00Z"), now), 13);
  assert.equal(daysLeft(new Date("2026-05-31T12:00:00Z"), now), -1);
});
