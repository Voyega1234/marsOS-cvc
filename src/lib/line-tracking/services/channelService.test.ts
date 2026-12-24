import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyChannel, type ClassifyInput } from "./channelService";

const group = (input: ClassifyInput) => classifyChannel(input).channelGroup;

test("a paid medium from a social network is Paid Social", () => {
  for (const source of ["facebook", "fb", "instagram", "ig", "meta", "tiktok", "twitter", "x", "snapchat", "line", "linkedin", "pinterest"]) {
    for (const medium of ["cpc", "ppc", "paid"]) {
      assert.equal(group({ source, medium }), "Paid Social", `${source} / ${medium}`);
    }
  }
});

test("a paid medium from a search source stays Paid Search", () => {
  assert.equal(group({ source: "google", medium: "cpc" }), "Paid Search");
  assert.equal(group({ source: "bing", medium: "ppc" }), "Paid Search");
  assert.equal(group({ medium: "paid" }), "Paid Search");
});

test("Google and Microsoft click ids still mean Paid Search", () => {
  for (const id of ["gclid", "msclkid", "gbraid", "wbraid"] as const) {
    assert.equal(group({ source: "facebook", medium: "cpc", [id]: "click-1234" }), "Paid Search", id);
  }
});

test("a LINE ads click id is Paid Social", () => {
  assert.equal(group({ lineClickId: "line-1234" }), "Paid Social");
});

test("fbclid on an unpaid medium is Organic Social", () => {
  for (const medium of ["organic", "social", "referral"]) {
    assert.equal(group({ source: "facebook", medium, fbclid: "fb-1234" }), "Organic Social", medium);
  }
});

test("a bare fbclid, a paid medium or another ad id stays Paid Social", () => {
  assert.equal(group({ fbclid: "fb-1234" }), "Paid Social");
  assert.equal(group({ source: "facebook", medium: "paid_social", fbclid: "fb-1234" }), "Paid Social");
  assert.equal(group({ medium: "social", fbclid: "fb-1234", ttclid: "tt-1234" }), "Paid Social");
});
