import test from "node:test";
import assert from "node:assert/strict";
import type { DesignLibraryCard } from "@/lib/website-builder/design-library-types";
import { mergeCards, needsConfirm, orderWithInUseFirst } from "./project-design-picker-logic";

const card = (id: string, name = id): DesignLibraryCard => ({ id, name } as DesignLibraryCard);
const ids = (l: DesignLibraryCard[]) => l.map((c) => c.id);

test("mergeCards appends and keeps first-seen order", () => {
  assert.deepEqual(ids(mergeCards([card("a"), card("b")], [card("c")])), ["a", "b", "c"]);
});

test("mergeCards drops duplicates, keeping the first copy", () => {
  const out = mergeCards([card("a", "first")], [card("a", "second"), card("b"), card("b")]);
  assert.deepEqual(ids(out), ["a", "b"]);
  assert.equal(out[0].name, "first");
});

test("mergeCards handles empty lists and does not mutate", () => {
  assert.deepEqual(mergeCards([], []), []);
  const prev = [card("a")];
  assert.deepEqual(ids(mergeCards(prev, [])), ["a"]);
  assert.deepEqual(ids(mergeCards([], prev)), ["a"]);
  assert.equal(prev.length, 1);
});

test("mergeCards removes duplicates inside prev", () => {
  assert.deepEqual(ids(mergeCards([card("a"), card("a")], [])), ["a"]);
});

test("orderWithInUseFirst moves the used card first", () => {
  assert.deepEqual(ids(orderWithInUseFirst([card("a"), card("b"), card("c")], "b")), ["b", "a", "c"]);
});

test("orderWithInUseFirst leaves order when null, missing or already first", () => {
  const list = [card("a"), card("b")];
  assert.deepEqual(ids(orderWithInUseFirst(list, null)), ["a", "b"]);
  assert.deepEqual(ids(orderWithInUseFirst(list, "zzz")), ["a", "b"]);
  assert.deepEqual(ids(orderWithInUseFirst(list, "a")), ["a", "b"]);
  assert.deepEqual(orderWithInUseFirst([], "a"), []);
});

test("needsConfirm", () => {
  assert.equal(needsConfirm({ libraryId: null, hasDesign: false }, 0), false);
  assert.equal(needsConfirm({ libraryId: null, hasDesign: false }, 3), true);
  assert.equal(needsConfirm({ libraryId: "x", hasDesign: true }, 0), true);
  assert.equal(needsConfirm({ libraryId: null, hasDesign: true }, 0), true);
  assert.equal(needsConfirm({ libraryId: "x", hasDesign: false }, 0), true);
});
