import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanAliases, cleanCompetitors } from "./clean";
import { MAX_COMPETITORS } from "./types";

test("cleanCompetitors trims, drops empty names and de-duplicates case-insensitively", () => {
  assert.deepEqual(
    cleanCompetitors([{ name: "  Anessa ", aliases: [" อเนสซ่า ", "anessa", "", "อเนสซ่า", "ANESSA"] }, { name: "ANESSA" }, { name: "   " }, { aliases: ["x"] }, "Biore", "biore", null, 42]),
    [
      { name: "Anessa", aliases: ["อเนสซ่า"] },
      { name: "Biore", aliases: [] },
    ],
  );
});

test("cleanCompetitors caps the list, the name, and the aliases", () => {
  const many = Array.from({ length: MAX_COMPETITORS + 10 }, (_, i) => ({ name: "c" + i }));
  assert.equal(cleanCompetitors(many).length, MAX_COMPETITORS);
  const one = cleanCompetitors([{ name: "n".repeat(300), aliases: Array.from({ length: 30 }, (_, i) => "a" + i) }])[0];
  assert.equal(one.name.length, 100);
  assert.equal(one.aliases.length, 10);
  assert.equal(cleanCompetitors([{ name: "x", aliases: ["y".repeat(300)] }])[0].aliases[0].length, 100);
});

test("cleanCompetitors accepts junk", () => {
  for (const v of [undefined, null, "x", 5, {}]) assert.deepEqual(cleanCompetitors(v), []);
  assert.deepEqual(cleanCompetitors([{ name: "A", aliases: "nope" }]), [{ name: "A", aliases: [] }]);
  assert.deepEqual(cleanCompetitors([{ name: "A", aliases: [1, null, {}, "b"] }]), [{ name: "A", aliases: ["b"] }]);
});

test("cleanAliases trims, de-duplicates case-insensitively and caps", () => {
  assert.deepEqual(cleanAliases([" a ", "A", "b", "", 3]), ["a", "b"]);
  assert.equal(cleanAliases(Array.from({ length: 30 }, (_, i) => "n" + i)).length, 10);
  assert.deepEqual(cleanAliases("x"), []);
  assert.deepEqual(cleanAliases(undefined), []);
});
