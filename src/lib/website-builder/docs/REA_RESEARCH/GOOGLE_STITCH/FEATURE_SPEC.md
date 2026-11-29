# Google Stitch - Feature Spec

Evidence labels: see `OBSERVED_BEHAVIOR.md` (`[REA]`, `[FETCH]`, `[DOC]`, `[3P]`, `[ASSUMPTION]`). Research date 2026-11-29.

## 1. Observed behavior

Stitch's logged-in product could not be observed (login wall, opaque iframe; see `OBSERVED_BEHAVIOR.md`, evidence `ev_f7f45b84...` and `ev_2eda828e...`). Every feature below is therefore "documented", not "observed". The only first-hand observation relevant here is that the logged-out site is a Google Nemo app shell with marketing videos hosted on `storage.googleapis.com/gweb-gemini-cdn/`.

## 2. Verified technical facts (with source URLs)

Status column: D = official doc/blog/repo; 3P = third party only; C = conflicting sources.

### 2.1 Prompt-to-design flow, inputs, modes and models

| Capability | What the user does | What the system returns | Status | Source |
|---|---|---|---|---|
| Text prompt to UI | Describes app, palette, UX in natural language | A generated UI screen plus front-end code | D (2025) | https://developers.googleblog.com/stitch-a-new-way-to-design-uis/ |
| Image / screenshot / wireframe input | Uploads a sketch, screenshot or rough wireframe | A digital UI matching it | D (2025 launch post) | same |
| Canvas context | Adds images, text or code to an infinite canvas | Design agent reasons across the whole project | D (2026-03-18) | https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-ai-ui-design/ |
| Starting points | Business objective, desired feeling, or inspiring examples instead of a wireframe | Screens | D | same |
| Voice | Speaks to the canvas, requests options or live critique; agent can interview the user to design a landing page | Real-time edits, critique | D | same; I/O update https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-updates/ |
| Streaming | Watches generation | Work streams to the canvas live; user can steer before it finishes ("Stitch Agent") | D (2026-05-19) | stitch-updates post |
| Start from existing files | "Bring existing codebase and design files" | Screens | D | stitch-updates post |
| Modes / models (launch) | Standard Mode and Experimental Mode (Gemini 2.5 Flash / 2.5 Pro) with monthly quotas (350 / 50) | | 3P | https://emergent.sh/news/what-is-google-stitch (quotas also moved later; sources disagree) |
| Models (current) | Gemini 3 powers Stitch since 2025-12-10 | | D | https://blog.google/technology/google-labs/stitch-gemini-3/ |
| SDK model selector | Optional `modelId` on `edit`/`variants`. **Conflict:** repo `main` README lists `GEMINI_3_8_FLASH`, `GEMINI_3_5_FLASH_LITE`; npm `latest` README (unpkg) lists `GEMINI_3_PRO`, `GEMINI_3_FLASH`. Treat enum as unstable. | | C | https://raw.githubusercontent.com/google-labs-code/stitch-sdk/main/README.md vs https://unpkg.com/@google/stitch-sdk@latest/README.md |
| Device type | `DeviceType`: `MOBILE`, `DESKTOP`, `TABLET`, `AGNOSTIC` | | D | stitch-sdk README |
| Quotas today | Not found in any official source read | | unverified | - |

### 2.2 Projects and context handling

- Project is the container of screens; SDK: `stitch.projects()`, `stitch.project(id)`, `Project.generate(prompt, deviceType?)`, `Project.screens()`, `Project.getScreen(id)`. `[DOC https://github.com/google-labs-code/stitch-sdk]`
- Tools named in README: `create_project`, `generate_screen_from_text`, `get_screen`. Full list available at runtime through `listTools()`. `[DOC stitch-sdk README]`
- The design agent "reasons across the project's evolution"; an "Agent manager" tracks several ideas in parallel. `[DOC stitch-ai-ui-design post]`
- Community MCP proxy catalogue adds upstream tools `list_projects`, `get_project`, `list_screens`, `get_screen`, `generate_screen_from_text`, `edit_screens`, `generate_variants`, and proxy-only virtual tools `build_site`, `get_screen_code`, `get_screen_image`. `[3P https://davideast.github.io/stitch-mcp/tool-catalog]` - community project, not Google.

### 2.3 Design system, theme, DESIGN.md

- Official: "Extract a design system from any URL"; DESIGN.md is "an agent-friendly markdown file" to "export or import design rules to and from other design and coding tools"; rules can be applied to a different Stitch project. `[DOC stitch-ai-ui-design post]`
- Official (2026-04-21): "DESIGN.md in Stitch lets you export or import your design rules from project to project"; the spec is open-sourced at https://github.com/google-labs-code/design.md (Apache-2.0). It says AI agents can know "what a color is for" and check against WCAG. `[DOC https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-design-md/]`
- Official spec (alpha) file structure: YAML front matter and/or fenced ```yaml blocks plus markdown prose; top-level keys `version`, `name`, `description`, `omitted`, `colors`, `typography`, `rounded`, `spacing`, `motion`, `components`; canonical `##` sections in order: Overview, Colors, Typography, Layout, Elevation & Depth, Shapes, Motion & Micro-interaction, Voice & Content Strategy, Components, Do's and Don'ts. `[DOC https://raw.githubusercontent.com/google-labs-code/design.md/main/docs/spec.md]` Full parser consequences are in `../DESIGN_MD_SPEC.md`.
- Official CLI `@google/design.md`: `lint` (rules: `broken-ref` error; `missing-primary`, `contrast-ratio`, `orphaned-tokens`, `missing-typography`, `section-order`, `unknown-key`, `token-like-ignored` warnings; `token-summary`, `missing-sections`, `omitted-rules` info), `diff`, `export` (`json-tailwind`, `css-tailwind`, `tailwind`, `dtcg`), `spec`. `[DOC https://raw.githubusercontent.com/google-labs-code/design.md/main/README.md]`
- SDK design-system API: `Project.createDesignSystem(obj)`, `listDesignSystems()`, `designSystem(id)`, `DesignSystem.update(obj)` ("Update the design system's theme"), `DesignSystem.apply(selectedScreenInstances)` where each item is `{ id, sourceScreen }` from `project.data.screenInstances`; the field shape of the design system object is not specified in the README. `[DOC stitch-sdk README on main]`
- Skills (official repo `google-labs-code/stitch-skills`, Apache-2.0, "not officially supported"): `manage-design-system` (uploads a DESIGN.md and applies its theme to screens), `design-md` (analyzes a Stitch project and generates a DESIGN.md), `extract-design-md` (from source code), `upload-to-stitch` (images, mockups, HTML), `code-to-design`, `generate-design` (text/image to screens, edit, variants), `enhance-prompt`, `stitch-loop`, `site-md`, `taste-design`. `[DOC https://github.com/google-labs-code/stitch-skills]`
- Theme selectors existed at launch. `[DOC 2025 developers blog]`
- Third-party claim: "Import from Website" in the design systems panel extracts colors, radii, padding and typography. `[3P https://dev.to/ayyazzafar/google-stitch-20-import-any-websites-design-system-into-your-ai-generated-app-1koj]`

### 2.4 Variations, refinement, targeted edits, consistency

- Variants: "generate multiple variants to compare layouts, components, and styles" `[DOC 2025 blog]`; voice example "give me three different menu options" `[DOC 2026-03 post]`.
- SDK: `Screen.variants(prompt, variantOptions, deviceType?, modelId?)` with `variantCount` 1-5 (default 3), `creativeRange` `REFINE` | `EXPLORE` (default) | `REIMAGINE`, `aspects` subset of `LAYOUT`, `COLOR_SCHEME`, `IMAGES`, `TEXT_FONT`, `TEXT_CONTENT` (default all). `[DOC stitch-sdk README]`
- Edit: `Screen.edit(prompt, deviceType?, modelId?)`; "refine individual elements or overhaul entire flows with a single click". `[DOC README; 2026-03 post]`. How an element is targeted in the UI: not documented in anything read.
- Multi-screen consistency: provided through project-level design system (`DesignSystem.apply(...)`) and agent context across the canvas; no official statement on guarantee level. `[ASSUMPTION]` for the guarantee.
- Errors surfaced by SDK: `AUTH_FAILED`, `NOT_FOUND`, `PERMISSION_DENIED`, `RATE_LIMITED`, `NETWORK_ERROR`, `VALIDATION_ERROR`, `CLARIFICATION_REQUIRED`, `UNKNOWN_ERROR`; `StitchError` carries `code`, `message`, `recoverable`, `clarification`. `[DOC README]` - note `CLARIFICATION_REQUIRED`: the service can ask a question back instead of generating.

### 2.5 Versioning and preview

- Prototype / preview: screens can be "stitched" together; clicking "Play" previews the interactive app flow; Stitch can generate logical next screens from a click. `[DOC 2026-03 post, 2025-12 post]`
- Versioning / history UI: not described in any official source read. `[unverified]`

### 2.6 Export and import paths (exact)

| Direction | Path | Status | Source |
|---|---|---|---|
| Out | Screen HTML: SDK `Screen.getHtml()` returns a download URL string; `get_screen` returns download URLs | D | stitch-sdk README |
| Out | Screen image: `Screen.getImage()` returns a screenshot download URL | D | same |
| Out | Front-end code ("export front-end code") | D (generic) | 2025 blog; exact format not stated. 3P says HTML + Tailwind: https://www.mindstudio.ai/blog/google-stitch-2-0-ai-design-tool (not verified) |
| Out | DESIGN.md export | D | design-md blog post |
| Out | Figma: one-click export, paste with Cmd+V as editable layers (code.to.design). Mode availability conflicts (3P says Standard Mode only). | D (2025 "Paste to Figma") + 3P detail | https://developers.googleblog.com/stitch-a-new-way-to-design-uis/ ; https://divriots.com/blog/divriots-powers-google-stitch-export-feature |
| Out | Google AI Studio (shareable link) and Antigravity; publish to web via Netlify | D | stitch-updates post |
| Out | MCP server `https://stitch.googleapis.com/mcp`; SDK `@google/stitch-sdk`; auth `STITCH_API_KEY` or OAuth (`STITCH_ACCESS_TOKEN` + `GOOGLE_CLOUD_PROJECT`); default timeout 300000 ms | D | stitch-sdk README |
| In | Text, images, sketches, wireframes, code on canvas | D | 2025 + 2026-03 posts |
| In | DESIGN.md import (project to project; skill uploads and applies it) | D | design-md post; stitch-skills |
| In | Design system from a URL | D | 2026-03 post |
| In | HTML / mockups / images via MCP skill `upload-to-stitch` | D (skill README) | stitch-skills |
| In | Figma to Stitch | not found in official sources | forum request only: https://discuss.ai.google.dev/t/figma-import-export-in-gemini-flash-thinking-pro-nano-banana/120563 |

## 3. Proposed internal implementation

Capability-to-service mapping is in `IMPLEMENTATION_PLAN.md`; user/state contracts in `WORKFLOW_SPEC.md`; hand-off in `INTEROP_SPEC.md`. Feature adoption summary:

| Stitch capability | Adopt in MarsOS? | How (short) |
|---|---|---|
| Prompt + reference image to design | Yes | Brief generation + reference analysis, structured output |
| Variants with `variantCount`, `creativeRange`, `aspects` | Yes, mirror the parameter model | DesignVariantGenerator |
| Project-level design system + DESIGN.md | Yes | DesignSystemGenerator, DESIGN.md importer/exporter |
| Targeted element edit | Yes | Node-id scoped patch (DesignRefinementEngine) |
| `CLARIFICATION_REQUIRED` | Yes | Brief generator may return questions instead of a tree |
| Streaming progress | Yes | Staged progress events |
| Prototype "Play" | Later | Linked pages preview |
| HTML/CSS code export | No (MarsOS canonical output is an Elementor tree) | Only as preview artifact |
| Figma export | No (out of scope) | via interop only if requested |

## 4. Assumptions

- A1 Stitch's model and quota facts change quickly; do not hard-code any model name or limit from this file.
- A2 The Stitch SDK `designSystem` object shape equals or resembles DESIGN.md parsed to JSON; unspecified in README, `[ASSUMPTION]`.
- A3 "Targeted edit" in the UI attaches the selected element as context (as Lovable does); not documented for Stitch.

## 5. Known limitations

- No logged-in observation. Quotas, labels, menu names, history UI unverified.
- Docs site returned no text; MCP setup page content unavailable.
- Two README copies of the SDK disagree on model enum values.
- Community MCP catalogue is unofficial; tool names can drift.

## 6. MVP priority

| Priority | Feature |
|---|---|
| P0 | Brief + reference image to tree; project design system (tokens); validator |
| P1 | Variants (count, creativeRange, aspects); node-scoped refinement; DESIGN.md import/export |
| P2 | Clarification questions; streaming stages; critique pass |
| P3 | Prototype/flow preview; URL-to-design-system |

## 7. Functional acceptance tests

| ID | Test | Pass |
|---|---|---|
| FS-1 | Every row of 2.6 has a source URL or is marked unverified | yes |
| FS-2 | No model name or quota is hard-coded in MarsOS from this file | code search finds none |
| FS-3 | Parameter model for variants accepts 1-5 count, 3 creative ranges, 5 aspects, rejects others | validator test |
| FS-4 | Tests in `TEST_CASES.md` cover each P0/P1 feature | cross-reference complete |
