import assert from "node:assert/strict";
import { posterCharts, posterMarkup, posterNumbers, sourceNumbers } from "./poster";
import type { MarsReport } from "../types";

const src = (source: string, facts: object, empty = false) => ({ source, target: { id: "p", name: "P" }, empty, facts, tables: [], notes: [], data: {} });
const r = {
  id: "r", createdAt: "2026-12-01T00:00:00Z", request: "x", subject: "A & <B>", period: { label: "พฤศจิกายน 2026", compareLabel: "ตุลาคม 2026" },
  results: [
    src("gsc", { totals: { clicks: 1234, impressions: 50000, ctrPct: 2.468, avgPositionLowerIsBetter: 8.2 }, changePct: { clicks: -12.34, impressions: null } }),
    src("website-monitor", { uptimePct: 99.95, avgMs: 420, change: { uptimePctPoints: 0, avgMsPct: 5 } }),
    src("backlinks", { totals: { published: 3, spend: 12000 }, changePct: { published: 50, spend: 20 } }),
    src("articles", {}, true),
  ],
  analysis: null,
} as unknown as MarsReport;

const n = posterNumbers(r);
assert.equal(n.length, 6);
assert.deepEqual(n.map((x) => x.source), ["gsc", "gsc", "website-monitor", "website-monitor", "backlinks", "backlinks"]);
assert.deepEqual(n[0], { label: "คลิกจาก Google", value: "1,234", change: "-12.3%", tone: "bad", source: "gsc" });
assert.deepEqual([n[1].change, n[1].tone], ["", "neutral"]); // no earlier period: no change shown
assert.deepEqual([n[2].change, n[2].tone], ["เท่าเดิม", "neutral"]);
assert.equal(n[3].tone, "bad"); // a slower site is worse
assert.deepEqual([n[5].value, n[5].tone], ["12,000 บาท", "neutral"]); // more spend is neither good nor bad

// Visibility says the same as the first number when no answer only links to the site: one of them is enough
const radar = (vis: number) => sourceNumbers({ language: "en" }, src("brand-radar", { totals: { mentionRatePct: 10.7, citationRatePct: 0, visibilityPct: vis } }) as never).map((k) => k.label);
assert.ok(!radar(10.7).includes("Visibility") && radar(12).includes("Visibility"));

assert.deepEqual(posterCharts(r, ["gsc.buckets", "gsc.kpi-trend", "backlinks.spend", "website-monitor.response"]), ["gsc.kpi-trend", "website-monitor.response"]);
assert.deepEqual(posterCharts({ ...r, hidden: ["gsc.kpi-trend"] }, ["gsc.buckets", "gsc.kpi-trend"]), ["gsc.buckets"]);

const html = posterMarkup(r, []);
assert.ok(html.includes("A &amp; &lt;B&gt;") && !html.includes("<B>"));
assert.ok(!html.includes("ประเด็นสำคัญ")); // no analysis: no empty heading
const beside = posterMarkup(r, [{ dataUrl: "data:,", title: "T", text: { headline: "คลิก <ลดลง>", points: ["ก", "ข", "ค"] } }, { dataUrl: "data:,", title: "U" }]);
assert.ok(beside.includes("คลิก &lt;ลดลง&gt;") && beside.includes(">ข<") && !beside.includes(">ค<"));
assert.equal(beside.match(/<figure/g)!.length, 2);
// The MarsOS logo, top-right, once; none when it could not be read
assert.equal(posterMarkup(r, [], "data:image/png;base64,AAAA").split("data:image/png;base64,AAAA").length, 2);
assert.ok(!html.includes("data-logo"));
console.log("mars-report poster: ok");
