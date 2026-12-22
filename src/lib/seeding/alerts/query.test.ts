import { test } from "node:test";
import assert from "node:assert/strict";
import { buildQuery, cleanTerm, hostOfTerm, suggestTerms, termKeyOf } from "./query";
import { MAX_ALERT_TERM_LENGTH } from "./types";

test("cleanTerm trims, collapses spaces and cuts the length", () => {
  assert.equal(cleanTerm("  a \n  b\t c "), "a b c");
  assert.equal(cleanTerm(42), "");
  assert.equal(cleanTerm("x".repeat(500)).length, MAX_ALERT_TERM_LENGTH);
});

test("buildQuery for the three kinds", () => {
  assert.equal(buildQuery("brand", "La Roche-Posay"), '"La Roche-Posay"');
  assert.equal(buildQuery("brand", 'Brand "X"'), '"Brand X"');
  assert.equal(buildQuery("keyword", "ครีมกันแดด  ผิวมัน"), "ครีมกันแดด ผิวมัน");
  assert.equal(buildQuery("url", "https://www.example.com/path"), '"example.com" -site:example.com');
});

test("hostOfTerm accepts domains and urls only", () => {
  assert.equal(hostOfTerm("example.com"), "example.com");
  assert.equal(hostOfTerm("https://www.Example.com/path?x=1"), "example.com");
  assert.equal(hostOfTerm("shop.example.co.th"), "shop.example.co.th");
  assert.equal(hostOfTerm("ครีมกันแดด"), null);
  assert.equal(hostOfTerm("my brand"), null);
  assert.equal(hostOfTerm("localhost"), null);
  assert.equal(hostOfTerm("ftp://example.com"), null);
  assert.equal(hostOfTerm(""), null);
});

test("termKeyOf folds the text and uses the host for a url", () => {
  assert.equal(termKeyOf("brand", "  ACME  Care "), "acme care");
  assert.equal(termKeyOf("url", "https://www.example.com/a"), "example.com");
});

test("suggestTerms leaves out what is watched and never repeats", () => {
  const out = suggestTerms(
    {
      brandName: "Acme",
      brandAliases: ["acme", "แอคมี", "Acme Care"],
      keywords: ["k1", "K1", "k2", "k3", "k4", "k5", "k6", "k7", "k8", "k9", "k10", "k11", "k12"],
      linkUrls: ["https://www.example.com/a", "https://example.com/b", "https://shop.example.com/"],
    },
    [
      { kind: "brand", termKey: "acme care" },
      { kind: "keyword", termKey: "k2" },
    ],
  );
  assert.deepEqual(
    out.filter((s) => s.kind === "brand").map((s) => s.term),
    ["Acme", "แอคมี"],
  );
  const kw = out.filter((s) => s.kind === "keyword").map((s) => s.term);
  assert.equal(kw.length, 10);
  assert.ok(!kw.includes("k2"));
  assert.equal(kw[0], "k1");
  assert.deepEqual(
    out.filter((s) => s.kind === "url").map((s) => s.term),
    ["example.com", "shop.example.com"],
  );
  assert.equal(out.find((s) => s.term === "Acme")?.from, "ชื่อแบรนด์ของโปรเจกต์");
  assert.equal(out.find((s) => s.term === "แอคมี")?.from, "ชื่อเรียกอื่นของแบรนด์");
  assert.equal(out.find((s) => s.term === "k1")?.from, "Keyword ที่เคยค้นในโปรเจกต์");
  assert.equal(out.find((s) => s.term === "example.com")?.from, "เว็บไซต์ของโปรเจกต์");
});
