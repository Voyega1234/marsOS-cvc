/**
 * The three site-build operations: plan the site, write one page, re-design one page.
 * Each returns a plan or a blueprint that already passed validation. No database and no network here; the
 * caller is injected, so the tests run against a scripted one.
 */
import { BLUEPRINT_LIMITS } from "./blueprint/types";
import type { PageBlueprint, Section, SitePlan } from "./blueprint/types";
import { validatePageBlueprint, validateSitePlan, youtubeId } from "./blueprint/validate";
import type { BlueprintKnown } from "./blueprint/validate";
import { buildPageBuildPrompt, buildPageRedesignPrompt, buildSitePlanPrompt } from "./build-prompts";
import type { PageBuildPromptInput, RedesignPromptInput, SitePlanPromptInput } from "./build-prompts";
import { callJson, mapValue } from "./operations";
import type { Validated } from "./parse";
import type { AiCaller, AiResult, AiUsage } from "./types";
import { OP } from "./types";

/** Output budgets, fixed on the server. */
export const BUILD_MAX_TOKENS = { plan: 6000, page: 14000, redesign: 10000 } as const;

/** A page with more planned sections than `splitOver` is written in parts of up to `partSize` sections. */
export const PAGE_PARTS = { splitOver: 8, partSize: 6 } as const;

export interface PlanAnswer {
  plan: SitePlan;
  dropped: string[];
}

export interface BlueprintAnswer {
  blueprint: PageBlueprint;
  dropped: string[];
}

export interface PlanSiteInput {
  prompt: SitePlanPromptInput;
  images: readonly string[];
  assetIds: ReadonlySet<string>;
  sourceRefs: ReadonlySet<string>;
}

export async function planSite(input: PlanSiteInput, call: AiCaller): Promise<AiResult<PlanAnswer>> {
  const r = await callJson(
    call,
    OP.sitePlan,
    buildSitePlanPrompt(input.prompt),
    BUILD_MAX_TOKENS.plan,
    (d) => validateSitePlan(d, { assetIds: input.assetIds, sourceRefs: input.sourceRefs }),
    input.images,
  );
  return mapValue(r, (c) => ({ plan: c.value, dropped: c.dropped }));
}

/** Removes video blocks whose video is not one the owner supplied, then any column or section left empty. */
export function filterVideos(v: Validated<PageBlueprint>, videoIds: ReadonlySet<string>): Validated<PageBlueprint> {
  if (!v.ok) return v;
  const dropped = v.dropped.slice();
  const sections: Section[] = [];
  v.value.sections.forEach((section, si) => {
    const columns = section.columns
      .map((col) => ({
        blocks: col.blocks.filter((b) => {
          if (b.t !== "video") return true;
          const id = youtubeId(b.url);
          if (id && videoIds.has(id)) return true;
          dropped.push(`section ${si + 1}: video is not one of the supplied links`);
          return false;
        }),
      }))
      .filter((col) => col.blocks.length > 0);
    if (columns.length > 0) sections.push({ ...section, columns });
    else dropped.push(`section ${si + 1}: nothing left after removing the video`);
  });
  if (sections.length === 0) return { ok: false, problems: ["no section with usable content"] };
  return { ok: true, value: { sections }, dropped };
}

export interface BuildPageInput {
  prompt: PageBuildPromptInput;
  images: readonly string[];
  known: BlueprintKnown;
  videoIds: ReadonlySet<string>;
}

function parts<T>(items: readonly T[]): T[][] {
  if (items.length <= PAGE_PARTS.splitOver) return [items.slice()];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += PAGE_PARTS.partSize) out.push(items.slice(i, i + PAGE_PARTS.partSize));
  return out;
}

/**
 * Writes one page. A long page is written in parts at the same time, one call per part, and the parts are
 * joined in order. One failed part fails the page; the usage of every call is still counted.
 */
export async function buildPage(input: BuildPageInput, call: AiCaller): Promise<AiResult<BlueprintAnswer>> {
  const chunks = parts(input.prompt.page.sections);
  const validate = (d: Record<string, unknown>): Validated<PageBlueprint> => filterVideos(validatePageBlueprint(d, input.known), input.videoIds);

  const results = await Promise.all(
    chunks.map((sections, index) =>
      callJson(
        call,
        OP.pageBuild,
        buildPageBuildPrompt({ ...input.prompt, page: { ...input.prompt.page, sections }, chunk: { index, total: chunks.length } }),
        BUILD_MAX_TOKENS.page,
        validate,
        input.images,
      ),
    ),
  );

  const usage: AiUsage = { tokens: 0, costUsd: 0, model: "" };
  for (const r of results) {
    usage.tokens += r.usage.tokens;
    usage.costUsd += r.usage.costUsd;
    if (r.usage.model) usage.model = r.usage.model;
  }

  const sections: Section[] = [];
  const dropped: string[] = [];
  for (let i = 0; i < results.length; i++) {
    const r = results[i]!;
    if (!r.ok) return { ok: false, error: r.error, ...(r.problems ? { problems: r.problems } : {}), usage };
    sections.push(...r.value.value.sections);
    const label = results.length > 1 ? `part ${i + 1}: ` : "";
    for (const d of r.value.dropped) dropped.push(`${label}${d}`);
  }
  if (sections.length > BLUEPRINT_LIMITS.sections) {
    dropped.push(`${sections.length - BLUEPRINT_LIMITS.sections} section(s) over the page limit were left out`);
    sections.length = BLUEPRINT_LIMITS.sections;
  }
  return { ok: true, value: { blueprint: { sections }, dropped }, usage };
}

export interface RedesignPageInput {
  prompt: RedesignPromptInput;
  known: BlueprintKnown;
}

export async function redesignPage(input: RedesignPageInput, call: AiCaller): Promise<AiResult<BlueprintAnswer>> {
  const r = await callJson(call, OP.pageRedesign, buildPageRedesignPrompt(input.prompt), BUILD_MAX_TOKENS.redesign, (d) => validatePageBlueprint(d, input.known));
  return mapValue(r, (c) => ({ blueprint: c.value, dropped: c.dropped }));
}
