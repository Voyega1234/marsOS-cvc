/** Run: npx tsx src/lib/mars-report/export/pages.test.ts */
import assert from "node:assert/strict";
import { fixtureReport } from "../fixture";
import { countryName } from "../countries";
import { lineChart } from "./charts";
import { pagesMarkup } from "./pages";
import { sourceNumbers } from "./poster";

const pages = (html: string) => html.match(/data-page/g)?.length ?? 0;

const thai = pagesMarkup(fixtureReport("th"));
const english = pagesMarkup(fixtureReport("en"));
assert.ok(pages(thai) > 5);
assert.equal(pages(english), pages(thai), "the language does not change what is in the report");
assert.deepEqual(Array.from(new Set(english.match(/[^<>]*[฀-๿][^<>]*/g) ?? [])), [], "no Thai left in an English report");
for (const html of [thai, english]) assert.ok(!/undefined|NaN|\[object/.test(html));

// Saved before languages existed: Thai
const old = fixtureReport("th");
delete old.language;
assert.equal(pages(pagesMarkup(old)), pages(thai));

// No analysis: the numbers are still a report
assert.ok(pages(pagesMarkup(fixtureReport("th", false))) > 5);

// Names come from outside, so they are escaped
const evil = fixtureReport("th");
evil.subject = '<img src=x onerror="alert(1)">';
if (evil.analysis) evil.analysis.title = evil.subject;
assert.ok(!pagesMarkup(evil).includes("<img src=x"));

// Countries and lengths of time in the language of the report, also a country the app has no name for
assert.deepEqual([countryName("tha", "ไทย", "en"), countryName("aut", "AUT", "en"), countryName("tha", "ไทย", "th"), countryName("zzz", "ZZZ", "en")], ["Thailand", "Austria", "ไทย", "Unknown"]);
assert.match(countryName("aut", "AUT", undefined), /[ก-๙]/);
assert.ok(english.includes(">31 min<") && english.includes(">1.2 hr<") && thai.includes(">31 นาที<"));

// CTR and position are compared like the app does it, and not at all when there was nothing before
const gsc = fixtureReport("th").results[0];
assert.deepEqual(sourceNumbers({ language: "th" }, gsc).slice(2).map((k) => [k.change, k.tone]), [["+5.3%", "good"], ["-8.9%", "good"]]);
assert.deepEqual(sourceNumbers({ language: "th" }, { ...gsc, facts: { ...gsc.facts, previousTotals: { ctrPct: 0, avgPositionLowerIsBetter: null } } }).slice(2).map((k) => k.change), ["", ""]);

// Uptime: no label twice on the axis, and 100% every day is still a chart
const axis = (values: number[]) => Array.from(lineChart({ w: 600, h: 300, loose: true, max: 100, labels: values.map(() => "x"), series: [{ name: "", color: "#000", values }] }).matchAll(/text-anchor="end"[^>]*>([^<]*)</g), (m) => m[1]);
for (const values of [[100, 100, 100], [99.96, 100], [99.998, 100], [97.8, 100]]) {
  const names = axis(values);
  assert.ok(names.length > 1 && new Set(names).size === names.length && !names.includes("NaN"), names.join());
  assert.equal(names[names.length - 1], "100");
}
const oneDay = fixtureReport("th");
const site = oneDay.results.find((x) => x.source === "website-monitor")!;
(site.data as { daily: unknown[] }).daily.length = 1;
assert.ok(!pagesMarkup({ ...oneDay, results: [site] }).includes("<svg"));
// Monitoring that started on the last day: that day is on the page and the empty days are not
const month = Array.from({ length: 30 }, (_, i) => [`2026-11-${String(i + 1).padStart(2, "0")}`, ...(i === 29 ? [99.62, 5, 288, 1024, 800, 2000] : [null, 0, 0, null, null, null])]);
const daily = { key: "website-monitor-daily", title: "", columns: ["วัน", "Uptime (%)", "Downtime (นาที)", "จำนวนการตรวจ", "Response เฉลี่ย (ms)", "ต่ำสุด (ms)", "สูงสุด (ms)"], rows: month };
const lateStart = pagesMarkup({ ...oneDay, results: [{ ...site, tables: [...site.tables.filter((t) => t.key !== daily.key), daily] }] });
assert.ok(lateStart.includes(">2026-11-30<"));
assert.ok(!lateStart.includes(">2026-11-01<"));

console.log("mars-report pages: ok");
