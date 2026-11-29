# Website Builder: Allowed File-Change Manifest

This manifest lists every file the Website Builder module may change or create. Anything not on it needs the owner's explicit approval before it is touched. It is the reference for reviewing `git status` and `git diff` before a commit.

State at the time of writing, from `git status` on branch `feature/website-builder`: three modified tracked files, several untracked new paths, nothing committed. The untracked `.archify/`, `graphify-out/` and `undefined/` folders also appear in `git status`; they are not part of this module and must not be added to a Website Builder commit.

## 1. Existing files modified

Exactly three today: `prisma/schema.prisma`, `src/components/layout/AppSidebar.tsx` and `src/lib/ai-cost-modules.ts` (all additions, no removed line; `git diff --numstat` shows 436, 25 and 2 added).

| File | Change | Size | Why it is allowed |
| --- | --- | --- | --- |
| `prisma/schema.prisma` | Appended `Wb*` models. Additions only; the diff has no removed line. | 436 lines added | The module needs its models in the shared schema file. No existing model is edited and no `@relation` points to an existing model. |
| `src/components/layout/AppSidebar.tsx` | One menu entry "Website Builder" after Keyword Research, three icon imports, one import of `canUseWebsiteBuilder`. | 25 lines added | The module needs a sidebar item. The entry shows only for roles allowed by `canUseWebsiteBuilder`. |
| `src/lib/ai-cost-modules.ts` | Additive: one module entry `website_builder` ("Website Builder") before `article_lab`, and one rule for the prefixes `WEBSITE_BUILDER_` and `WEBSITE_BUILDER.`. | 2 lines added | The AI Cost page needs a category for the module. Details are in AI_COST_INTEGRATION.md. |

Check before commit: `git diff --stat` must show only these three tracked files, and `git diff` on each must contain no removed lines.


## 2. Existing file that is not changed

`src/lib/ai-cost-modules.test.ts` exists and is not modified in `git status`. If it is edited to add expected pairs for the new prefixes, it counts as a fourth existing file and needs the owner's approval.

## 3. New files and folders

### 3.1 Top-level paths outside the module folders

| Path | Purpose |
| --- | --- |
| `scripts/sql/add-website-builder-tables.sql` | Creates the 19 `wb_*` tables with `CREATE TABLE IF NOT EXISTS`, no foreign keys, inside one transaction. Run by hand by the owner. Not run on production yet. |
| `scripts/wb-apply-local-sql.mjs` | Applies the SQL file to the LOCAL database only; refuses to run unless both `DATABASE_URL` and `DIRECT_URL` contain `127.0.0.1`. |
| `scripts/wb-import-design-md.ts` | Imports the reference DESIGN.md ZIP into the Design Library of the LOCAL database; the ZIP is read in memory and nothing is written until every manifest row matches its file size and SHA-256 (1,341 documents are in the local database only). |
| `scripts/wb-pack-bundles.ts` | Packs the two downloadable plugins (Figma plugin and the WordPress Bridge plugin) into deterministic zips written as base64 into generated modules under `src/lib/website-builder/bundles/`. No network. |
| `scripts/wb-visual-qa.mjs` | Visual QA command-line script: captures the MarsOS preview and the WordPress page at 1440 / 768 / 390 and compares the pixels. For a page on `elementor_header_footer` it compares only the Elementor content region and writes a note on the shot. |
| `scripts/wb-visual-qa-lib.mjs` | Pure helpers for the Visual QA script (argument parsing, plan validation, PNG decode and encode, pixel comparison, report assembly; viewports 1440 / 768 / 390), including `themeChrome` and `cropRows` (leave the WordPress theme header and footer out of the comparison). |
| `scripts/wb-visual-qa.test.mjs` | Tests for the Visual QA script and its helpers (18 / 18 passed on 2026-11-29; the browser test is skipped when no Chromium is available). |

### 3.2 The four module folders

| Folder | Contents |
| --- | --- |
| `src/lib/website-builder/` | server and data code, `tree/`, `elementor/`, `bridge/`, `bridge-plugin/` (PHP source), `docs/` (these documents), tests |
| `src/app/(app)/website-builder/` | pages: overview, customers, projects (with pages, push, review, handover and hand-off screens), design-library, reviews, wordpress, handover, settings, with `layout.tsx` and `loading.tsx`; the public review page is in `src/app/share/wb/` |
| `src/app/api/website-builder/` | API routes: assets, comments, customers, deployments, design-library, downloads, handovers, overview, pages, previews, projects, reviews, settings, wordpress |
| `src/components/website-builder/` | client components, with sub-folders such as `ai/`, `design-library/`, `editor/`, `handoff/`, `handover/`, `pages/`, `push/` and `reviews/` |

New files inside these four folders are allowed without further approval, provided they follow the rules in section 5.

### 3.3 Files in the renderer and compiler (one line each)

All under `src/lib/website-builder/`.

| File | Purpose |
| --- | --- |
| `render/document.ts` | Preview renderer: builds the Elementor-shaped markup and the CSS (base sheet, kit properties, per-node rules) from the resolved document. See ELEMENTOR_ENGINE_SPEC.md section 6a. |
| `render/page.ts` | Preview page: wraps the rendered document with the `wb-reset`, `wb-css` and (edit mode) `wb-edit` style elements. |
| `render/render.test.ts` | Tests for the preview renderer. |
| `elementor/emitters.ts` | Table-driven emitters per catalogue type, including `enforceWidgetDefaults` (stops Elementor control defaults from leaking) and the per-field `noPrune` flag. |
| `elementor/compile.ts` | Compiler entry: validate, resolve, emit, enforce defaults (calls `enforceContainerDefaults` and `enforceWidgetDefaults`), assert, hash. |
| `elementor/compile.test.ts` | Tests for the compiler. |

## 4. Protected modules that must not change

None of the following may be edited, renamed, reformatted or have a dependency changed because of this module:

- News & Update
- SEO SME (including Content Studio)
- Upload Article
- PBN Backlinks
- Backlink Management
- Compliance Checker
- Brand Radar
- LINE Tracking
- Keyword Research
- Article
- Studio
- the existing Settings pages

Their code, API routes, tables, prompts and styles are out of reach. One read-only reuse exists today: `net.ts` imports `checkCredentialUrl` and `safeFetch` from `src/lib/upload-article/safe-fetch.ts`. Importing is allowed; editing that file for the module is not. If the module ever needs a different behaviour from that helper, it gets its own copy inside `src/lib/website-builder/` after the owner agrees, or the owner approves a change to the shared file.

Other shared files the module only imports and never edits: `src/lib/auth.ts`, `src/lib/prisma.ts`, `src/lib/crypto.ts`, `src/lib/login-policy.ts`, `src/lib/openrouter.ts`, `src/lib/logAIJob.ts`, `src/components/ds/*`, `src/components/ui/*`, `src/lib/utils.ts`, `src/middleware.ts`.

## 5. Rules for any change

1. Any other existing file needs the owner's explicit approval first. That includes configuration (`package.json`, `next.config.*`, `tsconfig.json`, lint and CI files, `.env*`, `vercel.json`), shared components, shared libraries and other modules' tables.
2. No new dependency without approval. The module currently uses no package that the app does not already have; check `package.json` shows no change in the commit.
3. New tables are named `wb_*` and models `Wb*`. No foreign key to existing tables, no change to existing tables.
4. SQL is a separate file run by hand. `prisma db push`, `prisma migrate` and any other Prisma CLI command that writes must not be run: `.env.local` points at production.
5. Nothing is committed, pushed or deployed on the strength of this document. Commit, push and deploy follow the project's own rules and the owner's instruction.
6. Tests live next to the code they test (`*.test.ts`, `*.itest.ts`). Tests are never disabled or weakened to make a change pass.
7. The plugin folder `src/lib/website-builder/bridge-plugin/` is part of the module. It is under active change by one worker at a time; do not edit it from a second task.
8. Secrets never enter any file in the manifest. Test credentials come from environment variables.

## 6. How to verify this manifest

Run these read-only commands from the project root before any commit:

- `git status --short`: tracked changes must be only the three files in section 1. Untracked entries must be within section 3. Anything else is a stop-and-ask.
- `git diff --stat`: confirm line counts match section 1 (436, 25 and 2 added, zero removed).
- `git diff -- prisma/schema.prisma | grep '^-'`: expect only the `--- a/` header line.
- `git ls-files --others --exclude-standard`: list new files and confirm each is inside an allowed path.
- A search for imports of `website-builder` outside the four folders and `AppSidebar.tsx` should find nothing else.

## 6a. Per-folder notes

- `src/lib/website-builder/`: pure modules (`tree/`, `elementor/`, `design-md.ts`) must stay free of I/O and of imports from `@/lib/auth`. The `*-server.ts` files talk to the database; only `server.ts` reads the session.
- `src/lib/website-builder/docs/`: documentation only. These seven planning files and the four core specs are allowed here. No generated report files elsewhere.
- `src/lib/website-builder/bridge-plugin/`: PHP source and its README. No built zip is committed (the README says so).
- `src/app/(app)/website-builder/` and `src/app/api/website-builder/`: every route and page checks `canUseWebsiteBuilder` through `requireWb`, `getWbCtx` or the layout.
- `src/components/website-builder/`: components for this module only. A shared component must not be edited to suit the module; build a local one instead.
- `scripts/`: the module scripts only (`wb-*`). Other scripts in that folder are not touched.

## 6b. Counts to quote when reporting

- Modified tracked files: 3 (`prisma/schema.prisma` with 436 added lines, `src/components/layout/AppSidebar.tsx` with 25 added lines, `src/lib/ai-cost-modules.ts` with 2 added lines).
- New `wb_*` tables in the SQL file: 19.
- New top-level script files listed in section 3.1: 6 (`wb-apply-local-sql.mjs`, `wb-import-design-md.ts`, `wb-pack-bundles.ts`, `wb-visual-qa.mjs`, `wb-visual-qa-lib.mjs`, `wb-visual-qa.test.mjs`), plus 1 SQL file.
- New module folders: 4.

## 6c. Examples of changes that need approval first

- Adding a Website Builder entry to a shared settings page or to the Activity Logs list.
- Editing `src/middleware.ts` to allow or protect the new paths.
- Adding a package to `package.json`, for example a screenshot or diff library for Visual QA.
- Changing `src/lib/upload-article/safe-fetch.ts` so the SSRF guard behaves differently.
- Adding a model or a key setting to the shared OpenRouter configuration.
- Editing `src/components/ai-cost/AiCostChart.tsx` to give the new category a fixed colour.
- Any change to an existing table, including adding a column to `AIJob`.

Each of these is a reasonable future need. None is approved. Ask, wait for a written answer, then change.

## 7. Open items for the owner

- Confirm that the `src/lib/ai-cost-modules.ts` change (2 added lines) is approved.
- Decide what to do with the untracked `.archify/`, `graphify-out/` and `undefined/` folders so they do not end up in the commit by accident. The `undefined/` folder name looks like a script wrote to a path built from an unset variable; its source was not investigated here.
- Decide when the SQL file runs on production. Until then the module shows its "storage missing" message there.
- Decide the gate for the Proof of Concept steps that need not-yet-built features (TEST_PLAN.md section 6).
