/** Run: npx tsx --test src/lib/local-seo/settings.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_BUDGET_THB, DEFAULT_GRID_SIZE, DEFAULT_RADIUS_KM, GRID_SIZES, RADIUS_OPTIONS_KM } from "./config";

// settings.ts imports @/lib/prisma (a PrismaClient is built lazily, nothing connects). Only pure functions are used.
import { defaultSettings, normalizeSettings } from "./settings";

test("defaultSettings", () => {
  const d = defaultSettings();
  assert.equal(d.defaultGridSize, DEFAULT_GRID_SIZE);
  assert.equal(d.defaultRadiusKm, DEFAULT_RADIUS_KM);
  assert.equal(d.defaultMode, "queue");
  assert.ok(d.monthlyBudgetUsd > 0 && Number.isFinite(d.monthlyBudgetUsd));
  assert.ok(DEFAULT_BUDGET_THB > 0);
  assert.ok((GRID_SIZES as readonly number[]).includes(d.defaultGridSize));
  assert.ok((RADIUS_OPTIONS_KM as readonly number[]).includes(d.defaultRadiusKm));
  assert.deepEqual(defaultSettings(), d);
});

test("normalizeSettings keeps valid values", () => {
  const n = normalizeSettings({ monthlyBudgetUsd: 25.5, defaultGridSize: 13, defaultRadiusKm: 5, defaultMode: "live" });
  assert.deepEqual(n, { monthlyBudgetUsd: 25.5, defaultGridSize: 13, defaultRadiusKm: 5, defaultMode: "live" });
  for (const g of GRID_SIZES) assert.equal(normalizeSettings({ defaultGridSize: g }).defaultGridSize, g);
  for (const r of RADIUS_OPTIONS_KM) assert.equal(normalizeSettings({ defaultRadiusKm: r }).defaultRadiusKm, r);
});

test("normalizeSettings clamps the budget to 0..10000", () => {
  assert.equal(normalizeSettings({ monthlyBudgetUsd: -5 }).monthlyBudgetUsd, 0);
  assert.equal(normalizeSettings({ monthlyBudgetUsd: 0 }).monthlyBudgetUsd, 0);
  assert.equal(normalizeSettings({ monthlyBudgetUsd: 10_000 }).monthlyBudgetUsd, 10_000);
  assert.equal(normalizeSettings({ monthlyBudgetUsd: 1e9 }).monthlyBudgetUsd, 10_000);
  assert.equal(normalizeSettings({ monthlyBudgetUsd: 1.234567 }).monthlyBudgetUsd, 1.2346);
});

test("normalizeSettings: a non-finite or non-numeric budget falls back to the base", () => {
  const base = { monthlyBudgetUsd: 42, defaultGridSize: 7, defaultRadiusKm: 3, defaultMode: "live" as const };
  for (const bad of [NaN, Infinity, -Infinity, "20", null, undefined, {}]) {
    assert.equal(normalizeSettings({ monthlyBudgetUsd: bad }, base).monthlyBudgetUsd, 42);
  }
});

test("normalizeSettings: invalid grid size / radius / mode fall back to the base", () => {
  const base = { monthlyBudgetUsd: 42, defaultGridSize: 7, defaultRadiusKm: 3, defaultMode: "live" as const };
  const n = normalizeSettings({ defaultGridSize: 8, defaultRadiusKm: 4, defaultMode: "turbo" }, base);
  assert.deepEqual(n, base);
  assert.equal(normalizeSettings({ defaultGridSize: "9" }, base).defaultGridSize, 7);
  assert.equal(normalizeSettings({ defaultRadiusKm: "2" }, base).defaultRadiusKm, 3);
  assert.equal(normalizeSettings({ defaultMode: null }, base).defaultMode, "live");
  // without an explicit base, the defaults are the fallback
  const d = defaultSettings();
  const m = normalizeSettings({ defaultGridSize: 99, defaultRadiusKm: 99, defaultMode: "x" });
  assert.equal(m.defaultGridSize, d.defaultGridSize);
  assert.equal(m.defaultRadiusKm, d.defaultRadiusKm);
  assert.equal(m.defaultMode, d.defaultMode);
});

test("normalizeSettings: non-object input gives the base", () => {
  const d = defaultSettings();
  for (const raw of [null, undefined, "x", 5, true]) assert.deepEqual(normalizeSettings(raw), d);
  assert.deepEqual(normalizeSettings([]), d);
});

test("normalizeSettings: the base budget is clamped too", () => {
  const base = { monthlyBudgetUsd: 50_000, defaultGridSize: 9, defaultRadiusKm: 2, defaultMode: "queue" as const };
  assert.equal(normalizeSettings({}, base).monthlyBudgetUsd, 10_000);
});
