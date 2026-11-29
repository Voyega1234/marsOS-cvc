# Website Builder: AI Cost Integration

Status (updated 2026-11-29): the six AI operations below exist in code (`src/lib/website-builder/ai/`), each routed through `runAiJob`, and the AI Cost grouping is in place (`src/lib/ai-cost-modules.ts` has the `website_builder` module and its rule). The screens that call them exist under `src/components/website-builder/ai/`. **No real model call has been made while building or testing this module**: the tests use injected fake callers or pure logic, and nobody pressed the AI buttons against a live key. The first real call, its AI Cost row and the cost figures are still unverified.

Sections 1 to 3 below were written as a design before the code existed; where the code differs, section 2 (operations) and the "As built" notes win.

## 1. How AI Cost works today

The AI Cost page groups rows of the `AIJob` table by "module". The grouping is a pure function in `src/lib/ai-cost-modules.ts`:

- `AI_COST_MODULES` is an ordered list of `{ key, label }`. It ends with the entry `other` (label "อื่นๆ").
- `OTHER` is taken as the last element of that list (`AI_COST_MODULES[AI_COST_MODULES.length - 1]`). Any `jobType` that matches no rule falls to it.
- `RULES` is an ordered list of `{ test, key }`. `aiCostModuleOf(jobType)` trims and upper-cases the job type, then returns the first rule that matches. Most rules are `startsWith` on a prefix such as `BRAND_RADAR_` or `COMPLIANCE_`.
- `AI_COST_MODULES` is also read by `src/lib/ai-cost-filters.ts` (it validates the `module` filter in the URL against the list) and by `src/components/ai-cost/AiCostChart.tsx` (it picks a chart colour from the module's index in the list, and lists the modules that have data).
- The unit test `src/lib/ai-cost-modules.test.ts` holds a table of expected `jobType` to module key pairs and checks that every returned key is in the list and has a label.

Rows are written by `logAIJob` in `src/lib/logAIJob.ts`. Its input has `organizationId`, `projectId`, `articleId`, `jobType`, `modelProvider`, `modelName`, `status` (`SUCCESS` or `FAILED`), `tokenUsed`, `estimatedCost`, `externalCost`, `externalCalls`, `externalApi`, `errorMessage`, `createdById` and `inputSummary`. It swallows its own errors, so logging can never break the calling flow. Other modules (for example Brand Radar) call it with `modelProvider: 'openrouter'` and a job type with their prefix.

## 2. The category and the operations

Category key: `website_builder`. Label proposed: "Website Builder".

Operations as built. `WbAiJob.operation` holds the dotted name; the AI Cost row (`AIJob.jobType`) holds the upper-case form with underscores (`aiJobType()` in `ai/types.ts`), which the existing `WEBSITE_BUILDER_` rule groups under "Website Builder".

| Operation (`WbAiJob.operation`) | AI Cost job type | Route | Screen | What the call does |
| --- | --- | --- | --- | --- |
| `website_builder.company_analysis` | `WEBSITE_BUILDER_COMPANY_ANALYSIS` | `POST projects/[id]/ai/company-analysis` | Project page, "ผู้ช่วย AI" > วิเคราะห์ธุรกิจลูกค้า | Suggests Company Profile fields; nothing is saved until the user ticks fields and the screen PUTs the customer profile |
| `website_builder.design_direction` | `WEBSITE_BUILDER_DESIGN_DIRECTION` | `POST projects/[id]/ai/design-direction` | Project page, "ผู้ช่วย AI" > แนวทางดีไซน์จาก AI | Picks library styles and overrides as `AI_DIRECTION` variants; deletes earlier unselected AI variants |
| `website_builder.site_copy` | `WEBSITE_BUILDER_SITE_COPY` | `POST pages/[pageId]/ai/copy` | Editor, AI drawer, tab ข้อความ | Rewrites the text fields of a page; preview first, apply sends the previewed patch back without a model call |
| `website_builder.critique` | `WEBSITE_BUILDER_CRITIQUE` | `POST pages/[pageId]/ai/critique` | Editor, AI drawer, tab ตรวจดีไซน์ | Scores the page and lists findings; stored on the active variant (a `CRITIQUE` holder variant is created if none) |
| `website_builder.chat_edit` | `WEBSITE_BUILDER_CHAT_EDIT` | `POST pages/[pageId]/ai/chat-edit` | Editor, AI drawer, tab สั่งแก้ | Answers an instruction as a patch; preview first, apply sends the previewed patch back without a model call |
| `website_builder.seo_meta` | `WEBSITE_BUILDER_SEO_META` | `POST pages/[pageId]/ai/seo` | Editor, AI drawer, tab SEO | Proposes title, description and focus keyword; preview first, apply writes the (possibly edited) values without a model call |

Read-only lists that call no model: `GET projects/[id]/variants`, `GET projects/[id]/ai/jobs` (shown in the project page section "ประวัติการเรียก AI"), `POST projects/[id]/variants/[variantId]/select`.

The earlier design listed more operations (`design_md_analysis`, `reference_analysis`, `design_generation`, `design_variant`, `design_refinement`, `sitemap_generation`, `website_generation`, `page_generation`, `section_generation`, `ai_edit`, `image_generation`, `visual_qa`). None of them exists in code; they are not planned work, only the original wish list.

Rule of the screens: nothing calls a model on load or automatically. The only requests made on opening a section are the two GET lists. Every button that calls a model sits next to the line "เรียก AI มีค่าใช้จ่าย ระบบบันทึกในหน้า AI Cost".

## 3. The additive change (done)

The three edits below were made; the test table in `ai-cost-modules.test.ts` does not yet have a `WEBSITE_BUILDER_*` pair (checked 2026-11-29), so step 3 is still open.

Three edits in one existing file, `src/lib/ai-cost-modules.ts`, plus test entries. Nothing is removed or renamed.

1. In `AI_COST_MODULES`, add `{ key: "website_builder", label: "Website Builder" }` immediately before the final `other` entry. It must stay before `other`, because `OTHER` is read from the last position.
2. In `RULES`, add one rule:
   `{ test: (t) => t.startsWith("WEBSITE_BUILDER.") || t.startsWith("WEBSITE_BUILDER_"), key: "website_builder" }`.
   The test runs on the upper-cased type, so `website_builder.page_generation` becomes `WEBSITE_BUILDER.PAGE_GENERATION` and matches the first prefix. The underscore form is accepted as well so that either spelling groups correctly. This is needed because every existing rule uses an underscore prefix, and a dotted name would otherwise fall to `other`.
   No existing rule can match these names first (no existing rule starts with `WEBSITE_BUILDER`), so the rule can sit anywhere in the list. Place it next to the other module prefixes.
3. In `src/lib/ai-cost-modules.test.ts`, add one expected pair per operation in the table above (all mapping to `website_builder`). The existing checks then cover "key is in the list and has a label".

Backward compatibility:

- Existing job types map exactly as before: the new rule matches only the new prefix.
- Existing rows in `AIJob` are not touched; no migration and no SQL.
- The filter parser accepts `?module=website_builder` automatically because it reads the list.
- One visible side effect: the chart colour is chosen by the module's index in the list. `other` moves from index 12 to index 13, so the colour of "other" changes, and the colours of all other modules stay the same. If the owner wants even that avoided, the colour function would need a fixed colour per key, which is a larger change and is not proposed here.

The change is made in `ai-cost-modules.ts` (two added lines; the third existing file changed after `prisma/schema.prisma` and `AppSidebar.tsx`). Its test file `ai-cost-modules.test.ts` is outside the module and was not edited, so it has no `website_builder` case yet; adding one needs the owner's approval (FILE_CHANGE_MANIFEST.md).

## 4. Which call sites must log

Rule: every place that sends a request to a paid model, or to any paid external service, must call `logAIJob` exactly once per request, whether the request succeeds or fails.

- Each operation in section 2 logs from the server-side function that performs the call, not from the browser and not from the API route wrapper. That keeps one log per real call even when a route retries or a job resumes.
- Retries that reach the model are separate calls and log separately.
- Fields to set:
  - `organizationId` and `createdById` from the module context (`WbCtx`).
  - `jobType`: the operation name above.
  - `modelProvider`: `openrouter`. `modelName`: the model actually used.
  - `status`: `SUCCESS` or `FAILED`, with `errorMessage` on failure (logAIJob trims it to 500 characters).
  - `tokenUsed` and `estimatedCost` from the OpenRouter usage returned by `orChat`. Image generation uses the cost the image path returns.
  - `inputSummary`: a short non-secret description (for example "page=about project=<wb project id>"). It is trimmed to 3,000 characters. It must never contain an Application Password, a preview token or a customer document body.
- As built: `runAiJob` (`ai/server.ts`) writes the AI Cost row before the first model call and updates it after every call, so money already spent is on record even if the request is killed. The Website Builder ids go into `inputSummary` as `project=`, `customer=` and `page=`.
- `projectId` must be left empty. `AIJob.projectId` is a foreign key to the SEO `Project` table, and Website Builder projects are a different table (`wb_projects`). Passing a `wb_` id would fail. The Website Builder project id goes into `inputSummary` instead. The same applies to `articleId`.
- The module's own `wb_ai_jobs` table holds progress and results of a task. It is not a substitute for the `AIJob` row; both are written.
- The OpenRouter trace name should follow `mars_<client>_<action>`, with the action matching the operation name's last part, so the provider-side label and the AI Cost row agree.

## 4.1 Where the cost is shown

- AI Cost page (existing, admins only): every Website Builder call appears under the module "Website Builder", in baht.
- Project page, section "ประวัติการเรียก AI" (`GET projects/[id]/ai/jobs`): the list of calls of that project with tokens, plus one totals line for all calls of the project (not only the listed ones). Amounts are in baht, converted with the same fixed rate as the AI Cost page (`fmtThb` / `USD_TO_THB` from `src/lib/ai-cost-format.ts`, imported read-only); the database keeps USD.
- Same rule as the AI Cost page: only admins get amounts. For everyone else the route sends `costUsd: null` and `showCost: false` (`aiJobs` in `ai/routes-server.ts`), so the amount never reaches the browser; token counts stay visible.

## 5. Calls that must not log

- A push to WordPress makes no AI call. Freeze, asset upload, compile, package, send, verify and rollback are deterministic (`deploy-server.ts`, `deploy-build.ts`). They write `wb_deployments` rows and no `AIJob` rows.
- QA makes no AI call: the structural check (`qa-server.ts`) fetches the pushed pages and compares facts in code, and the pixel comparison runs on the operator's machine (`scripts/wb-visual-qa.mjs`).
- Handover and disconnect (`handover-server.ts`) make no AI call.
- Template import, Figma and Stitch hand-off in both directions are deterministic conversions and make no AI call.
- Reading a DESIGN.md with `design-md.ts` is deterministic and free. It logs nothing.
- Validator and patch engine runs log nothing.

Checked 2026-11-29: the only file in the module (library, routes, screens, scripts) that calls a model is `ai/server.ts`; a search for `orChat`, `orImage`, `openRouterCaller` and `startAIJob` finds no other code file. So every paid call of the module passes `runAiJob` and gets its AI Cost row.

A useful check after phase 9: a full push of a project adds zero `AIJob` rows with a `WEBSITE_BUILDER` prefix.

## 6. One key, no duplicate settings

AI goes through the existing OpenRouter path (`src/lib/openrouter.ts`), which uses the single system key. The module adds no key setting. A per-operation model choice may be stored in `wb_settings` (value is a model id, not a secret). Defaults come from the existing OpenRouter model configuration. This keeps cost control in one place and avoids a second place where a key can leak.

## 7. Acceptance test for this integration (when built)

Nothing in this list has been run against a real model yet.

1. `npx tsx src/lib/ai-cost-modules.test.ts` passes with the new pairs (pairs not added yet).
2. A local run of one `website_builder.company_analysis` call on a fixture customer writes one `AIJob` row with `jobType` `website_builder.company_analysis`, status `SUCCESS`, a model name and a non-null token count, and the AI Cost page lists it under "Website Builder".
3. A forced failure writes one `FAILED` row and does not break the user flow.
4. A push of a fixture project writes no `AIJob` row.
5. A grep for `logAIJob` in `src/lib/website-builder/` finds a call next to every call to `orChat` and to any image-generation function.

## 8. Open points for the owner

- Confirm the label text "Website Builder" (the existing labels mix English and Thai).
- Confirm that the chart colour shift of the `other` group is acceptable.
- Decide whether the cost page should show a per-customer breakdown for this module (see also section 9).
- Decide whether `website_builder.website_generation` should log the whole run or only its child calls. This document says only real model requests log, so the orchestrating operation logs nothing itself unless it makes a request of its own; the owner may prefer a summary row.

## 9. Logging pattern for the future call sites

The pattern below describes intent. It is not code in the repository.

1. The server function receives `ctx` (organization, user), the operation name and the inputs.
2. It builds the OpenRouter request with a trace name `mars_<client>_<action>`, where the client part is the Website Builder customer's short name and the action part is the last word group of the operation.
3. It calls the model through `orChat` (or the image path for `.image_generation`).
4. In a `finally`-style block it calls `logAIJob` once with the outcome. A thrown error is logged as `FAILED` and then re-thrown.
5. It writes the result (a patch, a profile, a report) to the module's own tables. The `wb_ai_jobs` row stores progress and the result pointer; the `AIJob` row stores cost.
6. Only after the result passes the validator does it become a page version. A model answer that fails validation still cost money, so its call is logged as `SUCCESS` for the request and the validation failure is recorded in `wb_ai_jobs`.

Per-customer breakdown: the `AIJob` table has no column for the Website Builder customer. Options are to put `customer=<wb id>` into `inputSummary` and parse it later, or to join `wb_ai_jobs` to `AIJob` by time and operation. Neither is built. The first is cheaper and needs no schema change.

## 10. Risks

- Cost runaway: a full-site generation makes many calls (one per page and per section, plus critique and refinement). Phase 7 needs a per-project limit on calls and a visible estimate before the run, otherwise one click can spend a lot. This limit is not designed in detail yet.
- Silent gaps: if a developer adds a model call and forgets `logAIJob`, the cost does not appear. The grep check in section 7 is the guard; a lint rule is not proposed.
- Name drift: if an operation is renamed in code but not in the test table, the row falls to "other". The test table in `ai-cost-modules.test.ts` should list each operation by its exact name for this reason. Today the `AIJob` table has no field for the Website Builder customer, so it would have to be parsed from `inputSummary` or left out.
