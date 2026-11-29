# Website Builder: MVP Plan

This plan splits the Website Builder module into ten phases, numbered 0 to 9. Each phase has a goal, a list of deliverables, an exit test and a status. The status lines describe the repository as of 2026-11-29 and nothing more. Where a phase is partly done, the text says which part.

## Ground rules

1. The Proof of Concept (phase 4) must pass before any feature expansion. Feature expansion means phases 5 to 9. If the Proof of Concept fails, work stops and the failure is reported to the owner with the evidence. Nobody works around a failed step by adding more features on top of it.
2. One canonical Elementor-compatible component tree is the single source of truth. Every later phase reads and writes it through validated patches only (see ARCHITECTURE.md).
3. No AI call happens during a push to WordPress. A push is deterministic: compile, package, send.
4. The module is isolated. It has its own tables (`wb_*`), its own API folder and its own pages. It changes three existing files today (see FILE_CHANGE_MANIFEST.md).
5. Nothing is committed, pushed or deployed yet. The production database has no `wb_*` tables until the owner runs `scripts/sql/add-website-builder-tables.sql` by hand.
6. "Status" below never says a phase is complete unless its exit test has been run. Unit tests passing is stated as unit tests passing and nothing more.

## Phase 0: Research and documents

Goal: write down what Elementor, the Bridge plugin, the component tree and the database need to be, before code depends on guesses.

Deliverables:
- `docs/COMPONENT_SCHEMA.md`, `docs/ELEMENTOR_ENGINE_SPEC.md`, `docs/BRIDGE_API.md`, `docs/DATABASE_SCHEMA.md`.
- Research notes under `docs/REA_RESEARCH/`: `DESIGN_MD_SPEC.md`, `ELEMENTOR/`, `FIGMA/`, `GOOGLE_STITCH/`, `LOVABLE/`.
- The planning documents in this folder: MVP_PLAN, ARCHITECTURE, INTEGRATION_MAP, AI_COST_INTEGRATION, SECURITY, TEST_PLAN, FILE_CHANGE_MANIFEST.

Exit test: every claim about third-party behaviour is labelled with its basis (observed, documented, third-party, assumption), and every open question that needs a real WordPress site is listed as a Proof of Concept item.

Status: the four core specs and the research notes exist. The seven planning documents in this folder are written as part of this step. The Figma and Stitch research could not be driven logged-in, so those notes rely on official documentation only.

## Phase 1: Module shell and data

Goal: a signed-in team member can open the module, keep customers and projects, store WordPress connections and browse a Design Library.

Deliverables:
- Sidebar item "Website Builder" after Keyword Research, with eight sub-items.
- Pages: Overview, Customers, Website Projects, WordPress Connections, Settings, Design Library (gallery, detail, apply style with a new font and colour).
- API routes under `src/app/api/website-builder/` for customers, projects, wordpress, settings, design-library, overview and assets.
- Tables `wb_*` and the SQL file that creates them; Prisma models `Wb*` appended to `prisma/schema.prisma`.
- WordPress connection storage: Application Password encrypted before it is stored, masked username in every response, connection test through the SSRF-guarded fetch.
- Design Library import of reference DESIGN.md documents, with a deterministic reader (`design-md.ts`).

Exit test: against the local database only, the integration tests `foundation.itest.ts` and `design-library.itest.ts` run clean, and a manual walk through every page in a browser shows no error. The role CLIENT gets neither the menu item nor data.

Status: built and verified locally. The module shell and the pages Overview, Customers, Website Projects, WordPress Connections, Settings and Design Library work, including the gallery, the detail page and "apply style" with a new font and colour. 1,341 reference DESIGN.md documents are imported into the LOCAL database only. Client Reviews and Handover exist as placeholder pages. The production database has no `wb_*` tables.

## Phase 2: Canonical tree, validator and patch engine

Goal: a typed document format for pages that can be checked and changed safely, with no side effects.

Deliverables:
- `tree/` : types, catalogue of allowed components, ids, text safety, design tokens, the validator and the patch engine.
- Rules from COMPONENT_SCHEMA.md: stable node ids, a content hash, a responsive model for desktop, tablet and mobile, tokens via `__globals__` versus literals, text classes (plain, inline, rich).
- Patch format used by the AI and the editor, applied atomically: either every operation in a patch is valid or none is applied.

Exit test: unit tests for the validator and the patch engine pass, including rejection cases (HTML widget, forbidden setting keys, unknown node types, broken parent links).

Status: built. The canonical tree and validator are in `tree/`. On 2026-11-29 all 43 `*.test.ts` files under the module passed, including every `tree/` test file (TEST_PLAN.md section 2).

## Phase 3: Elementor compiler and package builder

Goal: turn a validated tree into native Elementor data and a site package, deterministically, with no network.

Deliverables:
- `elementor/compile.ts`: tree to Elementor elements, with a second validation pass over the output.
- `elementor/kit.ts`: design system to Elementor kit settings (global colours and typography).
- `elementor/site.ts` and `package.ts`: a site package with pages, kit, assets and a manifest with hashes.
- `bridge/client.ts`: the app-side client for the Bridge API, with one Idempotency-Key per logical request and a batched job driver.

Exit test: unit tests pass, and the compile output for the example tree in `tree/fixtures/example-tree.ts` is byte-identical on two runs.

Status: built. On 2026-11-29 `elementor/compile.test.ts` passed 20 / 20 and the kit, site package builder and Bridge client test files passed with the rest of the 43 unit files. The decompile direction (Elementor to tree) described in ELEMENTOR_ENGINE_SPEC.md section 5 is not part of this status line and is not claimed.

## Phase 4: Bridge plugin and Proof of Concept

Goal: prove, on real WordPress sites with real Elementor, that the chain tree to package to plugin to native Elementor works and that the customer can edit the result without MarsOS.

Deliverables:
- The plugin `marsos-website-bridge` (PHP) in `src/lib/website-builder/bridge-plugin/`.
- Routes: `/status`, `/capabilities`, `/validate-package`, `/import`, `/import/{id}`, `/rollback`, `/disconnect`.
- The 24-step Proof of Concept in TEST_PLAN.md, run against two local WordPress Playground sites.

Exit test: all 24 steps pass and the evidence is stored. The Proof of Concept must pass before feature expansion. If it fails, stop and report.

Status: the plugin (0.2.0) has the routes `/status` (with per-page drift), `/capabilities`, `/validate-package`, `/import`, `/import/{id}`, `/rollback` and `/disconnect`, and Yoast writing. Navigation menus, theme header/footer and Pro templates are not in the plugin. The 24 steps were not run and recorded one by one. The end-to-end run on three local Playground sites passed 12 / 12 (TEST_PLAN.md section 3a, CHECKLIST.md); it was not run on a real hosted WordPress. Whether this closes the gate is the owner's decision.

## Phase 5: AI Design Engine

Goal: from a company profile and a DESIGN.md, produce design direction and up to three homepage variants, critique them and refine the chosen one.

Deliverables:
- Company analysis (read the customer's own material, build a Company Profile).
- Design direction: a project DESIGN.md derived from a Design Library reference plus the profile.
- Up to three homepage variants, each a valid tree produced through patches.
- Critique pass and refinement pass over the chosen variant.
- Every AI call logged to AI Cost (see AI_COST_INTEGRATION.md).

Exit test: for a fixture company, three variants are generated, every one passes the validator, a critique is stored, a refinement patch applies cleanly, and the AI Cost page shows each call under the Website Builder category.

Status: code exists (`ai/`, `generate/`, the AI API routes under `src/app/api/website-builder/projects/[id]/ai/` and `.../variants/`), with AI Cost logging through `logAIJob`. Its unit and integration tests pass (TEST_PLAN.md). No paid AI call has been made; the exit test as written (fixture company, three variants, AI Cost page rows) is not recorded as run.

## Phase 6: Visual Editor

Goal: a person can change a page visually without breaking the tree.

Deliverables:
- A canvas rendering the tree with the draft renderer CSS contract (ELEMENTOR_ENGINE_SPEC.md section 6).
- Selection, text edit, reorder, responsive switch (1440, 768, 390), asset swap.
- Every edit emits a validated patch, with undo and redo from stored page versions.

Exit test: a scripted browser session edits text, moves a section and changes a colour token, and the resulting tree equals the expected tree.

Status: code exists (`src/components/website-builder/editor/`, the page routes under `src/app/api/website-builder/pages/[pageId]/`). Its logic tests pass (TEST_PLAN.md section 2). The scripted-browser exit test is not recorded as run.

## Phase 7: Full-site generation and AI chat edits

Goal: from the chosen direction, generate the sitemap and every page, then let a person change things by chatting.

Deliverables:
- Sitemap generation, page generation and section generation, each producing patches.
- AI chat edits: a message becomes a patch against the current tree, shown as a diff before it applies.
- Job progress in `wb_ai_jobs`; cost logging per call.

Exit test: a fixture project generates a five-page site, all pages validate, and three chat edits apply or are refused by the validator with a readable reason.

Status: code exists (`generate/`, `generate-server.ts`, the generate route and the chat-edit route). `generate.test.ts` and `generate-server.itest.ts` (8 passed) pass. The five-page exit test and real chat edits with a paid AI call are not recorded as run.

## Phase 8: Client preview, review and approval

Goal: the customer sees a private preview, leaves comments and approves a version.

Deliverables:
- Preview links that are private, revocable, expiring and noindex; the Client Reviews page for staff.
- Comments pinned to a node and a viewport.
- Approval that locks an immutable version (`wb_approvals`, `wb_page_versions`).

Exit test: an expired or revoked link returns no content; an approved version cannot be changed; a new edit creates a new version.

Status: code exists (`reviews-server.ts`, `reviews-public.ts`, `src/app/share/wb/`, the previews, comments and approvals routes). `reviews.itest.ts` (14 passed) and `reviews-public.itest.ts` (8 passed) pass on a local database. The end-to-end run locked a project through a preview link and client approval (12 / 12).

## Phase 9: Push, Visual QA, Handover and Disconnect

Goal: put the approved version on the customer's WordPress site, check it, then hand it over and remove all access.

Deliverables:
- Push of the locked version through the Bridge: snapshot, apply, verify, automatic rollback on failure.
- Visual QA: screenshots of source and destination at 1440, 768 and 390, compared, with an AI-assisted report only when requested.
- Handover: final QA, disconnect, plugin removal, Application Password revocation, a check that the old credential returns 401, and wiping the stored password.

Exit test: the Proof of Concept steps 10 to 24 pass on a clean destination site, then the same sequence passes on a real staging site with the owner present.

Status: code exists for push (`deploy-server.ts`, `deploy-build.ts`), Visual QA (`scripts/wb-visual-qa.mjs`, `qa-server.ts`, the `qa` routes), handover (`handover-server.ts`) and the file-based Figma and Stitch hand-off (`interop/`, `interchange-server.ts`). On local Playground sites the end-to-end run passed 12 / 12, including a FINAL push and a handover with DISCONNECT and REVOKE, and Visual QA passed 12 / 12 shots within 2%. Not run on a real staging WordPress, and not with a real Figma or Stitch file.

## What is explicitly out of the MVP

- Any MarsOS-specific widget or shortcode on the customer's site.
- Any arbitrary HTML or React converted to Elementor after the fact.
- Runtime calls to the Figma or Stitch APIs.
- Pro-only Elementor features beyond what the compatibility matrix lists as supported.
