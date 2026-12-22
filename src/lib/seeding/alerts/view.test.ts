import { test } from "node:test";
import assert from "node:assert/strict";
import type { Platform } from "../types";
import { alertPlatform, alertPlatformCounts, alertPriority, matchesPlatforms, sortAlertItems } from "./view";

interface Row {
  id: string;
  platform: string;
  firstSeenAt: string;
  answerable: boolean;
  brandHit: boolean;
  names: string[];
}

function row(over: Partial<Row> = {}): Row {
  return { id: "i1", platform: "web", firstSeenAt: "2026-12-22T03:00:00.000Z", answerable: false, brandHit: false, names: [], ...over };
}

const noPost = () => undefined;

test("alertPlatform keeps a known platform and turns anything else into web", () => {
  assert.equal(alertPlatform("facebook"), "facebook");
  assert.equal(alertPlatform("lemon8"), "lemon8");
  assert.equal(alertPlatform("web"), "web");
  assert.equal(alertPlatform("linkedin"), "web");
  assert.equal(alertPlatform(""), "web");
});

test("alertPlatformCounts counts unknown platforms as web", () => {
  const counts = alertPlatformCounts([row({ platform: "facebook" }), row({ platform: "facebook" }), row({ platform: "web" }), row({ platform: "blog" })]);
  assert.equal(counts.get("facebook"), 2);
  assert.equal(counts.get("web"), 2);
  assert.equal(counts.get("tiktok"), undefined);
});

test("matchesPlatforms: nothing chosen shows everything, a choice shows only its platforms", () => {
  const none = new Set<Platform>();
  const social = new Set<Platform>(["facebook", "instagram"]);
  assert.equal(matchesPlatforms(row({ platform: "web" }), none), true);
  assert.equal(matchesPlatforms(row({ platform: "facebook" }), social), true);
  assert.equal(matchesPlatforms(row({ platform: "web" }), social), false);
  assert.equal(matchesPlatforms(row({ platform: "unknown" }), new Set<Platform>(["web"])), true);
});

test("alertPriority adds up what the alert knows and says why", () => {
  assert.deepEqual(alertPriority(row()), { score: 0, reasons: [] });
  assert.deepEqual(alertPriority(row({ answerable: true })), { score: 40, reasons: ["ตอบ comment ได้"] });
  assert.deepEqual(alertPriority(row({ brandHit: true, names: ["แบรนด์เรา"] })), { score: 25, reasons: ["เอ่ยถึงแบรนด์"] });
  assert.deepEqual(alertPriority(row({ names: ["คู่แข่ง"] })), { score: 15, reasons: ["มีชื่อคู่แข่ง"] });
  assert.deepEqual(
    alertPriority(row({ answerable: true, brandHit: true, names: ["แบรนด์เรา", "คู่แข่ง"] }), { answerable: true, score: 80 }),
    { score: 96, reasons: ["ตอบ comment ได้", "เอ่ยถึงแบรนด์", "มีชื่อคู่แข่ง", "คะแนน Seeding 80"] },
  );
});

test("alertPriority ignores the Seeding score of a page that cannot be answered", () => {
  assert.deepEqual(alertPriority(row(), { answerable: false, score: 90 }), { score: 0, reasons: [] });
  assert.equal(alertPriority(row({ answerable: true }), { answerable: true, score: 0 }).score, 40);
  assert.equal(alertPriority(row({ answerable: true }), { answerable: true, score: 100 }).score, 60);
});

test("sortAlertItems: newest, oldest, and recommended with the newest first among equals", () => {
  const a = row({ id: "a", firstSeenAt: "2026-12-20T03:00:00.000Z" });
  const b = row({ id: "b", firstSeenAt: "2026-12-22T03:00:00.000Z", answerable: true });
  const c = row({ id: "c", firstSeenAt: "2026-12-21T03:00:00.000Z", answerable: true, brandHit: true, names: ["แบรนด์เรา"] });
  const d = row({ id: "d", firstSeenAt: "2026-12-19T03:00:00.000Z", answerable: true });
  const list = [a, b, c, d];

  assert.deepEqual(sortAlertItems(list, "newest", noPost).map((r) => r.id), ["b", "c", "a", "d"]);
  assert.deepEqual(sortAlertItems(list, "oldest", noPost).map((r) => r.id), ["d", "a", "c", "b"]);
  assert.deepEqual(sortAlertItems(list, "recommended", noPost).map((r) => r.id), ["c", "b", "d", "a"]);
  // The Seeding score of a page moves it up.
  const withPost = (r: Row) => (r.id === "d" ? { answerable: true, score: 100 } : undefined);
  assert.deepEqual(sortAlertItems(list, "recommended", withPost).map((r) => r.id), ["c", "d", "b", "a"]);
  // The input stays as it was.
  assert.deepEqual(list.map((r) => r.id), ["a", "b", "c", "d"]);
});

test("sortAlertItems puts a broken date last when newest first and never throws", () => {
  const bad = row({ id: "bad", firstSeenAt: "not a date" });
  const ok = row({ id: "ok" });
  assert.deepEqual(sortAlertItems([bad, ok], "newest", noPost).map((r) => r.id), ["ok", "bad"]);
});
