# Website Builder: Test Plan

This plan describes the test layers, lists the test files that exist, and gives the 24-step Proof of Concept. Pass results below were measured on 2026-11-29 on the lead's local machine only. They are not results from a real hosted WordPress.

## 1. Layers

| Layer | File pattern | Needs | Run with |
| --- | --- | --- | --- |
| Unit | `*.test.ts` | nothing; pure code, `node:test` | `npx tsx <file>` |
| Local-database integration | `*.itest.ts` | local Postgres on `127.0.0.1` only | `DATABASE_URL=... DIRECT_URL=... npx tsx <file>` (command in the file header) |
| Plugin end-to-end | scripts in the plugin folder | local WordPress Playground sites with Elementor | manual or scripted fetch; see `bridge-plugin/README.md` |
| Visual checks | screenshots | a browser, the same page at three widths | manual first, then scripted |
| Proof of Concept | 24 steps below | two local WordPress sites | by the implementing developer with the owner's go-ahead |

Rules for every layer:

- Never connect to the production database. `.env.local` points at production; integration tests take an explicit local URL and the files use random organization ids and clean up after themselves. The local database host is `127.0.0.1`.
- No test reads or prints a real credential. WordPress credentials for end-to-end runs come from environment variables.
- A test that needs the network to a third party is not a unit test.
- A test is never disabled or loosened to make a run pass.

## 2. Unit tests that exist

Result on 2026-11-29: all 43 `*.test.ts` files under `src/lib/website-builder/` and `src/components/website-builder/` pass. Named counts that were measured: `render/render.test.ts` 20 / 20, `elementor/compile.test.ts` 20 / 20 (after the compiler default and `noPrune` changes, ELEMENTOR_ENGINE_SPEC.md section 1), and `scripts/wb-visual-qa.test.mjs` 18 / 18 (project root `scripts/`). Per-file test counts for the other files were not recorded in this pass, so none are listed.

| Area | Files (under `src/lib/website-builder/` unless a full path is given) |
| --- | --- |
| Canonical tree, validator, patch engine, text safety, tokens, ids, hash | `tree/validate-tree.test.ts`, `tree/patch.test.ts`, `tree/canonical.test.ts`, `tree/text.test.ts`, `tree/ids.test.ts`, `tree/tokens.test.ts`, `tree/sha256.test.ts` |
| Elementor compiler, kit, site package builder | `elementor/compile.test.ts`, `elementor/kit.test.ts`, `elementor/site.test.ts` |
| Preview renderer | `render/render.test.ts` |
| Bridge client and server side | `bridge/client.test.ts`, `bridge-server.test.ts` |
| DESIGN.md, design system, bundles | `design-md.test.ts`, `design-system-resolve.test.ts`, `bundles/bundles.test.ts` |
| Input validation, network rules, steps, ZIP read and write | `validate.test.ts`, `net.test.ts`, `steps.test.ts`, `zip-read.test.ts`, `zip-write.test.ts` |
| AI engine and page generation | `ai/cost-guard.test.ts`, `ai/operations.test.ts`, `ai/parse.test.ts`, `generate/generate.test.ts` |
| Push, QA and handover logic | `deploy-build-logic.test.ts`, `deploy-logic.test.ts`, `qa-logic.test.ts`, `handover-logic.test.ts` |
| Figma and Stitch hand-off | `interop/figma/export.test.ts`, `interop/figma/import.test.ts`, `interop/figma/plugin/core.test.ts`, `interop/stitch/export.test.ts`, `interop/stitch/import-html.test.ts`, `interop/stitch/tailwind.test.ts` |
| Screen logic (`src/components/website-builder/`) | `ai/ai-logic.test.ts`, `design-library/import-plan.test.ts`, `editor/editor-logic.test.ts`, `editor/inspector-logic.test.ts`, `editor/versions-logic.test.ts`, `handoff/handoff-logic.test.ts`, `push/push-logic.test.ts`, `reviews/reviews-logic.test.ts` |
| Visual QA script | `scripts/wb-visual-qa.test.mjs` |

To run one file: `npx tsx src/lib/website-builder/tree/validate-tree.test.ts`. To run all unit files: loop over `find src/lib/website-builder src/components/website-builder -name '*.test.ts'`.

What each unit area must keep covering:

- Validator: every rule code in COMPONENT_SCHEMA.md section 6 has at least one failing and one passing case. The `html` widget, `__dynamic__`, `custom_css` and `_attributes` are covered.
- Patch engine: atomic apply (a failing operation leaves the tree unchanged), stale-hash refusal, idempotent replay.
- Compiler: determinism (same tree, same bytes), responsive keys for tablet and mobile, token references versus literals, a second validation pass over its own output. Widget defaults (icon box without icon or description, spacer without height, button without link) and the `noPrune` fields (container `width`, `boxedWidth`, `direction` and icon-box `position`) are covered in `elementor/compile.test.ts`.
- Preview renderer: `render/render.test.ts` covers the markup and CSS contract in ELEMENTOR_ENGINE_SPEC.md section 6a.
- Site package builder: manifest hashes match file bytes; size and count limits.
- Bridge client: one Idempotency-Key per logical request, retry only on safe causes, no password in error text.

## 3. Local-database integration tests that exist

Result on 2026-11-29: the 14 `*.itest.ts` files below pass against a local Postgres on `127.0.0.1` (the number is the passing count per file). A fifteenth file, `e2e-playground.itest.ts`, is the end-to-end run described in section 3a.

| File | Area | Passed |
| --- | --- | --- |
| `ai/routes-server.itest.ts` | AI routes | 10 |
| `ai/server.itest.ts` | AI server | 3 |
| `deploy-build.itest.ts` | push package build | 13 |
| `deploy-server.itest.ts` | push state machine | 13 |
| `design-library.itest.ts` | Design Library import, listing, apply style | 9 |
| `foundation.itest.ts` | customers, projects, connections, settings | 9 |
| `generate-server.itest.ts` | full-site generation | 8 |
| `handover-server.itest.ts` | handover and disconnect | 9 |
| `interchange.itest.ts` | Figma and Stitch hand-off records | 10 |
| `pages.itest.ts` | pages and versions | 9 |
| `qa-server.itest.ts` | QA | 6 |
| `render-server.itest.ts` | preview rendering | 6 |
| `reviews-public.itest.ts` | public review links | 8 |
| `reviews.itest.ts` | reviews, comments, approvals | 14 |

Setup: apply the SQL to the local database with `scripts/wb-apply-local-sql.mjs`. Do not run the SQL on production from a test. Use only the local URL shown in each file's header comment.

### 3a. End-to-end run against local WordPress Playground sites

`e2e-playground.itest.ts` uses the real push, QA and handover code against the local database and three local Playground sites (WordPress 7.1.5, Elementor 4.4.2 free, Yoast SEO 28.9, Hello Elementor 3.5.2). It makes no AI call. Result on 2026-11-29: 12 / 12 steps pass:

Fixture; connection A; PREVIEW push; structural QA; public HTML check (Yoast title and description, noindex, media-library image); second push after one heading change; rollback; preview link and client approval lock; connection B on a fresh site; FINAL push with the project DEPLOYED and the pages indexable; structural QA and approve; handover with DISCONNECT and REVOKE (every Bridge route answers 404 afterwards, the pages stay up, the project is HANDED_OVER).

The script reads the folder of the Playground sites from the environment variable `WB_E2E_PLAYGROUND_ROOT` (the folder that contains `wp-playground/source` and `wp-playground/fresh`) and stops with exit code 2 when it is not set.

The Bridge plugin suite (147 checks) and the on-screen flow in a headless browser were run the same day; their results are in CHECKLIST.md section 8.

Precondition found on that run: the handover step removes the Bridge plugin folder and revokes the Application Password on the "fresh" site. Before every E2E run, copy the plugin folder back to `<fresh>/wp-content/plugins/marsos-website-bridge`, issue a new Application Password and activate the plugin. Without that, the steps that use the fresh site (reported as steps 8a to 9) fail with "bridge plugin folder missing on fresh".


## 4. Plugin end-to-end tests

Environment: two WordPress Playground sites. By the Elementor spec they are source and preview on port 9400 and destination on port 9401, both with Elementor 4.4.2, the Hello theme and Yoast. The test does not start, reset or reconfigure them on its own.

Checks, per route:

- `GET /status`: pins the first Application Password, reports versions, no secrets.
- `GET /capabilities`: reports limits and supported widgets.
- `POST /validate-package`: accepts the example package; refuses a package with an `html` widget, a forbidden key, a bad hash, an unknown widget, a text that kses would change.
- `POST /import` and `GET /import/{id}`: begin, part, commit, step, cancel; progress and final state; failure injected mid-way leads to automatic rollback and an unchanged site.
- Auth: wrong user, other Application Password, cookie plus nonce, non-HTTPS, no `manage_options` all refused.
- Idempotency: the same key and body replays the same answer; the same key with another body returns `E_IDEMPOTENCY_MISMATCH`; no key returns `E_IDEMPOTENCY_REQUIRED`.
- Concurrency: a second import during an active job returns `E_JOB_ACTIVE`.
- Rate limit: the sixty-first request in a minute returns `E_RATE_LIMIT`.

Not testable because the plugin does not have them: navigation menus, theme header and footer, Pro templates. `/rollback`, `/disconnect` and Yoast writing exist in plugin 0.2.0 and were run in the section 3a end-to-end test.

## 5. Visual checks

Every page compared at three widths: 1440, 768 and 390 pixels. For each page and width:

- the draft preview in MarsOS and the page rendered by Elementor on the destination site are captured with the same viewport;
- differences are measured and the threshold is fixed before the test runs, not after;
- computed-style checks read heading colours, font sizes and card widths from the live page, because the kit's default colours can leak (failure point 1 in the Elementor spec).

Visual QA script (`scripts/wb-visual-qa.mjs`, helpers in `scripts/wb-visual-qa-lib.mjs`):

- Pages created by the product use the template `elementor_canvas` (page creation and the generator both set it), so the whole page comes from MarsOS. These pages are compared full-page.
- A page on `elementor_header_footer` gets the WordPress theme's header and footer, which MarsOS does not draw. For such a page the script compares only the Elementor content region on both sides (library helpers `themeChrome` and `cropRows`) and writes this note on the shot: "WordPress theme parts outside the page content (Npx above, Mpx below) are not drawn by MarsOS and were left out."
- Measured result so far, local Playground only: 12 of 12 shots within the 2% threshold, largest difference 0.03% (CHECKLIST.md section 6).

Visual QA uses 1440, 768 and 390 (`ALLOWED_VIEWPORTS` in `scripts/wb-visual-qa-lib.mjs`); the editor device switcher uses the same widths (`DEVICE_WIDTH` in `editor-types.ts`).

## 6. The Proof of Concept (24 steps)

Rule from the owner's spec: the Proof of Concept must pass before feature expansion. If it fails, stop and report. Status: the 24 steps were not run and recorded one by one. The end-to-end run in section 3a (12 / 12 on local Playground sites) covers push, rollback, QA, approval, final push and handover. Whether it closes this gate is the owner's decision.

Setup: two WordPress sites, A (source preview) and B (destination).

1. Confirm site A and site B are up, with the expected Elementor, Hello and Yoast versions. Record the versions.
2. Create a dedicated administrator user on each site and an Application Password for it. Store the passwords only in the local environment.
3. Install and activate the bridge plugin on both sites. Call `GET /status` on each; record the pin.
4. Generate a homepage tree (the example tree for now) and validate it.
5. Compile it to native Elementor data and a kit.
6. Build the package and run `POST /validate-package` against site A.
7. Import to site A; wait for state `done`.
8. Open the page on A in real Elementor, in the editor. There must be no "widget not found" message.
9. Screenshot the front end of A at 1440, 768 and 390. Check heading colour, three equal cards on desktop, stacked on mobile.
10. Make minimal edits in the MarsOS editor (text change, one colour token) as validated patches. (The Visual Editor exists but this step has not been recorded as run through it; use patches from a script.)
11. Run one AI refinement as a patch. (AI refinement exists but has never been run with a real paid AI call; substitute a scripted patch and mark the step "substituted".)
12. Compile and import again to A; check the result differs only where the patch said.
13. Export the package as a file.
14. Import the package to site B through its bridge.
15. Screenshot B at 1440, 768 and 390.
16. Compare A and B screenshots for each width. Pass only when the difference is within the preset threshold.
17. On B, open the page in native Elementor, change a heading and press Update. Record that no MarsOS code is needed.
18. Compare the stored data before and after step 17: only the edited setting and Elementor's own added keys changed.
19. Call `GET /status` on B and confirm it reports drift after the manual edit.
20. Revoke the Application Password on B through core REST.
21. Call the bridge with the old credential; expect 401.
22. Deactivate and delete the plugin on B; confirm `uninstall.php` ran and no `_marsos_*` data is left.
23. Load every page on B; expect 200 and the same screenshot as step 17.
24. Confirm the page is still editable in Elementor and the kit, menus and Yoast data are unchanged. Record the result and stop.

Each step has a recorded result: pass, fail or substituted. A substituted step does not count as a pass for the gate. Steps 10 and 11 depend on the Visual Editor and the AI Design Engine; the owner decides whether the gate may close with those two substituted. That decision is not made here.

## 7. Failure points to watch (from the Elementor spec)

Kit default colours leaking; a dangling global id after a kit item is deleted; an unknown widget silently dropped; stale CSS after save (caches); the kit save wiping unknown settings; row containers wrapping on mobile; missing alt text; Yoast data not shown; a step exceeding execution time; overwriting the customer's later edits. Each has a detection method in ELEMENTOR_ENGINE_SPEC.md section 8.

## 8. Test plan for later phases

- Phase 5: fixture company; three variants all valid; critique stored; refinement applies; AI Cost rows present.
- Phase 6: scripted browser edits equal expected trees.
- Phase 7: five-page generation validates; chat edits apply or are refused with a reason.
- Phase 8: expired and revoked links return nothing; approved version is immutable.
- Phase 9: push adds zero AI Cost rows; full hand-over sequence ends with 401 on the old credential.

## 9. What has not been run

- The 24 Proof of Concept steps were not run and recorded one by one. No push to a real customer site has happened.
- The preview renderer comparison, the Visual QA script and the end-to-end run were run only against WordPress 7.1.5, Elementor 4.4.2 and Hello Elementor 3.5.2 on local Playground sites. Other Elementor versions, other themes and a real hosted WordPress were not measured, and a web-font loading difference was not exercised (the test font fell back to the same generic font on both sides).
- No real Figma or Google Stitch export file and no real paid AI call was used.
- No test against production data. No test of the SQL file on production.
- Playground-based tests depend on the local sites being available.
