/** Run: npx tsx src/lib/mars-report/plan.test.ts */
import assert from "node:assert/strict";
import { buildPlan, projectOptions, wantsReport, withProject, type PreviousReport } from "./plan";
import type { SourceTargets } from "./types";

const today = "2026-12-21";
const lists: SourceTargets[] = [
  { source: "brand-radar", targets: [{ id: "b1", name: "Example Shop", domain: "example-shop.com" }, { id: "b2", name: "Other Brand", domain: "other.example" }] },
  { source: "gsc", targets: [{ id: "g1", name: "www.example-shop.com", domain: "www.example-shop.com" }, { id: "g2", name: "other.example", domain: "other.example" }] },
  { source: "articles", targets: [{ id: "a1", name: "Example Shop" }, { id: "a2", name: "Example Clinic" }] },
  { source: "backlinks", targets: [] },
  { source: "line-tracking", targets: [{ id: "l1", name: "Something" }] },
];
const plan = (text: string, chips: SourceTargets["source"][] = [], previous?: PreviousReport) => buildPlan({ text, chips, lists, previous, today });
const shape = (p: ReturnType<typeof plan>) => ({ t: p.tasks.map((x) => x.target.id), o: p.open.map((x) => x.source) });

// No source chosen: every source that knows the project
let p = plan("ทำรายงานเดือนพฤศจิกายน ของโปรเจค Example Shop");
assert.deepEqual(shape(p), { t: ["b1", "g1", "a1"], o: [] });
assert.equal(p.period.from, "2026-11-01");
assert.equal(p.explicitPeriod, true);
assert.equal(p.needProject, false);

// Chosen sources only, chip and "@" together; a chosen source without the project is asked
p = plan("@Brand Radar ทำรายงานเดือนที่แล้ว ของ Example Shop", ["line-tracking"]);
assert.deepEqual(shape(p), { t: ["b1"], o: ["line-tracking"] });
assert.deepEqual(p.picked, ["brand-radar", "line-tracking"]);

// A chosen source with nothing in it is reported, not silently dropped
p = plan("รายงาน Example Shop", ["backlinks", "gsc"]);
assert.deepEqual(shape(p), { t: ["g1"], o: [] });
assert.equal(p.explicitPeriod, false);
assert.deepEqual(p.skipped.map((s) => s.source), ["backlinks"]);

// No project named
p = plan("ทำรายงานเดือนนี้", ["brand-radar"]);
assert.equal(p.needProject, true);
assert.deepEqual(projectOptions(lists, ["brand-radar", "articles"]).map((x) => x.name), ["Example Clinic", "Example Shop", "Other Brand"]);
assert.deepEqual(shape(withProject(p, projectOptions(lists, ["brand-radar"])[0], lists)), { t: ["b1"], o: [] });
assert.equal(plan("ทำรายงาน", ["backlinks"]).needProject, false, "nothing to choose from");

// Continue with the project of the report above
const prev: PreviousReport = {
  tasks: [{ source: "brand-radar", target: lists[0].targets[0] }],
  period: plan("เดือนพฤศจิกายน").period,
  subject: "Example Shop",
};
p = plan("ทำรายงานเดือนตุลาคมด้วย", [], prev);
assert.deepEqual(shape(p), { t: ["b1"], o: [] });
assert.equal(wantsReport("ทำรายงานเดือนตุลาคมด้วย", p, prev), true);
p = plan("เพิ่ม @Search Console", ["brand-radar"], prev);
assert.deepEqual(shape(p), { t: ["b1", "g1"], o: [] });
assert.equal(wantsReport("เพิ่ม @Search Console", p, prev), true);
for (const q of ["ทำไมคะแนนลดลง", "สรุปสั้น ๆ ให้ผู้บริหาร", "เดือนตุลาคมเป็นยังไง"]) assert.equal(wantsReport(q, plan(q, ["brand-radar"], prev), prev), false, q);
const other = "ขอรายงานของ Other Brand";
assert.equal(wantsReport(other, plan(other, ["brand-radar"], prev), prev), true);
assert.equal(wantsReport("ทำไมลดลง", plan("ทำไมลดลง"), null), true);
console.log("plan: ok");
