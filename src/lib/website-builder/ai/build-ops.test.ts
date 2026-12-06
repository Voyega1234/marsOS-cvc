/** Run: npx tsx --test src/lib/website-builder/ai/build-ops.test.ts  (fake caller only: no network, no database) */
import test from "node:test";
import assert from "node:assert/strict";
import type { PlanPage, PlanSection } from "./blueprint/types";
import type { BlueprintKnown } from "./blueprint/validate";
import { buildPage, BUILD_MAX_TOKENS, filterVideos, planSite, redesignPage } from "./build-ops";
import type { PageBuildPromptInput, RedesignPromptInput, SitePlanPromptInput } from "./build-prompts";
import type { ProfileLite } from "./prompts";
import type { AiCaller, AiCallRequest } from "./types";
import { OP } from "./types";

interface Fake {
  call: AiCaller;
  calls: AiCallRequest[];
}

/** Scripted caller: answers the texts in order (an Error is thrown). Each call costs 100 tokens and 0.01 USD. */
function fake(script: Array<string | Error>): Fake {
  const calls: AiCallRequest[] = [];
  const call: AiCaller = async (req) => {
    const index = calls.length;
    calls.push(req);
    const next = script[Math.min(index, script.length - 1)];
    if (next instanceof Error) throw next;
    return { text: next ?? "", tokens: 100, costUsd: 0.01, model: "fake-model" };
  };
  return { call, calls };
}

const profile: ProfileLite = { businessSummary: "Sells tea", services: [], targetAudience: "", toneOfVoice: "", sellingPoints: [], brandColors: [], brandFonts: [] };

const planPrompt: SitePlanPromptInput = {
  language: "th", projectName: "Tea", siteType: "", brief: "", profile,
  sourcesText: "## [S1] About\nWe sell tea.", sourcesTruncated: false, figma: "", note: "",
  assets: [], channelKinds: [], videoCount: 0, contact: "", imageLabels: [],
};

const planSection = (n: number): PlanSection => ({ role: "text", brief: `section ${n}`, sourceRefs: [], assetIds: [] });
const planPage = (count: number): PlanPage => ({ key: "home", title: "Home", slug: "home", purpose: "", sections: Array.from({ length: count }, (_, i) => planSection(i + 1)) });

const pagePrompt = (count: number): PageBuildPromptInput => ({
  language: "th", projectName: "Tea", profile, page: planPage(count),
  pages: [{ key: "home", title: "Home" }], nav: ["home"], styleNotes: "",
  sourcesText: "", figma: "", note: "", assets: [], channelKinds: [], videos: [], contact: "", imageLabels: [],
});

const known: BlueprintKnown = { assetIds: new Set(), pageKeys: new Set(["home"]), allowedUrls: new Set() };

const section = (blocks: unknown[]) => ({ role: "text", variant: "stacked", width: "boxed", bg: null, columns: [{ blocks }] });
const heading = (text: string) => ({ t: "heading", text, level: 2 });
const answer = (...sections: unknown[]) => JSON.stringify({ sections });

test("planSite: validated plan, images passed on, fixed output budget", async () => {
  const f = fake([JSON.stringify({ pages: [{ key: "home", title: "Home", slug: "", purpose: "p", sections: [{ role: "hero", brief: "b", sourceRefs: ["S1", "S9"], assetIds: ["nope"] }] }], nav: ["home"], styleNotes: "calm" })]);
  const r = await planSite({ prompt: planPrompt, images: ["data:image/png;base64,AAAA"], assetIds: new Set(), sourceRefs: new Set(["S1"]) }, f.call);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.value.plan.pages.length, 1);
  assert.deepEqual(r.value.plan.pages[0]?.sections[0]?.sourceRefs, ["S1"]);
  assert.equal(r.value.dropped.length, 2, r.value.dropped.join("; "));
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0]?.operation, OP.sitePlan);
  assert.equal(f.calls[0]?.maxTokens, BUILD_MAX_TOKENS.plan);
  assert.deepEqual(f.calls[0]?.images, ["data:image/png;base64,AAAA"]);
});

test("planSite: an unusable plan fails with invalid_answer and keeps the usage", async () => {
  const f = fake([JSON.stringify({ pages: [] })]);
  const r = await planSite({ prompt: planPrompt, images: [], assetIds: new Set(), sourceRefs: new Set() }, f.call);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.error, "invalid_answer");
  assert.equal(r.usage.tokens, 100);
});

test("buildPage: a short page is one call", async () => {
  const f = fake([answer(section([heading("Hello")]))]);
  const r = await buildPage({ prompt: pagePrompt(8), images: [], known, videoIds: new Set() }, f.call);
  assert.equal(r.ok, true);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0]?.operation, OP.pageBuild);
  assert.equal(f.calls[0]?.maxTokens, BUILD_MAX_TOKENS.page);
  assert.doesNotMatch(f.calls[0]?.user ?? "", /covers part/);
});

test("buildPage: a long page is written in parts and joined in order, usage summed", async () => {
  const f = fake([answer(section([heading("A")])), answer(section([heading("B")]), section([heading("C")])), answer(section([heading("D")]))]);
  const r = await buildPage({ prompt: pagePrompt(14), images: [], known, videoIds: new Set() }, f.call);
  assert.equal(f.calls.length, 3);
  assert.match(f.calls[0]?.user ?? "", /covers part 1 of 3/);
  assert.match(f.calls[2]?.user ?? "", /covers part 3 of 3/);
  assert.match(f.calls[0]?.user ?? "", /section 6/);
  assert.doesNotMatch(f.calls[0]?.user ?? "", /section 7\b/);
  assert.match(f.calls[2]?.user ?? "", /section 14/);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  const texts = r.value.blueprint.sections.map((s) => {
    const b = s.columns[0]?.blocks[0];
    return b?.t === "heading" ? b.text : "";
  });
  assert.deepEqual(texts, ["A", "B", "C", "D"]);
  assert.equal(r.usage.tokens, 300);
  assert.equal(Math.round(r.usage.costUsd * 100), 3);
});

test("buildPage: one failed part fails the page, the cost of every part is kept", async () => {
  const f = fake([answer(section([heading("A")])), JSON.stringify({ sections: [] }), answer(section([heading("C")]))]);
  const r = await buildPage({ prompt: pagePrompt(14), images: [], known, videoIds: new Set() }, f.call);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.error, "invalid_answer");
  assert.equal(r.usage.tokens, 300);
});

test("buildPage: a model error is reported as a failed call", async () => {
  const f = fake([new Error("boom")]);
  const r = await buildPage({ prompt: pagePrompt(2), images: [], known, videoIds: new Set() }, f.call);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.error, /^model call failed: boom/);
});

test("buildPage: a video that is not a supplied link is removed, an allowed one stays", async () => {
  const body = answer(
    section([heading("Watch"), { t: "video", url: "https://youtu.be/abcdefghijk" }]),
    section([{ t: "video", url: "https://youtu.be/ZZZZZZZZZZZ" }]),
  );
  const f = fake([body]);
  const r = await buildPage({ prompt: pagePrompt(2), images: [], known, videoIds: new Set(["abcdefghijk"]) }, f.call);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.value.blueprint.sections.length, 1);
  assert.equal(r.value.blueprint.sections[0]?.columns[0]?.blocks.some((b) => b.t === "video"), true);
  assert.equal(r.value.dropped.some((d) => d.includes("video is not one of the supplied links")), true);
});

test("filterVideos: nothing left is a failure", () => {
  const r = filterVideos({ ok: true, dropped: [], value: { sections: [{ role: "video", variant: "stacked", width: "boxed", bg: null, columns: [{ blocks: [{ t: "video", url: "https://youtu.be/ZZZZZZZZZZZ" }] }] }] } }, new Set());
  assert.equal(r.ok, false);
});

test("redesignPage: blueprint with refs, no images", async () => {
  const prompt: RedesignPromptInput = { language: "th", profile, pageTitle: "Home", outline: 'section 1 (1 column)\n  c1 heading h2: "Hello"', refs: ["c1"], guidance: "", pages: [{ key: "home", title: "Home" }], channelKinds: [] };
  const f = fake([answer(section([{ t: "ref", ref: "c1" }, { t: "ref", ref: "c9" }]))]);
  const r = await redesignPage({ prompt, known: { ...known, refs: new Set(["c1"]) } }, f.call);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(f.calls[0]?.operation, OP.pageRedesign);
  assert.equal(f.calls[0]?.maxTokens, BUILD_MAX_TOKENS.redesign);
  assert.equal(f.calls[0]?.images, undefined);
  assert.deepEqual(r.value.blueprint.sections[0]?.columns[0]?.blocks, [{ t: "ref", ref: "c1" }]);
});
