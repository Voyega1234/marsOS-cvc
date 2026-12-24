import { test } from "node:test";
import assert from "node:assert/strict";
import type { Lead } from "@prisma/client";
import { PLATFORMS } from "./platforms";

const canMatch = (id: string) => PLATFORMS.find((p) => p.id === id)?.canMatch;
const lead = (over: Partial<Lead> = {}) => ({ gclid: null, twclid: null, ...over }) as Lead;

test("Google Ads and X take only leads that carry their click id", () => {
  const google = PLATFORMS.find((p) => p.connectionType === "GOOGLE_ADS")?.canMatch;
  const x = PLATFORMS.find((p) => p.connectionType === "X_ADS")?.canMatch;
  assert.ok(google && x);
  assert.equal(google(lead()), false);
  assert.equal(google(lead({ gclid: "g1" })), true);
  assert.equal(google(lead(), { gbraid: "b1" } as Parameters<typeof google>[1]), true);
  assert.equal(x(lead({ gclid: "g1" })), false);
  assert.equal(x(lead({ twclid: "t1" })), true);
});

test("platforms that match customers in other ways are not limited", () => {
  assert.equal(canMatch("snapchat"), undefined);
  assert.equal(PLATFORMS.find((p) => p.connectionType === "GA4")?.canMatch, undefined);
});
