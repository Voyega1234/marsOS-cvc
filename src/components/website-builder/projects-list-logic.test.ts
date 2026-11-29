import test from "node:test";
import assert from "node:assert/strict";
import { filterProjects, pageTiles, sortProjects, statusCounts, tileText } from "./projects-list-logic";
import type { PagePreview, ProjectListItem } from "../../lib/website-builder/types";

function item(over: Partial<ProjectListItem> = {}): ProjectListItem {
  return {
    id: "p1", customerId: "c1", customerName: "Acme", name: "Alpha", status: "DRAFT", language: "th",
    siteType: "company", brief: null, revision: 0, locked: false, activeVariantId: null,
    previewConnectionId: null, destinationConnectionId: null,
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
    pageCount: 0, pageVersionCount: 0, pagePreviews: [],
    ...over,
  };
}

const all = { q: "", status: "ALL" as const, customerId: "ALL" };

test("filterProjects: no filters returns everything", () => {
  const list = [item({ id: "a" }), item({ id: "b" })];
  assert.equal(filterProjects(list, all).length, 2);
});

test("filterProjects: matches name, customer name and brief, case-insensitive and trimmed", () => {
  const list = [
    item({ id: "a", name: "Coffee Shop" }),
    item({ id: "b", customerName: "Bean Co" }),
    item({ id: "c", brief: "Sells COFFEE beans" }),
    item({ id: "d", name: "Other", brief: null }),
  ];
  assert.deepEqual(filterProjects(list, { ...all, q: "  coffee " }).map((p) => p.id), ["a", "c"]);
  assert.deepEqual(filterProjects(list, { ...all, q: "bean" }).map((p) => p.id), ["b", "c"]);
});

test("filterProjects: status and customer filters combine", () => {
  const list = [
    item({ id: "a", status: "APPROVED", customerId: "c1" }),
    item({ id: "b", status: "APPROVED", customerId: "c2" }),
    item({ id: "c", status: "DRAFT", customerId: "c1" }),
  ];
  assert.deepEqual(filterProjects(list, { ...all, status: "APPROVED" }).map((p) => p.id), ["a", "b"]);
  assert.deepEqual(filterProjects(list, { ...all, status: "APPROVED", customerId: "c2" }).map((p) => p.id), ["b"]);
});

test("sortProjects: recent = updatedAt desc, input not mutated", () => {
  const list = [
    item({ id: "old", updatedAt: "2026-01-01T00:00:00.000Z" }),
    item({ id: "new", updatedAt: "2026-03-01T00:00:00.000Z" }),
  ];
  assert.deepEqual(sortProjects(list, "recent").map((p) => p.id), ["new", "old"]);
  assert.deepEqual(list.map((p) => p.id), ["old", "new"]);
});

test("sortProjects: pages desc, ties by updatedAt desc", () => {
  const list = [
    item({ id: "a", pageCount: 2, updatedAt: "2026-01-01T00:00:00.000Z" }),
    item({ id: "b", pageCount: 5, updatedAt: "2026-01-01T00:00:00.000Z" }),
    item({ id: "c", pageCount: 2, updatedAt: "2026-02-01T00:00:00.000Z" }),
  ];
  assert.deepEqual(sortProjects(list, "pages").map((p) => p.id), ["b", "c", "a"]);
});

test("sortProjects: name uses Thai-aware localeCompare", () => {
  const list = [item({ id: "z", name: "ข" }), item({ id: "a", name: "ก" }), item({ id: "m", name: "Beta" })];
  assert.deepEqual(sortProjects(list, "name").map((p) => p.name), [...["ก", "ข", "Beta"]].sort((x, y) => x.localeCompare(y, "th")));
});

test("statusCounts: only statuses with projects, in status order", () => {
  const list = [item({ status: "APPROVED" }), item({ status: "DRAFT" }), item({ status: "APPROVED" })];
  const c = statusCounts(list);
  assert.deepEqual(c.map((x) => x.status).sort(), ["APPROVED", "DRAFT"]);
  assert.equal(c.find((x) => x.status === "APPROVED")?.count, 2);
  assert.equal(c.find((x) => x.status === "DRAFT")?.count, 1);
  assert.deepEqual(statusCounts([]), []);
});

const prev = (n: number): PagePreview[] =>
  Array.from({ length: n }, (_, i) => ({ id: `pg${i}`, title: `Page ${i}`, isHome: i === 0 }));

test("pageTiles: empty project has no tiles", () => {
  assert.deepEqual(pageTiles([], 0), []);
});

test("pageTiles: fewer pages than max shows each page", () => {
  const t = pageTiles(prev(3), 3);
  assert.equal(t.length, 3);
  assert.ok(t.every((x) => x.kind === "page"));
});

test("pageTiles: exactly max pages has no +N tile", () => {
  const t = pageTiles(prev(5), 5);
  assert.equal(t.length, 5);
  assert.ok(t.every((x) => x.kind === "page"));
});

test("pageTiles: more pages than max ends with +N covering the rest", () => {
  const t = pageTiles(prev(5), 8);
  assert.equal(t.length, 5);
  assert.equal(t.filter((x) => x.kind === "page").length, 4);
  assert.deepEqual(t[4], { kind: "more", count: 4 });
});

test("tileText: first two characters, Thai safe", () => {
  assert.equal(tileText("about us"), "AB");
  assert.equal(tileText("  หน้าแรก"), "หน");
  assert.equal(tileText(""), "");
});
