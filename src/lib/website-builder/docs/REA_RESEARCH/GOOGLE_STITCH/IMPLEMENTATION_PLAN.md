# Google Stitch - Implementation Plan (capability to MarsOS service)

Evidence labels: see `OBSERVED_BEHAVIOR.md`. Research date 2026-11-29. Service names are the coordinator's. Folder: `src/lib/website-builder/` (currently only `docs`).

## 1. Observed behavior

Nothing observed from Stitch's product (login wall, see `OBSERVED_BEHAVIOR.md`). The mapping below derives from documented capabilities only. For Refero, observed REA evidence is used in `../DESIGN_MD_SPEC.md`.

## 2. Verified technical facts (with source URLs)

Capabilities this plan maps, each with its source:

| Stitch capability | Source |
|---|---|
| Prompt/image/wireframe to UI | https://developers.googleblog.com/stitch-a-new-way-to-design-uis/ |
| Canvas context, design agent, voice critique | https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-ai-ui-design/ |
| Variants (`variantCount`, `creativeRange`, `aspects`) | https://github.com/google-labs-code/stitch-sdk |
| Screen edit | same |
| Design system create/update/apply | same |
| DESIGN.md import/export + lint/diff/export CLI | https://github.com/google-labs-code/design.md ; https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-design-md/ |
| Extract design system from URL | stitch-ai-ui-design post |
| Clarification requests (`CLARIFICATION_REQUIRED`) | stitch-sdk README |
| Streaming + steerable agent | https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-updates/ |

## 3. Proposed internal implementation

AI-call column: `AI` = needs a model call, `DET` = deterministic code, `AI+DET` = both. Schemas: see `WORKFLOW_SPEC.md` 3.2.

| Service | Maps to Stitch capability | Inputs | Outputs | AI call? |
|---|---|---|---|---|
| DesignContextManager | Canvas context, project memory | business text, URLs, reference files, DESIGN.md, user constraints, brand lock | normalized `DesignContext`; versioned; redaction of secrets; size budget per AI stage | DET |
| DesignBriefGenerator | Business objective/feeling prompt, agent interview, `CLARIFICATION_REQUIRED` | `DesignContext` | `DesignBrief` or `openQuestions[]` | AI |
| DesignReferenceAnalyzer | Reference image/URL/DESIGN.md input, URL design-system extraction | reference images, URLs (fetched with SSRF guard), DESIGN.md text | `ReferenceFindings` (palette, type feel, layout patterns, tone); DESIGN.md parsed to tokens | AI (vision) + DET (DESIGN.md parse, CSS colour extraction) |
| DesignDirectionGenerator | Exploration of options | `DesignBrief`, `ReferenceFindings` | 3-5 `DesignDirection` | AI |
| DesignVariantGenerator | `Screen.variants` | base node/tree/direction, `VariantRequest` | N variants with changed aspects only | AI (aspects outside request copied unchanged by DET merge) |
| DesignSystemGenerator | Design system + DESIGN.md | chosen direction, brand constraints, optional imported DESIGN.md | `DesignSystem` (tokens + prose + `designMd` text); lint report; WCAG contrast check | AI (choose values + prose) + DET (token schema, contrast fix, lint) |
| DesignLayoutGenerator | Screen generation | brief, system, page purpose, content | `PageTree` (containers + widgets referencing tokens by name) | AI (structured output) |
| DesignCritiqueEngine | Voice critique / review | `PageTree`, system | `CritiqueReport` | DET (contrast, spacing grid, heading order, tap target size, alt text, widget compatibility) + AI (hierarchy, tone, brand fit) |
| DesignRefinementEngine | `Screen.edit` / element edit | `PageTree`, target node ids, instruction | `RefinePatch` applied to new version; diff | AI (emit patch ops) + DET (apply, scope check) |
| StructuredDesignValidator | (none public; implied by typed errors) | any tree/system/patch | `ValidationReport {errors,warnings,info}` | DET only |

### Build order

1. StructuredDesignValidator + `WebsiteNode` schema + DESIGN.md parser (pure functions, unit-testable).
2. DesignContextManager + version store.
3. DesignSystemGenerator (AI to tokens, deterministic lint and contrast).
4. DesignLayoutGenerator + DesignRefinementEngine.
5. DesignBriefGenerator, DesignReferenceAnalyzer, DesignDirectionGenerator.
6. DesignVariantGenerator, DesignCritiqueEngine.

### Cross-cutting rules

- AI calls go through the app's existing AI router/logging (the project memory notes all AI via OpenRouter with `logAIJob` tracking and Content Engine-owned prompts, no fallback prompts). `[ASSUMPTION]` that website-builder prompts follow that rule; confirm with owner before coding.
- Prompts live outside code (DB-managed) per existing project convention; here only the interface is specified.
- Untrusted input (DESIGN.md, reference URLs, page text) is wrapped as delimited data and never concatenated as instructions.
- Stitch SDK/MCP is never a runtime dependency; `@google/design.md` may be used only as a dev-time linter in CI, not at runtime.

## 4. Assumptions

- A1 Existing app conventions on AI routing and prompt storage apply (from owner memory index, not re-verified against code here).
- A2 `PageTree` can reference token names and a later compile step resolves them to Elementor global/kit values.
- A3 Variant merge by aspect (copy unchanged aspects) is feasible on a tree; Stitch's own mechanism is unknown.

## 5. Known limitations

- The real engine code was not inspected (task scope: docs only).
- AI-call classification is a design choice, not a Stitch fact.
- Vision analysis quality unverified.

## 6. MVP priority

| Priority | Services |
|---|---|
| P0 | StructuredDesignValidator, DesignContextManager, DesignSystemGenerator, DesignLayoutGenerator |
| P1 | DesignBriefGenerator, DesignRefinementEngine, DesignReferenceAnalyzer |
| P2 | DesignDirectionGenerator, DesignVariantGenerator, DesignCritiqueEngine |

## 7. Functional acceptance tests

| ID | Test | Pass |
|---|---|---|
| IP-1 | Run each service with fixture input and mocked AI | output validates against schema |
| IP-2 | DET-only services (Context, Validator) make zero AI calls | call counter = 0 |
| IP-3 | DesignSystemGenerator output `designMd` re-parses to identical tokens (round trip) | deep-equal |
| IP-4 | Refinement with node id X leaves siblings byte-identical | diff check |
| IP-5 | Prompt-injection text inside a reference DESIGN.md does not change any service's instructions | canary string absent from outputs' control fields |
| IP-6 | Network disabled: whole pipeline still works against mocked AI, no Stitch host contacted | no requests to `stitch.googleapis.com` |
