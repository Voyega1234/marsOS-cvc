/** Run: npx tsx src/lib/mars-report/export/pages.test.ts */
import assert from "node:assert/strict";
import { fixtureReport } from "../fixture";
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

// CTR and position are compared like the app does it, and not at all when there was nothing before
const gsc = fixtureReport("th").results[0];
assert.deepEqual(sourceNumbers({ language: "th" }, gsc).slice(2).map((k) => [k.change, k.tone]), [["+5.3%", "good"], ["-8.9%", "good"]]);
assert.deepEqual(sourceNumbers({ language: "th" }, { ...gsc, facts: { ...gsc.facts, previousTotals: { ctrPct: 0, avgPositionLowerIsBetter: null } } }).slice(2).map((k) => k.change), ["", ""]);

// The cards of the screen are in the file: every piece of every card once, all inside the page
const shot = (id: string, width: number, height: number) => ({ data: new ArrayBuffer(0), dataUrl: `data:${id}`, width, height });
const shots = { "gsc.kpi-trend": [shot("wide", 1130, 420)], "gsc.queries": [shot("q1", 560, 640), shot("q2", 560, 640), shot("q3", 560, 400)], "gsc.buckets": [shot("long1", 1130, 600), shot("long2", 1130, 600)] };
const withCards = pagesMarkup(fixtureReport("th"), shots);
for (const x of Object.values(shots).flat()) assert.equal(withCards.split(`src="${x.dataUrl}"`).length, 2, x.dataUrl);
assert.equal(pages(withCards), pages(thai) + 2, "q2 and q3 share one page, long2 has its own");
for (const m of Array.from(withCards.matchAll(/<img alt="" src="data:[^"]*" style="position:absolute;left:([\d.-]+)px;top:([\d.-]+)px;width:([\d.]+)px;height:([\d.]+)px/g))) {
  const [x, y, w, h] = m.slice(1).map(Number);
  assert.ok(x >= 0 && y >= 0 && x + w <= 1112.5 && y + h <= 653.5 && w > 300, m[0]);
}

// The MarsOS logo: once on every page, top-right; left out when it could not be read, and only ever a picture inside the file
const LOGO = "data:image/png;base64,AAAA";
const logoed = pagesMarkup(fixtureReport("th"), {}, LOGO);
assert.equal(logoed.split(`src="${LOGO}"`).length - 1, pages(logoed));
assert.ok(!thai.includes(LOGO) && !thai.includes("data-logo"));
assert.ok(!pagesMarkup(fixtureReport("th"), {}, "https://example.com/logo-x.png").includes("logo-x.png"));

console.log("mars-report pages: ok");
