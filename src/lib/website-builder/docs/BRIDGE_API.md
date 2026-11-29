# MarsOS Website Bridge: Plugin and REST API

Status: decision document for the MVP.
- Plugin zip: `marsos-website-bridge.zip`. Slug: `marsos-website-bridge`. REST namespace: `/wp-json/marsos-bridge/v1/`.
- Targets: WordPress 6.8+ (Elementor 4.4.2 requires 6.8, verified in source at `E:elementor.php:10`; Yoast 28.9 requires 7.0, verified in source at `Y:wp-seo.php:19`), PHP 7.4+ (`E:elementor.php:9`), Elementor Free 4.4.2, Hello Elementor 3.5.2 and Yoast 28.9.
- Citation prefixes are the same as in COMPONENT_SCHEMA.md. **WordPress core source was not available**, so every core function named here (application passwords, REST, media, menus, plugins API, kses) is "not verified" unless stated. Nothing has been run.

The bridge is the **only** write path from MarsOS into a client's WordPress, apart from core `POST /wp/v2/media` for asset bytes (§4.3).
- It applies a deterministic, pre-compiled package. It never calls AI, never fetches remote URLs, and never interprets DESIGN.md.
- The site keeps working when the plugin is removed. The plugin writes only standard WordPress, Elementor and Yoast data and registers no widgets, shortcodes, blocks or front-end hooks.

---

## Observed behavior

- Elementor pages, the kit and Hello's header/footer are all post meta plus a few options and theme mods. Writing them correctly needs Elementor's PHP document API, not raw meta writes (ELEMENTOR_ENGINE_SPEC EF1–EF2, EF11).
- Yoast's REST meta registration covers only some keys and only posts. Writing page SEO needs `WPSEO_Meta::set_value` in PHP (research IMPORT_EXPORT_SPEC I-4/I-5; `set_value` verified in source at `Y:inc/class-wpseo-meta.php:721`).
- A Vercel function cannot hold a request longer than 800 s, and inbound bodies are capped at 4.5 MB. Outbound requests from Vercel to WordPress have no such cap, but PHP's `post_max_size` and `max_execution_time` on the client host are usually small. Work is therefore split into short, resumable **steps** on both sides.

## Verified technical facts

| # | Fact | Evidence |
|---|---|---|
| BF1 | `Document::save` runs kses only when the current user lacks `unfiltered_html`; elements are re-encoded and unknown elements dropped | verified in source at `E:core/base/document.php:812-908,1110-1114,1380-1420` |
| BF2 | `is_editable_by_current_user()` gates `Document::save` | verified in source at `E:core/base/document.php:683,812` |
| BF3 | Documents manager `get($post_id, $from_cache)` | verified in source at `E:core/documents-manager.php:177` |
| BF4 | `set_is_built_with_elementor()` | verified in source at `E:core/base/document.php:954` |
| BF5 | Active kit: option `elementor_active_kit`, `get_active_id()`, `get_active_kit()` | verified in source at `E:core/kits/manager.php:22,30,48` |
| BF6 | `Kit::save` runs tab `before_save`/`on_save` and clears cache; Hello's `on_save` sets menu locations | verified in source at `E:core/kits/documents/kit.php:81-108`, `H:includes/settings/settings-header.php:751-758`, `settings-footer.php:719-722` |
| BF7 | CSS: `Post` CSS class (`E:core/files/css/post.php:23`, meta `_elementor_css` `:30`), `update()`/`delete()` at `E:core/files/css/base.php:133,175`; `files_manager->clear_cache()` at `E:core/files/manager.php:123` | verified in source |
| BF8 | Site identity kit keys write `blogname`, `blogdescription`, `site_icon`, `custom_logo` when the kit is published | verified in source at `E:core/kits/documents/tabs/settings-site-identity.php:133-158` |
| BF9 | `WPSEO_Meta::get_value($key,$post_id)` / `set_value($key,$value,$post_id)` | verified in source at `Y:inc/class-wpseo-meta.php:655,721` |
| BF10 | Elementor Free registers no `[elementor-template]` shortcode, so pages never depend on our plugin or on Pro for embedding | verified in source at `E:modules/element-cache/module.php:49` |

## Proposed internal implementation

### 1. Plugin package

#### 1.1 File layout

```
marsos-website-bridge/
  marsos-website-bridge.php     headers, constants, require_once of includes/, nothing else
  uninstall.php                 §1.4
  readme.txt
  includes/
    class-plugin.php            hooks: rest_api_init, init (CPT), admin_menu; no front-end hooks
    class-rest.php              route registration, JSON error envelope
    class-auth.php              permission_callback, HTTPS check, app-password pin, rate limit
    class-idempotency.php       Idempotency-Key store (transients)
    class-jobs.php              job CPT, state machine, single-job lock
    class-package.php           begin/part/commit, part hashes, manifest checks
    class-validator.php         structural validation of every package file (hand-written, no eval)
    class-sanitizer.php         kses allow-list comparison (§2.5)
    class-snapshot.php          §6.2
    class-apply-kit.php         kit read-merge-save (ELEMENTOR_ENGINE_SPEC §4)
    class-apply-menus.php
    class-apply-pages.php
    class-apply-seo.php
    class-apply-assets.php      hash + alt on existing attachments (no uploads)
    class-apply-options.php     front page only (allow-list)
    class-apply-templates.php   Pro header/footer (P2; inert when Pro missing)
    class-verify.php            §6.4
    class-rollback.php          §6.6
    class-capabilities.php      §5
    class-admin.php             Settings > MarsOS Bridge: status, Disconnect, Reset connection
    allowlist.php               GENERATED at plugin build from the app's TS catalogue: widget types,
                                settings keys per type, kses tags/attributes, option names, shortcode regex
```

Main file headers:
- `Plugin Name: MarsOS Website Bridge`
- `Version: 0.2.0`
- `Requires at least: 6.8`
- `Requires PHP: 7.4`
- `Requires Plugins: elementor`. Core dependency header; behaviour on 6.8 is not verified.
- `License: GPLv2 or later`
- `Update URI: false`. This stops a wordpress.org plugin with the same slug from being offered as an update (not verified).

Elementor version policy:
- **Tested:** 4.4.2.
- **Accepted:** ≥ 3.25.0, with warning `W_ELEMENTOR_UNTESTED`. The 3.25 floor is not verified; it should be raised to the lowest version PoC-1 passes on.
- **Below the floor:** `/capabilities` reports `supported:false` and `/import begin` refuses with `E_CAP_ELEMENTOR`.

#### 1.2 What the plugin stores

| Store | Key | Content | Autoload |
|---|---|---|---|
| option | `marsos_bridge_settings` | `{pinUserId, pinAppPasswordUuid, pinnedAt, connectedAppOrigin}`. `connectedAppOrigin` is a label only and is never used for auth. | no |
| option | `marsos_bridge_lock` | `{jobId, kind, expiresAt}`, the single active-job lock; the lease is 120 s and renewed by every step | no |
| CPT | `marsos_bridge_job` | one post per import or rollback job: `public:false`, `show_ui:false`, `show_in_rest:false`, `exclude_from_search:true`, `capability_type:'post'` with `map_meta_cap` | – |
| job meta | `_marsos_job` | state, kind, mode, manifest, cursor, log (≤ 500 lines), report | – |
| job meta | `_marsos_part_<n>` | received package files, one per part | – |
| job meta | `_marsos_snap_<objectKey>` | snapshots (§6.2) | – |
| post meta (pages, templates) | `_marsos_page_id`, `_marsos_pushed_sha256`, `_marsos_last_job` | identity and drift | – |
| post meta (attachments) | `_marsos_asset_sha256` | sha256 of the original file | – |
| term meta (menus) | `_marsos_menu_key` | our menu key | – |
| transients | `marsos_idem_<sha256(key)>` (24 h), `marsos_rate_<minute>` (2 min) | idempotency, rate limit | – |

The plugin creates no custom tables, no files and no cron events.

#### 1.3 Activation and deactivation

- **Activation** registers the CPT and creates `marsos_bridge_settings` with an empty pin. Nothing else is written.
- **Deactivation** deletes `marsos_bridge_lock` and the transients. Jobs and snapshots are kept, so a reactivation can still roll back. Pages, the kit, menus and SEO are untouched.

#### 1.4 Uninstall (`uninstall.php`, runs on delete)

1. Delete every `marsos_bridge_job` post with its meta (`wp_delete_post($id, true)`).
2. `delete_option` for `marsos_bridge_settings` and `marsos_bridge_lock`. Delete the transients with prefixes `marsos_idem_` and `marsos_rate_`, through the options API; no raw SQL.
3. `delete_post_meta_by_key` for `_marsos_page_id`, `_marsos_pushed_sha256`, `_marsos_last_job` and `_marsos_asset_sha256`. Then `delete_metadata('term', 0, '_marsos_menu_key', '', true)`.
4. **Kept:** pages, `_elementor_*` meta, the kit, menus, attachments, Yoast meta and options. These are the client's website.

Transient deletion by prefix needs a list of keys. The plugin records its keys in the `marsos_bridge_settings` option (bounded to 500) instead of querying `wp_options`.

### 2. Security model

#### 2.1 Authentication, for every route

- **Credential.** A WordPress Application Password of an administrator, sent as HTTP Basic auth over HTTPS (core feature, not verified).
  - We recommend a dedicated admin user (e.g. `marsos`). Revoking its password at hand-over (§8) then removes every MarsOS access path.
  - Administrator is the least privilege that works. Kit and front-page options need `manage_options`, menus need `edit_theme_options`, and plugin removal needs `activate_plugins`/`delete_plugins`. These are core capability names, not verified.
- **`permission_callback`** (one function for all routes) requires all of the following:
  1. `is_ssl()` is true, **or** the site host is a loopback address and `wp_get_environment_type()` is `local`. The local exception exists only for the Playground PoC sites, and the app's SSRF guard (`assertWpUrlAllowed` in `src/lib/website-builder/net.ts`) never allows loopback in production. Otherwise `E_HTTPS_REQUIRED` (403).
  2. The request was authenticated by an application password: `rest_get_authenticated_app_password()` returns a UUID (core, not verified: PoC-8). Cookie/nonce auth is rejected, so a logged-in admin's browser cannot be driven through CSRF into an import. Otherwise `E_AUTH` (401).
  3. `current_user_can('manage_options')`. Otherwise `E_FORBIDDEN` (403).
  4. **Pin.**
     - If no pin is set, the first successful call to `GET /status` stores `{user id, app password UUID}`.
     - After that, any other user or UUID fails with `E_PIN_MISMATCH` (403).
     - The pin is cleared only by `POST /disconnect` or by "Reset connection" on the plugin's admin page, which needs an admin cookie session and a nonce, so it is wp-admin only.
- **`bridgeKeyEnc`: decision DROP.** A second shared secret adds nothing:
  - Anyone holding the admin app password can already install plugins and run PHP through core.
  - TLS covers network replay.
  - The pin already binds the bridge to one credential.
  - A second secret also doubles the material that must never reach the browser, logs or prompts.

  The `bridgeKeyEnc` column stays null and is removed in a later migration (owner approval needed; not done here).

#### 2.2 Credentials on our side

- The app password is stored encrypted (`appPasswordEnc`). It is decrypted only inside the server-side WP client (`wbWpFetch` / `basicAuthHeader` in `src/lib/website-builder/net.ts`).
- It is never returned to the browser, never written to `wb_deployments.log`/`result`, never placed in AI prompts, and never included in the package.
- Error messages from WordPress are stored after `secret-mask` redaction (project convention).

#### 2.3 Limits

| Limit | Default | Source of truth |
|---|---|---|
| Rate | 60 requests/min per site (all routes) → `E_RATE_LIMIT` 429 with `Retry-After` | transient counter |
| Part size | `maxPartBytes` = 1 MiB decoded, capped at 50 % of PHP `post_max_size` | `/capabilities.limits` |
| Parts per job | 200 | same |
| Package (non-asset files) | 48 MiB | same |
| Pages per import | 100 | same |
| Step budget | `min(15 s, max_execution_time − 10 s)`, floor 5 s | same |
| Job lock lease | 120 s, renewed by each step | `marsos_bridge_lock` |
| Concurrency | one active import or rollback per site → `E_JOB_ACTIVE` 409 | lock |
| Request body | Content-Length ≤ `maxPartBytes × 1.37 + 64 KiB` (base64 + envelope) → `E_PART_SIZE` 413 | checked before JSON decode |

#### 2.4 Replay and idempotency

- Every `POST` carries `Idempotency-Key: <uuid v4>`. A missing key gives `E_IDEMPOTENCY_REQUIRED` (400).
- The bridge stores `{sha256(body), status, response}` for 24 h:
  - Same key + same body: the stored response is replayed.
  - Same key + different body: `E_IDEMPOTENCY_MISMATCH` (422).
- **State-machine idempotency** makes replays harmless even after the 24 h window:
  - A `part` with an already-stored path and sha256 is a no-op.
  - `commit` on a committed job returns the job.
  - `step` executes only the unit at the job cursor and records the unit key before applying, so a retried step resumes rather than repeats.
- No timestamp or nonce scheme. Replay protection on the wire is TLS. A captured request can only be replayed by someone who holds the credential, and that person can already act directly.

#### 2.5 Why code execution, SQL and arbitrary file writes are impossible by construction

- **Input parsing.** The package is parsed only with `json_decode`. There is no `unserialize`, `eval`, `assert`, `create_function`, `preg_replace /e`, `include`/`require` of anything but the plugin's own files, or `call_user_func` with input-derived names.
- **Widget and key gates.** Widget types and settings keys are checked against `allowlist.php`, which is generated at build time and shipped as code; the package cannot extend it. Rejected outright:
  - the `html` widget, the `shortcode` widget except the exact form regex `^\[(contact-form-7|wpforms|fluentform) id="[1-9][0-9]{0,8}"\]$` with that plugin active, `__dynamic__`, `custom_css`, `_attributes`, and a non-empty `custom_attributes` → `E_DISALLOWED_KEY` / `E_DISALLOWED_WIDGET` / `E_SHORTCODE`
  - any `javascript:`/`data:` URL → `E_UNSAFE_URL`
- **Text gate.** Every text field is passed through `wp_kses($value, MARSOS_KSES_<class>)` (COMPONENT_SCHEMA §5). A result that differs from the input rejects the package with `E_UNSAFE_HTML`. Nothing is silently changed.
- **Writes** go only through named APIs, each with a fixed target:

  | API | Targets |
  |---|---|
  | `wp_insert_post` / `wp_update_post` | `post_type` in {`page`, `elementor_library` (Pro only)} |
  | `Document::save` | those posts and the active kit |
  | menu APIs | `nav_menu` and `nav_menu_item` |
  | `update_option` | only `show_on_front` and `page_on_front` |
  | `set_theme_mod` | only `nav_menu_locations` (rollback) |
  | `update_post_meta` | only the `_marsos_*` keys, `_wp_attachment_image_alt`, and the raw restores during rollback for keys that the snapshot itself captured |
  | `WPSEO_Meta::set_value` | the Yoast keys in §6.3 |

- **No direct database access.** No `$wpdb->query`/`prepare` and no raw SQL anywhere. Lookups use `WP_Query`/`get_posts` with `meta_query`.
- **No file writes.** No `file_put_contents`, `WP_Filesystem`, `move_uploaded_file` or `unzip_file`. Bytes never pass through the bridge: assets arrive through core `/wp/v2/media` under core's own MIME checks. CSS files are written by Elementor itself.
- **AI-generated content** reaches the bridge only as data fields validated as above. No PHP or JS from AI or from DESIGN.md is executed. DESIGN.md is stored in the job for audit only and is never parsed by the bridge beyond a UTF-8 and size (≤ 256 KiB) check.
- **Licensing.** The bridge never writes Pro licence options, never activates Pro features and never imports Pro widgets when Pro is inactive.

### 3. Endpoints

Every response is JSON. Errors use `{ "code": "E_…", "message": "…", "details": {…} }` with the HTTP status shown. Every route uses §2.1 auth.

| Method | Path | Purpose | Writes | Idempotency |
|---|---|---|---|---|
| GET | `/status` | connection, pin, active job, last import, drift; optional raw page export | pin on first call only | – |
| GET | `/capabilities` | environment and feature matrix (§5) | none | – |
| POST | `/validate-package` | dry run of a manifest: schema, caps, assets present or missing, drift conflicts, plan | none | key required, replay-safe |
| POST | `/import` | `action`: `begin` \| `part` \| `commit` \| `step` \| `cancel` | job CPT; site on `step` | key + state machine |
| GET | `/import/{job_id}` | job state, progress, log tail, report; any job kind | none | – |
| POST | `/rollback` | `{importJobId, force?}`: roll a finished import back to its snapshot, in one call (0.2.0) | job CPT; site | key (and idempotent by job state) |
| POST | `/disconnect` | `{confirm, removeBookkeepingMeta?}`: remove everything the plugin stored and deactivate it (0.2.0) | options, CPT, optional post meta | key required, answer not stored |

`job_id` = 32 lowercase hex characters (random_bytes). Paths are matched with `(?P<job_id>[a-f0-9]{32})`.

#### 3.1 `GET /status`

Query: `include=pages&ids=<wp ids, ≤10>` adds raw export (for decompile, ELEMENTOR_ENGINE_SPEC §5).

```json
{
  "bridgeVersion": "0.2.0", "api": 1,
  "site": { "url": "https://client.example", "name": "Client" },
  "connection": { "pinned": true, "pinUserId": 3, "pinnedAt": "2026-11-29T08:00:00Z" },
  "activeJob": null,
  "lastImport": { "jobId": "9c1e…", "state": "done", "packageHash": "sha256:…", "finishedAt": "…" },
  "pages": [
    { "wpId": 41, "marsosPageId": "cm4home0001", "status": "publish", "state": "unchanged",
      "pushedSha256": "sha256:…", "currentSha256": "sha256:…", "drift": false, "modifiedAt": "2026-11-29T08:00:00Z" }
  ],
  "deletedPages": [ { "wpId": 45, "marsosPageId": "cm4gone0001", "status": null, "state": "deleted" } ],
  "driftSummary": { "changed": 1, "deleted": 1, "unchanged": 5, "unknown": 0 },
  "kit": { "id": 7, "pushedSha256": "sha256:…", "currentSha256": "sha256:…", "state": "unchanged", "drift": false }
}
```

- **Drift reporting (0.2.0, read only).** Per managed page `state` is `unchanged` (current hash equals the hash written after the last successful import), `changed` (hash differs: edited in WordPress; `drift` is `state === "changed"`) or `unknown` (no baseline, so no verdict; `pushedSha256` is `null`). A page the bridge pushed earlier that is deleted or trashed in WordPress is not in `pages`; it is listed in `deletedPages` with `state:"deleted"`. `driftSummary` counts the four states. The kit has `state` of `unchanged`, `changed` or `unknown` (when it was never pushed). Deleted pages are known from a registry (`managed` in the settings option, at most 500 entries) kept by Verify; a page rolled back away on purpose is removed from it and is not reported as deleted.

- **Drift hash.** `currentSha256` = sha256 of the canonical re-encoding of the decoded stored `_elementor_data` + `_elementor_page_settings`. The canonical form uses sorted keys and the same rules as COMPONENT_SCHEMA §1.3, implemented in PHP.
- **App-side equivalence.** The app computes the same canonical form only for tests, never for production decisions.
- **With `include=pages`**, each page entry adds `elementorData` (decoded JSON) and `pageSettings`.

#### 3.2 `GET /capabilities`: see §5.

#### 3.3 `POST /validate-package`

Request (≤ 1 MiB): `{ "manifest": Manifest, "assets": [{ "assetId", "sha256", "attachmentId"?: int }] }`.

Response 200:

```json
{
  "ok": false,
  "errors": [ { "code": "E_CAP_NESTED", "path": "pages/cm4faq0001.json", "message": "nested-elements is not active" } ],
  "warnings": [ { "code": "W_CAP_YOAST", "message": "Yoast not active; seo.json will be skipped" } ],
  "assets": { "present": [ { "sha256": "…", "attachmentId": 88 } ], "missing": [ "sha256:…" ] },
  "drift": [ { "marsosPageId": "cm4about001", "wpId": 52 } ],
  "plan": { "create": 3, "update": 5, "unpublish": 1, "menus": 2, "kit": true, "steps": 14 }
}
```

- **Asset lookup.** `present` is found by `meta_query` on `_marsos_asset_sha256`, or by recomputing the hash for a supplied `attachmentId`.
- **Shallow validation.** Only the manifest is validated here; file contents are validated during import (`validating` state).

#### 3.4 `POST /import`

| Action | Body | Allowed in state | Result |
|---|---|---|---|
| `begin` | `{action, manifest, mode: "preview"\|"final", force?: false}` | no active job | 201 `{jobId, state:"receiving", maxPartBytes, expect:[paths]}`; takes the lock |
| `part` | `{action, jobId, path, chunk: n, chunks: N, sha256 (of whole file), content (base64 of this chunk)}` | `receiving` | 200 `{received:[paths], missing:[paths]}`; `E_PART_HASH` if the assembled file's sha256 ≠ manifest |
| `commit` | `{action, jobId}` | `receiving` with nothing missing | 202 `{state:"validating"}` |
| `step` | `{action, jobId}` | `validating` … `verifying` | 200 `{state, progress:{done,total}, unit, elapsedMs}`; runs units until the step budget is used |
| `cancel` | `{action, jobId}` | any non-terminal | 202; if anything was applied, starts automatic rollback and ends in `cancelled` |

Mode rules:
- `mode:"preview"` requires `blog_public` = `0` on the target (a separate preview WordPress); otherwise `E_PREVIEW_PUBLIC`.
- `mode:"final"` refuses when `/status` drift exists for any page or kit in the package, unless `force:true` → `E_DRIFT` (409, `details.drift`).

Example `part`:

```json
{ "action": "part", "jobId": "9c1e0d…", "path": "pages/cm4home0001.json",
  "chunk": 0, "chunks": 1, "sha256": "sha256:4f1a…", "content": "eyJwYWdlSWQiOi…" }
```

#### 3.5 `GET /import/{job_id}`

```json
{ "jobId": "9c1e…", "kind": "import", "mode": "final", "state": "applying",
  "progress": { "done": 9, "total": 14, "unit": "page:cm4about001" },
  "packageHash": "sha256:…", "startedAt": "…", "updatedAt": "…",
  "log": ["…last 50 lines…"], "error": null,
  "report": null }
```

The `report` (state `done`, `rolled_back` or `failed`):

```json
{ "pages": [ { "marsosPageId": "cm4home0001", "wpId": 41, "action": "updated", "url": "https://client.example/",
               "readBackSha256": "sha256:…", "elementIds": 23, "css": "file" } ],
  "kit": { "id": 7, "changedKeys": ["system_colors","custom_colors","custom_typography","hello_header_menu"] },
  "menus": [ { "key": "primary", "termId": 5, "items": 6, "location": "menu-1" } ],
  "seo": { "written": 8, "skipped": 0 },
  "unpublished": [ 52 ], "mediaTouched": [ 88, 89 ],
  "warnings": [ { "code": "W_CACHE_PLUGIN", "message": "wp-rocket active; purge required" } ] }
```

#### 3.6 `POST /rollback`

One synchronous call (0.2.0; the earlier begin/step design was not built, because the restore is a short loop that is safe to repeat). Needs an `Idempotency-Key`. Body limit 4 KiB.

Request: `{ "importJobId": "<32 hex>", "force": false }`. `force` is optional and must be a boolean; `importJobId` must be 32 hex characters (both give `E_SCHEMA` 422 otherwise).

Response 200:

```json
{ "jobId": "9c1e…", "state": "rolled_back", "rolledBackAt": "2026-11-29T08:35:15Z", "forced": false,
  "restored": { "pages": [41], "createdPagesTrashed": [], "kit": true, "options": true, "attachments": 0 } }
```

Order of checks, each refusing with its code before anything is changed:

| Check | Code | HTTP |
|---|---|---|
| job unknown | `E_JOB_NOT_FOUND` | 404 |
| job is not an import | `E_JOB_STATE` | 409 |
| job already rolled back on request | none: answers the stored result again with 200 (idempotent, also with `force`) | 200 |
| job state is not `done` | `E_JOB_STATE` (`details.state`) | 409 |
| a newer job was applied on top (state `done`, `applying`, `verifying`, `rolling_back`, or `failed` with a rollback error) | `E_ROLLBACK_SUPERSEDED` (`details.newerJobId`, `newerState`) | 409 |
| the import finished more than 30 days ago | `E_SNAPSHOT_EXPIRED` | 410 |
| no snapshot, or a snapshot row is missing | `E_SNAPSHOT_MISSING` | 410 |
| a page or the kit was edited after the import (current hash differs from the post-import hash) and `force` is not true | `E_ROLLBACK_DRIFT` (`details.drift`: `[{marsosPageId, wpId}]` or `{kit:true, wpId}`) | 409 |
| another job holds the lock | `E_JOB_ACTIVE` | 409 |

What it does: restores from the job's snapshots exactly like the automatic rollback (§6.6): existing pages (fields, raw meta, Yoast keys), kit, options including the front page setting, attachment alt; pages the import created are trashed. Then the job state becomes `rolled_back` and `manualRollback` holds the result above. Rolling back an import A that has a rolled-back import B on top of it is allowed (B no longer counts as "on top"). A failure during the restore leaves the job in `done` and releases the lock, so the call can be repeated.

Menus are not part of 0.2.0 (no menu units are implemented yet), so the menu restore of §6.6 does not apply.

#### 3.7 `POST /disconnect`

Needs an `Idempotency-Key`. The answer is not stored for replay (storing it would recreate data after removal). Body limit 4 KiB.

- **Request:** `{ "confirm": "DISCONNECT", "removeBookkeepingMeta": false }`. Any other `confirm` gives `E_CONFIRM` (400); a non-boolean flag gives `E_SCHEMA` (422); a user without `activate_plugins` gives `E_FORBIDDEN` (403); a running job gives `E_JOB_ACTIVE` (409); a network-activated plugin gives `E_NETWORK_ACTIVE` (409).
- **Removes:** all job posts (with their snapshot and staged-part meta), the settings option `marsos_bridge_settings` (pin, idempotency key list, managed registry), the lock option `marsos_bridge_lock` (only present while a lock is held, so `removed.options` normally lists only the settings option), and all plugin transients (idempotency responses, rate counters).
- **Keeps, always:** every page, its Elementor data, kit settings, Yoast values, uploaded media and options the import changed.
- **`_marsos_*` bookkeeping meta** (`_marsos_page_id`, `_marsos_pushed_sha256`, `_marsos_last_job`, `_marsos_asset_sha256`, and the term meta `_marsos_menu_key`) is kept by default and removed only with `removeBookkeepingMeta:true`. Once removed, the pages are no longer found as managed pages if the plugin is activated again.
- **Then:** the plugin is deactivated with `deactivate_plugins`. The files stay in `wp-content/plugins`.

Response 200:

```json
{ "disconnected": true, "appPasswordUuid": "<uuid>", "userId": 3,
  "removed": { "jobs": 4, "snapshots": 9, "stagedParts": 12,
               "options": ["marsos_bridge_settings"], "transients": 6,
               "bookkeepingMeta": { "requested": false, "pages": 0, "attachments": 0 } },
  "kept": { "managedPages": 2, "bookkeepingMeta": true },
  "deactivated": true, "pluginFilesRemoved": false, "next": "…" }
```

- **A second call cannot reach the plugin:** after deactivation every Bridge route answers 404 (`rest_no_route`). The app treats that 404 as proof that the disconnect worked and must not retry a disconnect on a network error (the first call may already have succeeded).
- **Plugin files are not deleted.** The owner deletes the plugin in wp-admin, or the app removes it with `DELETE /wp/v2/plugins/…` (§8); `uninstall.php` then finds nothing left to remove. The app needs `appPasswordUuid` to revoke the credential (§8).

#### 3.8 Error codes

| Code | HTTP | Meaning |
|---|---|---|
| `E_AUTH` | 401 | not authenticated by an application password |
| `E_FORBIDDEN` | 403 | user lacks `manage_options` |
| `E_PIN_MISMATCH` | 403 | other user or other app password than the pinned one |
| `E_HTTPS_REQUIRED` | 403 | non-HTTPS outside local |
| `E_RATE_LIMIT` | 429 | > 60 req/min |
| `E_IDEMPOTENCY_REQUIRED` / `E_IDEMPOTENCY_MISMATCH` | 400 / 422 | §2.4 |
| `E_JOB_ACTIVE` / `E_JOB_STATE` / `E_JOB_NOT_FOUND` | 409 / 409 / 404 | lock and state machine |
| `E_PART_SIZE` / `E_PART_HASH` / `E_PACKAGE_INCOMPLETE` | 413 / 422 / 422 | transport |
| `E_SCHEMA` | 422 | file fails structure validation (`details.path`, `details.pointer`) |
| `E_DISALLOWED_WIDGET` / `E_DISALLOWED_KEY` / `E_SHORTCODE` / `E_UNSAFE_HTML` / `E_UNSAFE_URL` | 422 | §2.5 |
| `E_CAP_ELEMENTOR` / `E_CAP_CONTAINER` / `E_CAP_NESTED` / `E_CAP_PLUGIN` / `E_CAP_PRO` | 422 | capability gate |
| `E_ASSET_MISSING` / `E_ASSET_HASH` | 422 | attachment absent, or its original's sha256 differs |
| `E_DRIFT` / `E_ROLLBACK_DRIFT` | 409 | client changes since the last push; `E_ROLLBACK_DRIFT` is lifted by `force:true` (§3.6) |
| `E_ROLLBACK_SUPERSEDED` | 409 | a newer import sits on top of the one to roll back (§3.6) |
| `E_SNAPSHOT_EXPIRED` / `E_SNAPSHOT_MISSING` | 410 | snapshot older than 30 days, or its rows are gone (§3.6) |
| `E_NETWORK_ACTIVE` | 409 | disconnect on a network-activated plugin (§3.7) |
| `E_PREVIEW_PUBLIC` | 422 | preview mode on an indexable site |
| `E_ELEMENT_DROPPED` / `E_GLOBAL_MISSING` / `E_VERIFY_FAILED` | job error | §6.4 |
| `E_CONFIRM` | 400 | disconnect confirmation missing |
| `E_INTERNAL` | 500 | unexpected; message is generic, details in the job log |

### 4. Package and transport

#### 4.1 Package files

| Path | Content |
|---|---|
| `manifest.json` | `{format:"marsos-site-package", formatVersion:1, packageId, projectId, deploymentId, generator:{compilerVersion}, target:{siteUrl, mode}, files:[{path, sha256, bytes}], counts:{pages,templates,menus,assets}, packageHash}`; `packageHash` = sha256 of canonical `files` (no timestamps, so it is deterministic) |
| `DESIGN.md` | the design brief, carried for audit; never parsed by the bridge |
| `design-system.json` | `{tokens:{…for record}, kit: KitDelta}` (ELEMENTOR_ENGINE_SPEC §4), including Hello keys and site-identity keys (`site_name`, `site_description`, `site_logo`, `site_favicon`). Site identity goes **through the kit** so a later client kit save does not overwrite our options with stale kit values (BF8) |
| `site-settings.json` | `{frontPage: marsosPageId \| null, unpublishMissing: true}`; nothing else is accepted |
| `pages/<marsosPageId>.json` | `{marsosPageId, title, slug, status:"publish", template, elementorData, pageSettings, compiledHash}` |
| `templates/<marsosPageId>.json` | Pro only: `{…as page, templateType:"header"\|"footer", conditions:["include/general"]}` |
| `navigation.json` | ELEMENTOR_ENGINE_SPEC §3 |
| `seo.json` | `{pages:{<marsosPageId>:{title, metadesc, focuskw, noindex, canonical?, ogImageAssetId?}}}` (plain text, ≤ 300 / 320 / 100 chars) |
| `assets/index.json` | `[{assetId, sha256, attachmentId, alt, decorative}]`; **no bytes** (§4.3) |
| `required-dependencies.json` | `{elementor:{min:"3.25.0", tested:"4.4.2"}, features:["container","nested-elements"], theme:"hello-elementor", plugins:[{slug:"wordpress-seo", required:false}], pro:false}` |

The package is assembled in memory by the app from DB rows. A zip copy is stored as a `wb_assets` blob only when it fits ≤ 4 MB (`wb_deployments.packageAssetId`). Otherwise only `packageHash` and the manifest are kept, and the package is recompiled deterministically from the pinned `wb_page_versions`.

#### 4.2 Pages removed from our tree

Pages carrying `_marsos_page_id` that are absent from the package are set to `draft`. They are never deleted. They are listed in `report.unpublished`.

#### 4.3 Asset bytes

1. The app first uploads the assets it has no remote attachment for on this connection (unit order in section 4.4); `/validate-package` runs after the package is compiled with those attachment ids and reports any hash still `missing`, in which case the app uploads again and recompiles once.
2. For each such asset, the app calls core `POST /wp/v2/media` (body = blob bytes ≤ 4 MB, `Content-Disposition: attachment; filename=<assetId>.<ext>`, `Content-Type` from `ALLOWED_IMAGE_MIMES` in `assets.ts`). It then calls `POST /wp/v2/media/<id>` with `alt_text`. This is core REST and not verified.
3. The attachment id is stored in `wb_assets.remoteMap[connectionId]`.
4. During apply, the bridge recomputes sha256 of the original file (`wp_get_original_image_path`, core, not verified: PoC-7). It sets `_marsos_asset_sha256`, or fails with `E_ASSET_HASH`, and sets `_wp_attachment_image_alt`.

Vercel's 4.5 MB inbound cap is not involved, because the bytes come from Postgres and go outbound.

#### 4.4 Our side: batched job driver

- **State.** One `wb_deployments` row per push (`kind`, `status`, `packageHash`, `manifest`, `remoteJobId`, `log`, `result`; verified in source at `prisma/schema.prisma:2576-2600`).
- **Driver.** The route `POST /api/website-builder/deployments/[id]/advance` (`maxDuration` 60) runs the units of `deploy-server.ts` in this order:
  1. freeze (pin the page versions)
  2. capabilities
  3. status
  4. upload missing media (assets; at most 4 uploads per call)
  5. compile (build the package; never twice for one deployment, except once after step 7 reports missing media)
  6. validate-package (the push stops with `NEEDS_CONFIRMATION` here when drift is found)
  7. when the bridge still reports media as missing: forget those remote attachment ids and go back to step 4, then compile again (once)
  8. begin
  9. parts
  10. commit
  11. repeated `step`
  12. finalize (GET `/import/{id}` and the result)

  Each call has a 45 s budget and starts a new unit only while 32 s are left. It saves progress to the row after every unit (compare-and-set on `updatedAt`) and returns. The client polls the deployment, and each poll calls `advance` again when the row is not terminal and no lease is held.
- **Lease.** `wb_deployments` has no `lockedAt`/lease column. A call claims the row by a conditional update on `status` and `updatedAt` (a `RUNNING` row is reclaimed only when its `updatedAt` is stale), and every save is a compare-and-set on `updatedAt`; a call that lost the row stops quietly. The bridge lock (`E_JOB_ACTIVE`) is the second line of defence.
- **Timeouts.** `step` calls use a 30 s timeout. `WP_TIMEOUT_MS` (20 s) is too short for a 15 s step plus network. Whether `wbWpFetch` accepts a per-call timeout is not verified; add the option if it does not.
- **Retries.** Network or timeout on `step`: repeat the same call with the same `Idempotency-Key`. Any `E_*` 4xx: stop, mark the deployment failed and show the error. No automatic re-push.

### 5. `GET /capabilities` response

```json
{
  "bridge": { "version": "0.2.0", "api": 1, "supported": true },
  "wp": { "version": "7.0", "multisite": false, "https": true, "environment": "production",
          "locale": "th", "blogPublic": true, "permalinks": "/%postname%/" },
  "php": { "version": "8.2.10", "maxExecutionTime": 30, "memoryLimit": "256M",
           "postMaxSize": "8M", "uploadMaxFilesize": "8M" },
  "elementor": { "active": true, "version": "4.4.2", "tested": true,
                 "features": { "container": true, "nested-elements": true },
                 "kitId": 7, "cssPrintMethod": "external",
                 "widgets": ["heading", "text-editor", "image", "button", "icon", "icon-box", "image-box",
                             "icon-list", "divider", "spacer", "nested-accordion", "testimonial", "counter",
                             "video", "google_maps", "social-icons", "shortcode", "wp-widget-nav_menu"] },
  "elementorPro": { "active": false, "version": null, "licenseActive": null },
  "theme": { "stylesheet": "hello-elementor", "template": "hello-elementor", "version": "3.5.2" },
  "yoast": { "active": true, "version": "28.9" },
  "formPlugins": { "contact-form-7": false, "wpforms": false, "fluentform": false },
  "cachePlugins": [],
  "user": { "id": 3, "manageOptions": true, "unfilteredHtml": true },
  "limits": { "maxPartBytes": 1048576, "maxParts": 200, "maxPackageBytes": 50331648,
              "maxPages": 100, "stepBudgetMs": 15000, "rateLimitPerMinute": 60 }
}
```

Notes:
- **Widget list.** `widgets` lists only the registered names that appear in our catalogue or in the package's opaque nodes. The full widget registry is not exposed.
- **Pro licence.** `elementorPro.licenseActive` is read from Pro's own public API when available. The method is not verified (no Pro source), so it is `null` when unknown and Pro templates are then not pushed. We never write Pro licence data.
- **Cache plugins.** `cachePlugins` comes from `is_plugin_active` over a fixed list (wp-rocket, w3-total-cache, litespeed-cache, wp-super-cache, autoptimize).
- **Container flags.** `features` is read with `Plugin::$instance->experiments->is_feature_active()` (verified usage at `E:includes/managers/elements.php:272`).

### 6. Import algorithm

`receiving → validating → snapshotting → applying → verifying → done`. `failed`, `rolled_back` and `cancelled` are terminal. A failure during `applying` or `verifying` triggers automatic rollback of the units already applied:
- rollback succeeds: state `rolled_back`, with `error` set
- rollback itself fails: state `failed`, with `rollbackError`

A failure before `applying` ends in `failed` with nothing written.

#### 6.1 Validate (`validating`)

Units, one per file:
1. **Manifest and parts.** File set = manifest. Each sha256 matches. Sizes are within limits.
2. **Structure.** Each JSON file matches its schema (hand-written PHP validators mirroring `schema/*.json`).
3. **Pages.**
   - Every element has `id` `/^[0-9a-f]{7}$/`, unique in the package and not used by a non-MarsOS post on the site.
   - Allowed `elType`/`widgetType`, allowed keys (§2.5), kses equality, URL schemes.
   - Every `globals/*?id=` refers to a system id or an item present in the kit after merge.
   - MEDIA ids are in `assets/index.json`.
4. **Capabilities** match `required-dependencies.json`.
5. **Drift** (final mode, no `force`).

#### 6.2 Snapshot (`snapshotting`)

One meta row `_marsos_snap_<objectKey>` per object the plan will touch. Each row holds JSON of the **raw stored values**:

| objectKey | Content |
|---|---|
| `post:<id>` | `{existed:true, post:{post_title, post_name, post_status, post_parent, menu_order}, meta:{_elementor_data, _elementor_page_settings, _elementor_edit_mode, _elementor_template_type, _elementor_version, _wp_page_template, _marsos_page_id, _marsos_pushed_sha256, _yoast_wpseo_title, _yoast_wpseo_metadesc, _yoast_wpseo_focuskw, _yoast_wpseo_meta-robots-noindex, _yoast_wpseo_canonical}, postHashAfter:null}`. Meta values are the raw strings from `get_post_meta($id,$k,true)`; an absent key is recorded as absent |
| `post:new:<marsosPageId>` | `{existed:false}`; the created id is filled in when created |
| `kit:<id>` | `{meta:{_elementor_page_settings, _elementor_data}}` raw |
| `options` | `{show_on_front, page_on_front, blogname, blogdescription, site_icon}` and theme mod `custom_logo` (the kit's site-identity save writes these, BF8) |
| `theme_mod:nav_menu_locations` | the array |
| `menu:<termId>` / `menu:new:<key>` | `{existed, name, items:[{db_id, type, object, object_id, url, title, parent, position}]}` |
| `attachment:<id>` | `{_wp_attachment_image_alt, _marsos_asset_sha256}` |

**Retention:** snapshots of the last 3 `done` imports. Older job posts are deleted at `begin` of a new import.

#### 6.3 Apply (`applying`)

The order is fixed. Each unit is idempotent and keyed (`unit:<kind>:<id>`):
1. **Assets.** Hash check, alt, `_marsos_asset_sha256`.
2. **Kit.** Read raw → merge (ELEMENTOR_ENGINE_SPEC §4) → `$kit->save(['settings'=>$merged])`. Hello menu keys are applied in unit 4.
3. **Menus.** Create or update each menu by `_marsos_menu_key`. Items for pages point at page ids that may not exist yet, so new pages are first **reserved**: `wp_insert_post` as `draft` with `_marsos_page_id`, in this unit.
4. **Kit (menus).** Second kit save setting `hello_header_menu` and `hello_footer_menu` to term ids, which sets `menu-1` and `menu-2` (BF6).
5. **Templates.** Pro only (P2).
6. **Pages**, one unit per page:
   1. `wp_update_post` with title, slug, status `publish` and template from `postFields`.
   2. `$doc = Plugin::$instance->documents->get($id, false)` (BF3).
   3. `$doc->set_is_built_with_elementor(true)` (BF4).
   4. `$doc->save(['elements'=>$data, 'settings'=>$pageSettings])` (BF1).
   5. Set `_elementor_template_type` to `wp-page` if absent (not verified: PoC-1).
   6. Yoast: `WPSEO_Meta::set_value` for `title`, `metadesc`, `focuskw`, `meta-robots-noindex` (`1`/`0`) and `canonical`, plus `opengraph-image` / `opengraph-image-id` when given (BF9; keys not verified: PoC-6).
7. **Unpublish.** Set `draft` on MarsOS pages missing from the package.
8. **Front page.** `update_option('show_on_front','page')` and `page_on_front`.
9. **CSS.** `Post` CSS `update()` per touched page and the kit; `files_manager->clear_cache()` when the kit changed (BF7).

#### 6.4 Verify (`verifying`)

Per page:
- **Element ids.** Read back `_elementor_data`. The set of element ids must equal the compiled set, otherwise `E_ELEMENT_DROPPED` with the missing ids.
- **Content.** Every compiled settings key and value must be present after decode, otherwise `E_VERIFY_FAILED` with the first JSON pointer. This also catches a kses mutation on multisite, where admins lack `unfiltered_html`.
- **Globals.** Every global id used must exist in the stored kit, otherwise `E_GLOBAL_MISSING`.
- **CSS.** `_elementor_css` must exist and not be `empty`.
- **Yoast.** `WPSEO_Meta::get_value` must equal the values written.
- **Drift baseline.** Write `_marsos_pushed_sha256` = canonical read-back hash.

Kit and menus:
- **Kit.** Read-back merge result equals the stored kit, ignoring `viewport_md` and `viewport_lg`.
- **Menu locations.** `nav_menu_locations` holds our menus.

#### 6.5 Report

The job `report` (§3.5) is written. The lock is released and state is set to `done`.

#### 6.6 Rollback

- **Order.** Reverse unit order, from the snapshot.
  - **Pages that existed:** restore post fields and raw meta with `update_post_meta($id, $k, wp_slash($raw))`, delete keys recorded as absent, then delete the post CSS.
  - **Created pages:** `wp_trash_post`. They stay recoverable by the client.
  - **Kit:** restore raw meta, then `clear_cache()`.
  - **Options and theme mods:** restore values.
  - **Menus:** restore items; delete created menus.
  - **Attachment alt:** restore.
- **Why raw writes here.** Rollback restores exact previous bytes, so raw meta writes are correct here and not a bypass of Elementor validation.
- **Drift guard (on-demand rollback, §3.6).** Checked once before anything is restored, over the pages and the kit of the import, by comparing the current hash with the stored `_marsos_pushed_sha256`. Any difference refuses with `E_ROLLBACK_DRIFT` unless `force`. The automatic rollback after a failed import has no guard (it restores what it just wrote).

**Not rolled back:**
- uploaded media (attachments stay and are listed in `report.mediaTouched`)
- WordPress post revisions created by the updates
- Elementor's own revision history
- Yoast indexables (Yoast rebuilds them on save; not verified)
- regenerated CSS files (rebuilt again on view)
- external page caches and CDNs
- emails or webhooks other plugins sent on publish

### 7. Elementor and WordPress PHP API usage

| Purpose | Call | Evidence |
|---|---|---|
| Get document | `\Elementor\Plugin::$instance->documents->get( $id, false )` | verified in source at `E:core/documents-manager.php:177` |
| Mark as Elementor | `$doc->set_is_built_with_elementor( true )` | verified in source at `E:core/base/document.php:954` |
| Save elements + page settings | `$doc->save( [ 'elements' => $e, 'settings' => $s ] )` | verified in source at `E:core/base/document.php:812-908` |
| Read stored data | `$doc->get_elements_data()` / `get_post_meta( $id, '_elementor_data', true )` | verified in source at `E:core/base/document.php:1139` |
| Active kit | `Plugin::$instance->kits_manager->get_active_kit()` | verified in source at `E:core/kits/manager.php:48` |
| Save kit | `$kit->save( [ 'settings' => $merged ] )` | verified in source at `E:core/kits/documents/kit.php:81-108` |
| Post CSS | `( new \Elementor\Core\Files\CSS\Post( $id ) )->update()` | class verified at `E:core/files/css/post.php:23`, `update()` at `E:core/files/css/base.php:133`; constructor args not verified |
| Clear all CSS | `Plugin::$instance->files_manager->clear_cache()` | verified in source at `E:core/files/manager.php:123` |
| Experiments | `Plugin::$instance->experiments->is_feature_active( 'container' )` | verified usage at `E:includes/managers/elements.php:272` |
| Yoast | `WPSEO_Meta::set_value( $key, $value, $id )`, `get_value( $key, $id )` | verified in source at `Y:inc/class-wpseo-meta.php:655,721` |
| Posts, menus, options, theme mods, kses, app passwords | WP core APIs named in §2–6 | not verified (no core source) |

Not used:
- Elementor's REST endpoints
- `Plugin::$instance->db` save helpers
- template-library import (it regenerates ids)
- raw `update_post_meta('_elementor_data')` outside rollback

### 8. Hand-over and disconnect

The order matters. The site must already be in its final state before access is removed.

1. **Final verification (app).** The latest deployment has state `done`. `/status` shows no drift. QA screenshots of every page at 1440, 768 and 390 are approved.
2. **Disconnect.** `POST /disconnect {confirm:"DISCONNECT"}` (§3.7). Store the returned `appPasswordUuid` in memory for step 5. The plugin is now inactive and its data is gone, so step 3.1 is already done; do not call the Bridge again (it answers 404).
3. **Remove the plugin** through core REST (not verified: PoC-14):
   1. (already done by `/disconnect`; a repeat is harmless) `POST /wp/v2/plugins/marsos-website-bridge/marsos-website-bridge {status:"inactive"}`
   2. `DELETE` on the same path. `uninstall.php` runs and removes the plugin's data (§1.4).
4. **Verify removal (app).**
   - `GET /wp-json/marsos-bridge/v1/status` returns 404 (`rest_no_route`).
   - `GET /wp/v2/plugins` no longer lists the slug.
   - Every page URL returns 200, and its screenshot matches step 1 within the QA threshold.
   - `GET /wp/v2/pages?per_page=100` still lists every page.
5. **Revoke the credential.** `DELETE /wp/v2/users/me/application-passwords/<uuid>` (core, not verified: PoC-8).
6. **Confirm revocation (app).**
   - `GET /wp/v2/users/me` with the old credential returns 401.
   - Wipe `appPasswordEnc` (and the null `bridgeKeyEnc`) from the connection row.
   - Set `wb_handovers.bridgeRemovedAt`, `credentialsRevokedAt` and `verifiedAt`.

**If a step fails, the process stops with the state recorded.** No retry loop runs. Failures and what follows:
- **Step 3 fails** (host blocks plugin deletion): the owner gets manual instructions. Step 5 still runs, so access is removed either way.
- **Step 5 fails:** the owner gets a wp-admin path to revoke the password by hand. Hand-over stays "incomplete" until step 6 passes.

The app also recommends that the client demotes or deletes the dedicated `marsos` user, reassigning its content. This is never automated.

### 9. Decisions to be confirmed by the proof of concept

Each of these is decided as written above. Each is to be confirmed by the proof of concept, by the named experiment (numbering as in ELEMENTOR_ENGINE_SPEC §8):

| Decision | Experiment |
|---|---|
| `Document::save` from a REST request behaves like the editor save; `_elementor_template_type=wp-page` is set or must be set by us | PoC-1 |
| Kit raw meta read + merge + `Kit::save` preserves client items and custom CSS | PoC-2 (B-12) |
| Yoast keys `title`, `metadesc`, `focuskw`, `meta-robots-noindex`, `canonical`, `opengraph-image(-id)` via `set_value` appear in `get_head` | PoC-6 |
| sha256 of `wp_get_original_image_path` matches the uploaded blob, including for big images WP scales | PoC-7 |
| `rest_get_authenticated_app_password()` returns the UUID for pinning; `DELETE /wp/v2/users/me/application-passwords/<uuid>` revokes it and the next call is 401 | PoC-8 |
| Uninstall leaves every page, the kit, menus and Yoast data rendering identically | PoC-9 (B-14, B-23) |
| 30 pages complete within the step budget without a unit applied twice | PoC-13 (B-21) |
| Plugin deactivate + delete through `/wp/v2/plugins/<plugin>` runs `uninstall.php` | PoC-14 |
| Elementor floor version 3.25.0 | PoC-1 repeated on 3.25.0 |

## Assumptions

- Client hosting allows HTTPS REST with Basic auth headers. Some hosts strip `Authorization`; `/status` then fails with `E_AUTH` and the app shows host-specific guidance.
- The client installs the plugin zip by upload in wp-admin (or the agency does it with the admin credential via core `POST /wp/v2/plugins`, which only installs from wordpress.org and therefore does not apply to a private zip; not verified). The MVP uses manual upload.
- `max_execution_time` is ≥ 15 s. Below that the step budget floor of 5 s applies and pushes take more steps.
- `Document::save` behaves identically when called inside a REST request as in the editor's AJAX save. This is not verified; PoC-1 checks it.

## Known limitations

- Rollback does not remove uploaded media or revisions (§6.6).
- Drift detection covers pages and the kit we pushed. It does not cover client-created pages, menus edited after push (reported only as a menu item count change), or Yoast edits.
- Multisite: site admins usually lack `unfiltered_html`, so Elementor's kses may alter content. Verify catches it and fails; there is no workaround in the MVP.
- Pro licence state cannot be verified without Pro source (`licenseActive:null`).
- Plugin removal through REST depends on host policy (some managed hosts disable plugin deletion).

## MVP priority

| Priority | Scope |
|---|---|
| P0 | §1 layout, activation, uninstall; §2 auth + pin + idempotency + limits; `/status`, `/capabilities`, `/validate-package`, `/import`, `GET /import/{id}`; apply units 1, 2, 6, 7, 8, 9; verify; snapshot + automatic rollback on failure |
| P1 | `/rollback` on demand (built 0.2.0), `/disconnect` (built 0.2.0) + hand-over sequence, drift reporting (built 0.2.0), menus + Hello header/footer (units 3, 4), Yoast, drift reporting, cache plugin warnings, `wb_deployments` lease migration |
| P2 | Pro templates (unit 5), `include=pages` export for adopting existing sites |

## Functional acceptance tests

PHPUnit with the WP test suite (wp-env) for B-1…B-14. Integration tests on the local PoC sites for B-15…B-24. None has run.

| ID | Test | Expect |
|---|---|---|
| B-1 | Any route with cookie + nonce as admin | 401 `E_AUTH` |
| B-2 | App password of an Editor | 403 `E_FORBIDDEN` |
| B-3 | Pinned password A, then call with admin password B | 403 `E_PIN_MISMATCH` |
| B-4 | HTTP (non-local) | 403 `E_HTTPS_REQUIRED` |
| B-5 | 61 requests in a minute | 429 with `Retry-After` |
| B-6 | Same Idempotency-Key, same body twice | identical response, one effect |
| B-7 | Same key, different body | 422 `E_IDEMPOTENCY_MISMATCH` |
| B-8 | `begin` while a job is active | 409 `E_JOB_ACTIVE` |
| B-9 | Package with `html` widget / `__dynamic__` / `custom_css` / free-text shortcode | 422 with the matching code, nothing written |
| B-10 | Heading title `<img src=x onerror=…>` | 422 `E_UNSAFE_HTML` |
| B-11 | Part whose content hash ≠ manifest | 422 `E_PART_HASH` |
| B-12 | Kit merge with client custom colour + custom CSS present | both preserved |
| B-13 | Static scan of the plugin: no `eval`, `unserialize`, `$wpdb->query`, `file_put_contents`, `WP_Filesystem`, `include $var` | zero matches (CI grep) |
| B-14 | Uninstall | no `marsos_*` options, no `_marsos_*` meta, no job posts; pages and kit unchanged |
| B-15 | Import §8 example page in final mode on 9401 | `done`; report has 23 element ids; `_marsos_pushed_sha256` set |
| B-16 | Re-import identical package | every page `unchanged` in report; read-back hash equal |
| B-17 | Import with an unknown widget that bypasses the allow-list (test build only) | `E_ELEMENT_DROPPED`, state `rolled_back`, page meta byte-equal to snapshot |
| B-18 | Client edits a page in the editor, then final import | 409 `E_DRIFT`; with `force` succeeds |
| B-19 | `/rollback` after a successful import | pages, kit, options, menu locations byte-equal to snapshot; created pages in trash; media kept |
| B-20 | Rollback after client edit | 409 `E_ROLLBACK_DRIFT` |
| B-21 | Step budget forced to 5 s with 30 pages | job completes across many steps; no unit applied twice |
| B-22 | Kill the PHP request mid-step (timeout), then step again | resumes at cursor; verify passes |
| B-23 | Hand-over sequence §8 | site renders identically, plugin gone, old credential 401 |
| B-24 | Yoast on a page | `get_head` shows title, description, robots |
