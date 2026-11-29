/** Run: npx tsx src/lib/website-builder/ai/parse.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import {
  parseJsonObject, validateChatEdits, validateCompanyAnalysis, validateCopyList, validateCritique, validateDesignDirection, validateSeoMeta,
} from "./parse";

test("parseJsonObject: bare object and fenced block are accepted", () => {
  const a = parseJsonObject('  {"a": 1}  ');
  assert.ok(a.ok && a.value.a === 1);
  const b = parseJsonObject('```json\n{"a": 2}\n```');
  assert.ok(b.ok && b.value.a === 2);
  const c = parseJsonObject('```\n{"a": 3}\n```');
  assert.ok(c.ok && c.value.a === 3);
});

test("parseJsonObject: prose, arrays, empty, broken JSON and loose fences are rejected", () => {
  for (const bad of ["", "   ", "Sure! {\"a\":1}", '{"a":1} thanks', "[1,2]", '{"a":', "```json\n{\"a\":1}", 'text ```json\n{"a":1}\n```', "null", '"x"']) {
    assert.equal(parseJsonObject(bad).ok, false, `should reject: ${bad}`);
  }
});

test("validateCompanyAnalysis: keeps strings, drops non-strings and bad colours, caps lengths, drops unknown keys", () => {
  const r = validateCompanyAnalysis({
    businessSummary: "A bakery in Chiang Mai that bakes sourdough daily.",
    services: ["Bread", 5, "  Cakes  ", "Bread", null],
    targetAudience: 42,
    toneOfVoice: "x".repeat(900),
    sellingPoints: "not a list",
    brandColors: [{ name: "Brown", value: "#aa5500" }, { name: "Bad", value: "red" }, { name: "Bad2", value: "javascript:1" }],
    brandFonts: ["Kanit"],
    logoAssetId: "should-be-dropped",
    password: "nope",
    unknown: ["opening hours", 7],
  });
  assert.ok(r.ok);
  if (!r.ok) return;
  const v = r.value as unknown as Record<string, unknown>;
  assert.deepEqual(r.value.services, ["Bread", "Cakes"]);
  assert.equal(r.value.targetAudience, undefined);
  assert.equal((r.value.toneOfVoice ?? "").length, 300);
  assert.equal(r.value.sellingPoints, undefined);
  assert.deepEqual(r.value.brandColors, [{ name: "Brown", value: "#AA5500" }]);
  assert.deepEqual(r.value.unknown, ["opening hours"]);
  assert.equal(v.logoAssetId, undefined);
  assert.equal(v.password, undefined);
});

test("validateDesignDirection: only candidate ids, max 3, fonts from the list, colours validated", () => {
  const ids = new Set(["a", "b", "c", "d"]);
  const r = validateDesignDirection(
    {
      picks: [
        { libraryId: "zzz", reason: "not a candidate" },
        { libraryId: "a", reason: "fits", overrides: { headingFont: "Inter", bodyFont: "Comic Sans", colors: { accent: "#ff0000", text: "red", bogus: "#000000" } } },
        { libraryId: "a", reason: "duplicate" },
        { libraryId: "b", reason: "ok" },
        { libraryId: "c", reason: "ok" },
        { libraryId: "d", reason: "fourth" },
      ],
    },
    ids,
  );
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual(r.value.map((p) => p.libraryId), ["a", "b", "c"]);
  assert.deepEqual(r.value[0]?.overrides, { headingFont: "Inter", colors: { accent: "#FF0000" } });
  assert.equal(validateDesignDirection({ nothing: true }, ids).ok, false);
});

test("validateCopyList: shape only", () => {
  const r = validateCopyList({ updates: [{ nodeId: "2b7d4f1", field: "text", text: "Hi" }, { nodeId: 1 }, "x"] });
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.value.length, 1);
    assert.equal(r.dropped.length, 2);
  }
  assert.equal(validateCopyList({}).ok, false);
});

test("validateCritique: score clamped, findings checked, node ids verified, max 30", () => {
  const ids = new Set(["2b7d4f1"]);
  const many = Array.from({ length: 50 }, (_, i) => ({ severity: "low", area: "copy", message: `m${i}`, suggestion: "s" }));
  const head: unknown[] = [
    { nodeId: "2b7d4f1", severity: "high", area: "seo", message: "m", suggestion: "s" },
    { nodeId: "ffffff0", severity: "low", area: "copy", message: "ghost", suggestion: "" },
    { severity: "urgent", area: "copy", message: "x" },
    { severity: "low", area: "weird", message: "x" },
  ];
  const r = validateCritique({ score: 140.4, findings: head.concat(many) }, ids);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.value.score, 100);
  assert.equal(r.value.findings.length, 30);
  assert.equal(r.value.findings[0]?.nodeId, "2b7d4f1");
  assert.equal(r.value.findings[1]?.nodeId, undefined);
  assert.equal(validateCritique({ score: "high" }, ids).ok, false);
  const low = validateCritique({ score: -5, findings: [] }, ids);
  assert.ok(low.ok && low.value.score === 0);
});

test("validateSeoMeta: caps 60/155/60, strips angle brackets, requires title and description", () => {
  const r = validateSeoMeta({ title: "T".repeat(100), metadesc: `<b>${"d".repeat(300)}</b>`, focuskw: "k".repeat(90), extra: 1 });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.value.title.length, 60);
  assert.equal(r.value.metadesc.length, 155);
  assert.ok(!/[<>]/.test(r.value.metadesc));
  assert.equal(r.value.focuskw.length, 60);
  assert.equal(validateSeoMeta({ title: "", metadesc: "x" }).ok, false);
});

test("validateChatEdits: unknown kinds dropped, more than 40 edits fails the answer", () => {
  const r = validateChatEdits({
    summary: "s",
    edits: [
      { kind: "setText", nodeId: "2b7d4f1", field: "text", text: "Hello" },
      { kind: "runScript", code: "alert(1)" },
      { kind: "setStyle", nodeId: "2b7d4f1", field: "color" },
      { kind: "delete", nodeId: "2b7d4f1" },
      "nonsense",
    ],
  });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual(r.value.edits.map((e) => e.kind), ["setText", "delete"]);
  assert.equal(r.dropped.length, 3);

  const many = validateChatEdits({ summary: "x", edits: Array.from({ length: 500 }, () => ({ kind: "delete", nodeId: "2b7d4f1" })) });
  assert.equal(many.ok, false);
  const exactly = validateChatEdits({ summary: "x", edits: Array.from({ length: 40 }, () => ({ kind: "delete", nodeId: "2b7d4f1" })) });
  assert.equal(exactly.ok, true);
  assert.equal(validateChatEdits({ summary: "x", edits: "all" }).ok, false);
});
