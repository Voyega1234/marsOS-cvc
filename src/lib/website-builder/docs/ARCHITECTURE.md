# Website Builder: Architecture

This document describes how the pieces of the Website Builder module fit together and which rules keep them apart. It separates the design from the state of the code: the "Status" section at the end lists what exists today.

## 1. The central rule

There is one canonical component tree per page. It is Elementor-compatible: every node maps onto a native Elementor container or widget from the allowed catalogue (COMPONENT_SCHEMA.md section 3). This tree is the single source of truth for the page.

Every engine reads and writes the tree and nothing else:

- the AI Design Engine (company analysis, design direction, variants, critique, refinement, full-site generation);
- the Visual Editor Engine (clicks and drags in the browser);
- the Elementor Compatibility Engine (compile to Elementor, and later decompile);
- the DESIGN.md engine (reads reference documents, produces design tokens);
- AI chat edits.

No engine writes the tree directly. Each one produces a patch (COMPONENT_SCHEMA.md section 7). The patch engine validates the whole patch against the validator, applies it all or not at all, and records a new page version. A bad patch changes nothing and returns a list of reasons.

What follows from this rule:

- No arbitrary HTML or React is converted afterwards. If an engine cannot express something with catalogue nodes, it cannot have it.
- No single HTML widget holds a whole page. The `html` widget is rejected by the validator (code E-050) and by the compiler and by the plugin.
- No MarsOS-specific widget or shortcode lands on the customer's WordPress site. The result is native Elementor data. The only shortcodes the plugin accepts are three form shortcodes (Contact Form 7, WPForms, Fluent Forms) with a numeric id, and only when that form plugin is active.
- A page that the customer edits in Elementor afterwards stays a normal Elementor page. Removing MarsOS removes nothing from the site.

## 2. Flow, end to end

```
Company Profile  +  DESIGN.md (reference from Design Library, or uploaded)
        |
        v
  AI Design Agent  ------------------------------>  AI Cost log (each call)
        |
        v
  design variants (up to 3 homepage trees)
        |
        v
  chosen direction  -->  project DESIGN.md (wb_design_systems)
        |
        v
  full-site generation (sitemap, pages, sections)    [patches only]
        |
        v
  critique  -->  refinement patches
        |
        v
  visual editing (Visual Editor, AI chat)            [patches only]
        |
        v
  client preview and approval  -->  locks an immutable version
        |
        v
  deterministic compile (tree -> Elementor JSON, kit, assets)   [no AI]
        |
        v
  package (manifest + hashes)                                    [no AI]
        |
        v
  MarsOS Website Bridge plugin (HTTPS, Application Password)
        |
        v
  WordPress + native Elementor
        |
        v
  Handover and Disconnect (QA, disconnect, remove plugin, revoke password)
```

Everything above the line "client preview and approval" may use AI and may change the tree. Everything below it is deterministic and works only from the locked version. A push makes no AI call. A push can therefore be repeated and gives the same result for the same version and the same site.

## 3. Engines and where they live

| Engine | Job | Files today |
| --- | --- | --- |
| Canonical tree and validator | Types, catalogue, ids, text safety, tokens, validation | `src/lib/website-builder/tree/` |
| Patch engine | Apply validated patches, all or nothing | `tree/patch.ts`, `tree/patch-types.ts` |
| DESIGN.md engine | Read reference documents deterministically; every CSS-bound value is sanitised | `design-md.ts`, `design-library-server.ts`, `design-system-server.ts` |
| Elementor Compatibility Engine | Compile tree, build kit and package | `elementor/compile.ts`, `kit.ts`, `site.ts`, `package.ts`, `emitters.ts`, `values.ts` |
| Bridge client | App side of the Bridge API: auth header, Idempotency-Key, job driver | `bridge/client.ts`, `bridge/client-types.ts` |
| Bridge plugin | Customer side: validate, snapshot, apply, verify, rollback | `bridge-plugin/marsos-website-bridge/` (PHP) |
| Network guard | SSRF guard and HTTPS rule for customer sites | `net.ts` |
| AI Design Engine | Company analysis, design direction, variants, copy, SEO, critique, chat edit; every output is a patch; AI Cost logging | `ai/` (`operations.ts`, `server.ts`, `routes-server.ts`), `generate/`, `generate-server.ts`. No paid AI call has been made |
| Visual Editor Engine | Canvas, layers, inspector, versions | `src/components/website-builder/editor/` |

The plugin's allow-list file (`includes/allowlist.php`) is today a hand-written PHP copy of the TypeScript catalogue. The design intent in that file's header is to generate it from `tree/catalogue.ts`. That generation step does not exist yet, so the two copies must be kept in step by hand until it does.

## 4. Folder map

```
src/lib/website-builder/
  access.ts                 who may use the module (every role except CLIENT)
  server.ts, util.ts        session context, error mapping, JSON helpers
  net.ts                    HTTPS and SSRF rules for WordPress calls
  connections-server.ts     WordPress connections (encrypted Application Password)
  customers-server.ts, projects-server.ts, overview-server.ts, settings-server.ts
  design-library-server.ts, design-library-types.ts, design-system-server.ts
  design-md.ts              deterministic DESIGN.md reader
  assets.ts, assets-server.ts, zip-read.ts, steps.ts, types.ts, validate.ts
  tree/                     canonical tree, validator, patch engine, fixtures
  elementor/                compiler, kit, site package builder
  bridge/                   Bridge API client
  bridge-plugin/            WordPress plugin source (PHP)
  docs/                     specs and plans (this folder)
src/app/(app)/website-builder/   pages: overview, customers, projects, design-library,
                                 reviews, wordpress, handover, settings
src/app/api/website-builder/     routes: assets, comments, customers, deployments, design-library,
                                 downloads, handovers, overview, pages, previews, projects,
                                 reviews, settings, wordpress
src/components/website-builder/  client components, design-library/ sub-folder
scripts/sql/add-website-builder-tables.sql
scripts/wb-apply-local-sql.mjs   applies the SQL to the local database only
scripts/wb-import-design-md.ts   imports reference DESIGN.md documents
```

Rules for the folders: the `*-server.ts` files import nothing from `@/lib/auth`, so database code can be tested without a session (the session is read only in `server.ts`). Pure modules (`tree/`, `elementor/`, `design-md.ts`) do no I/O.

Browser-bundle rule: files under `src/lib/website-builder/tree/` and `render/document.ts` also run in the browser, so they must not import `node:` built-ins (for example `node:crypto`); `tree/sha256.ts` and `tree/ids.ts` exist for that reason. Test files (`*.test.ts`) are not bundled and may import `node:test` and `node:assert`.

### API routes: deployment targets

The full route list is the folder `src/app/api/website-builder/`. One route that no other document describes:

`PUT /api/website-builder/projects/[id]/deployments/targets` (`setProjectTarget` in `deploy-server.ts`). It points a project at a WordPress connection.

- Body: `{ "kind": "PREVIEW" | "FINAL", "connectionId": "<id>" | null }`. `null` clears the target. An empty string is refused.
- Response 200: `{ "targets": DeployTargets }` (the current preview and final targets and the connections each may use).
- A connection of type preview can only be the `PREVIEW` target, and a real-site connection only the `FINAL` target. A connection that belongs to another customer, or is revoked, is refused.
- Errors: 400 for a bad `kind` or an empty `connectionId`; 404 when the project or connection is not found; 409 `E_CONNECTION` for a closed (archived or handed over) project, a connection of the wrong type or customer, or a `FINAL` change after a real-site push is `DONE` (roll it back first); 409 `E_PUSH_ACTIVE` (with `activeDeploymentId`) while a push of the project is still running on the current site.
- The project revision is not changed by this call.

Related rule, enforced when a push is created (`createDeployment`, `POST .../projects/[id]/deployments`): a `FINAL` push needs a project that the client has approved and that is locked. Otherwise the call fails with 409 `E_NOT_APPROVED`. A `PREVIEW` push needs no approval.

## 5. Data ownership

All data of the module lives in tables named `wb_*`, in the same schema as the rest of the app (`plans_seo_pipeline`). Prisma models are `Wb*`, appended at the end of `prisma/schema.prisma`.

- There is no foreign key and no Prisma relation to any SEO table (Organization, User, Project, Client). Links are plain text id columns such as `customerId`, `projectId` and `createdById`.
- There are no foreign keys between `wb_*` tables either. Code that reads them must tolerate a missing table.
- Website Builder "customers" and "projects" are its own records. They are not the SEO `Client` and `Project` models and must never be joined with them.
- Every table carries `organizationId` and every query filters by it.
- JSON is stored as TEXT. Page versions, approvals and asset rows are append-only.
- Table list: `wb_customers`, `wb_company_profiles`, `wb_projects`, `wb_design_library`, `wb_design_systems`, `wb_design_variants`, `wb_assets`, `wb_asset_blobs`, `wb_pages`, `wb_page_versions`, `wb_ai_jobs`, `wb_previews`, `wb_comments`, `wb_approvals`, `wb_wp_connections`, `wb_deployments`, `wb_handovers`, `wb_settings`, `wb_interchanges`. Details are in DATABASE_SCHEMA.md.

The customer's WordPress site owns its own copy after a push. The module keeps no live link to it once Handover and Disconnect is complete.

## 6. The Bridge boundary

The only channel to the customer's site is the REST API of the plugin, plus a few core WordPress REST calls (plugin deactivate and delete, application password revoke). Both use an Application Password over HTTPS. The plugin is a thin applier: it receives a package whose content it re-validates against its own allow-list, takes a snapshot, applies, verifies by reading back, and rolls back on failure. It has no route that accepts PHP, SQL or a file path. See BRIDGE_API.md and SECURITY.md.

## 7. Figma and Google Stitch hand-off

The hand-off is optional and file-based. Neither service is called at runtime. If both are unreachable, editing, compiling and pushing work unchanged.

- Out: MarsOS writes a package (tree-derived design description, DESIGN.md, screenshots, assets) that a designer opens in Figma, or that a person pastes into Stitch. The Figma side would be a plugin that the designer runs by hand; the Stitch side is the ZIP and DESIGN.md exchange.
- In: the designer or Stitch produces a file (a JSON export from a Figma plugin, or a Stitch ZIP with `code.html`, `DESIGN.md` and a screenshot). MarsOS reads the file as untrusted input, maps what it can onto catalogue nodes, and produces a patch. What cannot be mapped is dropped and reported.
- The imported result is never trusted: it passes the same validator and patch engine as everything else. Provenance is stored in `wb_interchanges`.
- Basis: `docs/REA_RESEARCH/FIGMA/INTEROP_SPEC.md` and `docs/REA_RESEARCH/GOOGLE_STITCH/INTEROP_SPEC.md`. Those documents come from official documentation; nothing in them was tested against a live Figma or Stitch account.

## 8. Failure and isolation properties

- A validator or patch failure leaves the page unchanged.
- A failed import on the customer's site is rolled back from the snapshot by the plugin, and the app records the deployment as failed.
- One import job runs per site at a time (single-job lock in the plugin).
- A failure in the module cannot break other modules: it shares only the sidebar, the session helper, the database connection and the AI cost table (INTEGRATION_MAP.md).

## 9. Status

Last updated 2026-11-29. Measured on the lead's local machine only; details in TEST_PLAN.md and CHECKLIST.md.

- Built: module shell and every page under `src/app/(app)/website-builder/` (overview, customers, projects with pages / editor / push / review / handover / hand-off, design library, reviews, WordPress connections, handover, settings); tree and validator, patch engine, Elementor compiler, kit and site package builder, Bridge client; AI Design Engine routes and AI Cost logging; full-site generation; preview renderer; client preview and approval; push, rollback and Visual QA; handover; file-based Figma and Stitch hand-off. 1,341 reference DESIGN.md documents are in the LOCAL database only.
- Bridge plugin 0.2.0: status (with per-page drift), capabilities, validate-package, import (begin, part, commit, step, cancel), job status, manual rollback and disconnect routes, Yoast writing. Not in this version: navigation menus, Hello header/footer, Pro templates.
- Preview renderer (`render/document.ts`, `render/page.ts`) mirrors Elementor's own box model; see ELEMENTOR_ENGINE_SPEC.md section 6a and CHECKLIST.md. It is still non-authoritative. `scripts/wb-visual-qa.mjs` compares it with the real page at 1440 / 768 / 390 on the operator's machine.
- Tests (2026-11-29): all 43 `*.test.ts` files pass; 14 `*.itest.ts` files pass against a local Postgres; `scripts/wb-visual-qa.test.mjs` 18 / 18. End-to-end run against three local WordPress Playground sites: 12 / 12 steps pass (CHECKLIST.md).
- Not tested anywhere: a real hosted WordPress, other Elementor or theme versions, real Figma or Google Stitch export files, real paid AI calls. The Figma plugin source exists (`interop/figma/plugin/`) but has never been run inside the real Figma application.
- Nothing is committed, pushed or deployed. Nothing has been applied to a production database.
