# Website Builder: Integration Map

This lists every point where the Website Builder module touches the rest of MarsOS or an outside system. For each point it gives the direction (who calls whom), the file, and whether an existing file is modified. Nothing here is committed or deployed yet.

Reading guide. "Module to MarsOS" means module code calls an existing MarsOS file. "MarsOS to module" means an existing MarsOS file refers to module code. "Modified" means the existing file has an edit in the working tree.

## 1. Summary table

| # | Integration point | Direction | Existing file | Modified? | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Sidebar item | MarsOS to module | `src/components/layout/AppSidebar.tsx` | Yes, +25 lines | done locally |
| 2 | Prisma models `Wb*` | module data in shared schema file | `prisma/schema.prisma` | Yes, additions only | done locally |
| 3 | Session and role | module to MarsOS | `src/lib/auth.ts` (`getSession`) | No | in use |
| 4 | Login policy (email domain) | MarsOS enforces, module relies | `src/lib/login-policy.ts` | No | relied on |
| 5 | Database client | module to MarsOS | `src/lib/prisma.ts` | No | in use |
| 6 | Secret encryption | module to MarsOS | `src/lib/crypto.ts` | No | in use |
| 7 | SSRF-guarded fetch | module to MarsOS | `src/lib/upload-article/safe-fetch.ts` | No | in use |
| 8 | UI kit | module to MarsOS | `src/components/ds`, `src/components/ui/*`, `src/components/layout/PageLoading` | No | in use |
| 9 | Shared AI key (OpenRouter) | module to MarsOS | `src/lib/openrouter.ts` | No | in use by `ai/server.ts`; no paid AI call has been made |
| 10 | AI Cost logging | module to MarsOS | `src/lib/logAIJob.ts`, `src/lib/ai-cost-modules.ts` | Additive (2 lines in `ai-cost-modules.ts`) | in use by `ai/server.ts` |
| 11 | Customer WordPress | module to outside | none (HTTPS to the customer's site) | No | partly exercised locally |

## 2. Sidebar registration

- File: `src/components/layout/AppSidebar.tsx`. Existing file, modified.
- The change adds three icon imports (`LayoutTemplate`, `Palette`, `PackageCheck`), one import of `canUseWebsiteBuilder` from `@/lib/website-builder/access`, and one menu entry, 25 added lines in total. No line was removed.
- The entry is spread into the menu array only when `canUseWebsiteBuilder(role)` is true, so a CLIENT account gets no menu item.
- Placement: after Keyword Research.
- Sub-items and links: Overview `/website-builder`, Customers, Website Projects, Design Library, Client Reviews, WordPress Connections, Handover, Settings.
- Rollback: remove the 25 lines. Nothing else refers to them.

## 3. Prisma schema

- File: `prisma/schema.prisma`. Existing file, modified. The diff has only added lines (436 at the time of writing).
- New models are `Wb*` only: `WbCustomer`, `WbCompanyProfile`, `WbProject`, `WbDesignLibrary`, `WbDesignSystem`, `WbDesignVariant`, `WbAsset`, `WbAssetBlob`, `WbPage`, `WbPageVersion`, `WbAiJob`, `WbPreview`, `WbComment`, `WbApproval`, `WbWpConnection`, `WbDeployment`, `WbHandover`, `WbSetting`, `WbInterchange`.
- No `@relation` to any existing model and none between `Wb*` models. Existing models are not edited.
- The tables are created by hand-run SQL, not by `prisma migrate` or `prisma db push`: `scripts/sql/add-website-builder-tables.sql` (new file). The owner runs it on production when ready. It uses `CREATE TABLE IF NOT EXISTS`. A rollback block that drops the tables is documented in DATABASE_SCHEMA.md.
- Local use: `scripts/wb-apply-local-sql.mjs` applies the SQL to the local database only.
- Caution that already applies to this project: the Prisma CLI reads `.env.local`, which points at production. Do not run `prisma db push` or `migrate` for this module.

## 4. Auth and session

- `src/lib/website-builder/server.ts` calls `getSession()` from `@/lib/auth`. It builds a context `{ orgId, userId, role, userName, isAdmin }`. This is the only module file that imports auth. The `*-server.ts` data files take `orgId` and `userId` as arguments.
- API routes call `requireWb()` and return 401 when there is no session or organization, 403 when the role is not allowed. Server pages call `getWbCtx()`.
- `src/lib/website-builder/access.ts` holds one predicate, `canUseWebsiteBuilder(role)`: every signed-in team member except the role CLIENT. The sidebar, the module layout, pages and routes all use it.
- `isWebsiteBuilderAdmin(role)` is true only for ADMIN. It guards sensitive actions: module settings, deleting a customer, revoking a connection created by someone else.
- Login (Google, company address) is enforced by `src/lib/login-policy.ts` and is not changed by this module.
- Client preview links do not use the staff session. They use a separate private token (`reviews-public.ts`, `src/app/share/wb/`).
- Not verified here: how the app's route middleware treats `/website-builder` and `/api/website-builder`. No edit to `src/middleware.ts` was made. Confirm this before deploy.

## 5. Database client and encryption

- All `*-server.ts` files use the shared `prisma` client from `@/lib/prisma`. Raw SQL or Prisma calls always include `organizationId`.
- A missing `wb_*` table is detected (`isMissingStorage` in `util.ts`) and shown as a clear message (`storage-message.ts`) with HTTP 503, instead of a crash. This matters because production has no tables until the SQL file is run.
- `connections-server.ts` uses `encrypt` and `decrypt` from `@/lib/crypto` for the WordPress Application Password. The encrypted value is stored in `appPasswordEnc`. Responses carry a masked username and never the password.

## 6. Network guard

- `net.ts` imports `checkCredentialUrl` and `safeFetch` from `@/lib/upload-article/safe-fetch`. This is a read-only reuse of a helper that lives in another module's folder. The module does not modify it, but a future change to that helper would also change this module. Record this coupling; copying the helper is not recommended because two SSRF guards would drift.
- Local exception: `WB_ALLOW_LOCAL_WP=1` together with a non-production `NODE_ENV` allows `127.0.0.1` and `localhost` for the local test sites only.

## 7. UI kit

- Pages and components import from `@/components/ds` and `@/components/ui/*` (button, input, dialog, textarea, skeleton, label, progress) and `@/lib/utils`. These are existing shared files used read-only. No shared component was changed for the module.

## 8. Shared AI key path

- Design: the module calls AI through the existing OpenRouter path in `src/lib/openrouter.ts` (`orChat`, `orTrace`). That file reads the single `OPENROUTER_API_KEY` for the whole system.
- The module adds no key setting, no key field in its Settings page and no provider of its own. `wb_settings` may hold a model choice per operation but never a key.
- Trace names follow the existing convention `mars_<client>_<action>`, so the OpenRouter side can tell which customer and action a call belongs to.
- Status: not used yet. No AI call exists in the module code, and no paid AI call has been made by it.

## 9. AI Cost

- Design: every AI call by the module calls `logAIJob` (`src/lib/logAIJob.ts`) with a `jobType` that `aiCostModuleOf` in `src/lib/ai-cost-modules.ts` maps to a new "Website Builder" module.
- `src/lib/ai-cost-modules.ts` is the third modified existing file. The change is additive (2 lines added). Details are in AI_COST_INTEGRATION.md.
- Status: implemented. `website_builder` is a module entry and the prefixes `WEBSITE_BUILDER_` and `WEBSITE_BUILDER.` map to it.
- A push to WordPress calls no AI and therefore logs nothing.

## 10. External systems

| System | Direction | Transport | Credential | Purpose |
| --- | --- | --- | --- | --- |
| Customer WordPress | module to site | HTTPS, REST (`/wp-json/marsos-bridge/v1/...` and core `/wp-json/wp/v2/...`) | Application Password, Basic auth, encrypted at rest | status, import, plugin removal, credential revocation |
| OpenRouter | module to service | HTTPS | the single system key | AI calls (code exists; no paid AI call has been made) |

Nothing else. In particular:

- No Figma API and no Stitch API at runtime. Hand-off is file-based (ARCHITECTURE.md section 7).
- No Vercel call, no GitHub call, no Google service from this module.
- No webhook comes into the module from WordPress. The app polls job state.
- A WordPress site is never contacted from the browser. Every call goes through the server, so the Application Password never reaches the client.

## 11. Things the module does not touch

News & Update, SEO SME, Upload Article, PBN Backlinks, Backlink Management, Compliance Checker, Brand Radar, LINE Tracking, Keyword Research, Article, Studio and the existing Settings pages are not edited. The module reads one helper from the Upload Article folder (section 6) and nothing else from them. See FILE_CHANGE_MANIFEST.md for the full rule.

## 12. Deploy-time checklist for the integration points

1. Review the three modified files (`prisma/schema.prisma`, `AppSidebar.tsx`, `ai-cost-modules.ts`) with `git diff` and confirm they contain only additions.
2. Run the SQL file on production by hand, once, with the owner's approval. The module shows the "storage missing" message until then.
3. Confirm the route middleware behaviour for the new paths (section 4).
4. Do not deploy from this document's instructions; deployment follows the project's own deploy rules.

## 13. What happens at each point when it fails

| Point | Failure | Behaviour |
| --- | --- | --- |
| Session | no session | API routes return 401; server pages show no data |
| Role | role CLIENT or empty | routes return 403; no sidebar item |
| Database | `wb_*` table missing | `isMissingStorage` detects it; routes return 503 with `storageMissing: true`; the pages show `StorageMissing.tsx` |
| Database | any other error | `serverError` logs the message only and returns a generic error, no stack |
| Encryption | `decrypt` fails (key changed) | the connection test fails; the password is never echoed |
| WordPress | timeout over 20 seconds | `WbError` 504 with a short message |
| WordPress | unreachable or refused | `WbError` 502; the message is cut to 120 characters and the password is replaced with `***` |
| WordPress | address not allowed | `WbError` 400 before any request is sent |
| AI Cost | `logAIJob` fails | it swallows the error, so the flow continues (design, once AI calls exist) |
| OpenRouter | call fails | the caller records a `FAILED` AI Cost row and reports the error (design) |

## 14. Data that crosses each boundary

- Into the module from MarsOS: `organizationId`, `userId`, role and name from the session. Nothing else is read from SEO tables. There is no join and no lookup of SEO clients or projects.
- Out of the module into MarsOS: sidebar visibility, and later one `AIJob` row per AI call. Nothing else is written outside `wb_*`.
- To the customer site: a package (pages, kit settings, assets, manifest) built from a locked tree version, and the Application Password in the Authorization header.
- From the customer site: status, capabilities, job progress and a read-back verification of what was written. The app does not import the customer's other content.
- Customer data in `wb_*` stays in the same database and schema as the rest of the app. It is separated by table names and by `organizationId`, not by a separate database.

## 15. Review notes for the integrator

- The three modified files are the only edits an integrator needs to review to understand how the module attaches. Everything else is new code in four folders.
- Removing the module means reverting those two files, deleting the four folders and the three scripts, and optionally running the rollback block from DATABASE_SCHEMA.md. No other module depends on it.
- The module has no scheduled job, no cron route and no webhook. It adds no background load when nobody uses it.
