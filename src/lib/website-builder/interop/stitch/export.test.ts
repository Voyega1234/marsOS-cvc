/** Run: npx tsx src/lib/website-builder/interop/stitch/export.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { parseDesignMd } from "../../design-md";
import { EXAMPLE_DESIGN_SYSTEM } from "../../elementor/fixtures";
import { EXAMPLE_TREE } from "../../tree/fixtures/example-tree";
import { exportToStitch } from "./export";
import { diffStitchDesignMd } from "./import-design-md";

const opts = { projectName: "Acme Bakery", pageTitle: "Home", language: "th" as const };
const out = exportToStitch(EXAMPLE_TREE, EXAMPLE_DESIGN_SYSTEM, opts);

test("deterministic: same input gives identical output", () => {
  assert.deepEqual(exportToStitch(EXAMPLE_TREE, EXAMPLE_DESIGN_SYSTEM, opts), out);
  assert.equal(out.format, "marsos.stitch-handoff");
  assert.equal(out.version, 1);
});

test("DESIGN.md has the six sections and parses with parseDesignMd", () => {
  for (const h of ["## Overview", "## Tokens — Colors", "## Tokens — Typography", "## Tokens — Spacing & Shapes", "## Components", "## Do / Don't"]) {
    assert.ok(out.designMd.includes(h), h);
  }
  const t = parseDesignMd(out.designMd);
  assert.equal(t.title, "Acme Bakery");
  assert.equal(t.theme, "light");
  assert.equal(t.colors.length, Object.keys(EXAMPLE_DESIGN_SYSTEM.colors).length);
  assert.ok(t.colors.some((c) => c.value === "#e4572e"));
  assert.ok(t.fonts.some((f) => f.family === "Kanit"));
  assert.equal(t.typeScale.length, Object.keys(EXAMPLE_DESIGN_SYSTEM.typography).length);
  assert.equal(t.spacing.length, 2);
  assert.equal(t.sectionGap, "96px");
});

test("prompt lists headings and texts in order, buttons with labels, no ids, flex-only", () => {
  const p = out.prompt;
  const h = p.indexOf("เว็บไซต์ที่ลูกค้าแก้เองได้");
  const t = p.indexOf("ออกแบบ สร้าง และส่งมอบ");
  const b = p.indexOf('Button labelled "ติดต่อเรา"');
  assert.ok(h > 0 && t > h && b > t);
  assert.ok(p.includes("Heading (H1)"));
  assert.ok(/flex-only/i.test(p) && /no absolute/i.test(p));
  for (const item of out.outline) assert.ok(!p.includes(item.id), `id leaked: ${item.id}`);
  assert.ok(!/https?:\/\//.test(p));
});

test("outline follows document order with ids, types and text", () => {
  assert.equal(out.outline[0]?.id, EXAMPLE_TREE.roots[0]);
  assert.ok(out.outline.some((o) => o.type === "heading" && o.text === "เว็บไซต์ที่ลูกค้าแก้เองได้"));
  assert.ok(out.outline.every((o) => /^[0-9a-f]{7}$/.test(o.id)));
});

test("diffStitchDesignMd: round trip is unchanged; edits become reviewable changes; nothing applied", () => {
  const same = diffStitchDesignMd(EXAMPLE_DESIGN_SYSTEM, out.designMd);
  assert.equal(same.recognised, true);
  assert.deepEqual(same.changes, []);
  assert.ok(same.unchanged > 0);

  const edited = out.designMd.replace("`#E4572E`", "`#112233`").replace("| 56px |", "| 60px |");
  const before = JSON.stringify(EXAMPLE_DESIGN_SYSTEM);
  const d = diffStitchDesignMd(EXAMPLE_DESIGN_SYSTEM, edited);
  assert.equal(JSON.stringify(EXAMPLE_DESIGN_SYSTEM), before);
  const c = d.changes.find((x) => x.tokenId === "color.accent");
  assert.equal(c?.before, "#E4572E");
  assert.equal(c?.after, "#112233");
  const t = d.changes.find((x) => x.tokenId === "type.h1" && x.field === "fontSize");
  assert.equal(t?.before, "56px");
  assert.equal(t?.after, "60px");
});

test("diffStitchDesignMd: unknown colours are 'added' with null token; junk and injection are safe", () => {
  const md = "# X — Style Reference\n\n## Tokens — Colors\n\n| Name | Value | Token | Role |\n|---|---|---|---|\n| Mint | `#00FFAA` | `--color-mint` | x |\n| Bad | `#fff; background:url(x)` | `--color-bad` | y |\n";
  const d = diffStitchDesignMd(EXAMPLE_DESIGN_SYSTEM, md);
  assert.deepEqual(d.changes.map((x) => [x.tokenId, x.status, x.after]), [[null, "added", "#00FFAA"]]);
  assert.equal(diffStitchDesignMd(EXAMPLE_DESIGN_SYSTEM, "").recognised, false);
  assert.doesNotThrow(() => diffStitchDesignMd(EXAMPLE_DESIGN_SYSTEM, "| | |\n## Tokens — Colors\n|"));
});
