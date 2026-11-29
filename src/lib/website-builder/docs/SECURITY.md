# Website Builder: Security

This document gives the threat model and the controls of the Website Builder module. Each control is marked with one of two words:

- "implemented": the control is present in code that I found and read. This does not mean it has been proven on a real site. The current verified state is in CHECKLIST.md section 7: everything was measured on local WordPress Playground sites only, never on a real hosted WordPress site.
- "designed": the control is in the specs (mostly BRIDGE_API.md) but there is no code for it yet, or I did not find it.

Nothing is deployed. The plugin source is being changed by another worker while this is written, so plugin facts reflect a moment in time.

## 1. Assets to protect

1. The customer's WordPress site (content, settings, users, plugins).
2. The Application Password that gives MarsOS access to that site.
3. Unpublished designs, company profiles and customer documents held in `wb_*` tables.
4. The MarsOS system itself: its database, its single OpenRouter key and the other modules.
5. The customer's visitors (no script or markup injected into their pages).

## 2. Actors and entry points

| Actor or entry | Trust |
| --- | --- |
| MarsOS staff (not CLIENT) | trusted to use the module; admin-only actions are limited to ADMIN |
| Customer client reviewing a preview | untrusted, no staff session |
| Customer WordPress site and its responses | untrusted data source |
| DESIGN.md files, screenshots, uploaded documents, reference URLs | untrusted input |
| AI model output | untrusted input |
| Package arriving at the plugin | untrusted until the plugin re-validates it |
| Other plugins and themes on the customer's site | out of our control |

## 3. Transport and credentials

| Control | State |
| --- | --- |
| HTTPS only for every call to a customer site. `assertWpUrlAllowed` and `wbWpFetch` in `net.ts` require https through `checkCredentialUrl` and `safeFetch` (`requireHttps: true`). | implemented |
| The URL may not contain a username or password. | implemented (`net.ts`) |
| Loopback hosts allowed only when `NODE_ENV` is not production and `WB_ALLOW_LOCAL_WP=1`, only for `127.0.0.1` and `localhost`. | implemented |
| The plugin refuses non-HTTPS requests (`E_HTTPS_REQUIRED`); the only exception is a loopback host with `wp_get_environment_type()` equal to `local`. | implemented in plugin source |
| Application Password stored encrypted at rest (`encrypt` from `@/lib/crypto`, column `appPasswordEnc`). | implemented (`connections-server.ts`) |
| Application Password never sent to the browser: responses use `toConnectionDto` with a masked username and no secret. | implemented |
| Application Password never in AI prompts, logs or previews. Errors from `wbWpFetch` replace the password with `***` before they are thrown. No AI call exists yet, so the prompt rule is untested. | implemented for errors; designed for prompts and previews |
| Dedicated WordPress user for the connection, with only the capability the plugin needs (`manage_options` is checked by the plugin on every route). | implemented in plugin; the dedicated-user advice is designed |
| Cookie and nonce authentication are rejected by the plugin: it requires `rest_get_authenticated_app_password()` to return a UUID, so a logged-in administrator's browser cannot be driven into an import by CSRF. | implemented in plugin source |
| The plugin pins itself to one user and one Application Password UUID on first `GET /status` and compares with `hash_equals` afterwards. | implemented in plugin source |

## 4. SSRF and redirects

Threat: a customer, or a crafted record, makes the server fetch an internal address (metadata service, database host, localhost) or leak credentials to another host.

| Control | State |
| --- | --- |
| Address check including DNS resolution before the request (`checkCredentialUrl`, shared with Upload Article). | implemented |
| Same host only for the request; writes (POST, PUT, DELETE, PATCH) never follow a redirect; GET follows only same-host redirects. | implemented (`safeFetch` options in `net.ts`) |
| The WordPress path must start with `/`, may not contain `..` or `://`. | implemented |
| 20-second timeout on every call. | implemented |
| Reference URLs for design analysis go through the same kind of guard and are fetched without credentials. | designed (no code) |
| Preview and QA screenshot fetching uses the same guard. | designed |

Residual risk: the helper lives in the Upload Article folder (`src/lib/upload-article/safe-fetch.ts`). A change there changes this module. See INTEGRATION_MAP.md section 6.

## 5. Least privilege and the plugin's limits

The plugin must not be able to run code or reach arbitrary data, even if the app is compromised.

| Control | State |
| --- | --- |
| No route accepts PHP, SQL, a file path or a URL to fetch. | implemented in plugin source (routes are status, capabilities, validate-package, import, import/{id}) |
| Allow-listed settings only. The allow-list is shipped as code (`includes/allowlist.php`) and the package cannot extend it. | implemented |
| `html` widget rejected. | implemented in the tree validator (E-050), the compiler and the plugin allow-list (`rejectedWidgets`) |
| `__dynamic__`, `custom_css`, `_attributes` rejected (and `custom_attributes` unless empty). | implemented in `tree/fields.ts`, `tree/validate-tree.ts`, `elementor/compile.ts` and the plugin allow-list (`forbiddenKeys`) |
| Text is checked per class (plain, inline, rich) with `wp_kses` and a strict comparison: if kses would change the text, the package is rejected instead of silently cleaned. | implemented in plugin source |
| Shortcodes limited to three form plugins with a numeric id, and only when that plugin is active. | implemented in plugin source |
| Page templates limited to `default`, `elementor_header_footer`, `elementor_canvas`. | implemented in plugin source |
| The plugin writes only what it owns: pages it creates or updates, the Elementor kit, media it uploads, and a few options. Everything it writes is recorded in a snapshot. | designed; snapshot code present, behaviour not yet proven |
| Plugin data is removed on uninstall (`uninstall.php`). | implemented in source; PoC step for removal has not run |

## 6. Idempotency, concurrency, rollback

| Control | State |
| --- | --- |
| Every POST needs an `Idempotency-Key` (a UUID). The same key with a different body is refused (`E_IDEMPOTENCY_MISMATCH`). | implemented in plugin source; the app client sends one key per logical request |
| One import job per site at a time (single-job lock, `E_JOB_ACTIVE`). | implemented in plugin source |
| Rate limit of 60 requests per minute per site. | implemented in plugin source |
| Snapshot before apply, and automatic rollback when an import fails. | rollback code exists (`class-snapshot.php`, `class-rollback.php`); not proven by the Proof of Concept |
| On-demand `POST /rollback` and `POST /disconnect` routes. | implemented in plugin source (0.2.0); run in the local end-to-end test (CHECKLIST.md), not on a real hosted site |
| Drift check: refuse to overwrite a page the customer changed since the last push, unless `force` is given. | designed |

## 7. Untrusted input and prompt injection

Everything below is data. None of it may be treated as an instruction to the system, and none of it can grant a permission.

- DESIGN.md: `design-md.ts` is a deterministic reader. Every value that can reach CSS passes through a colour or font sanitiser or a unit whitelist. State: implemented. When a DESIGN.md is later sent to a model, it must be wrapped as quoted data and the model's output must still pass the validator. State: designed.
- Uploaded documents, screenshots, reference pages, WordPress content: same rule. The only authority over what the model may do is the server-side code, not the text it reads.
- AI output: always a patch. The patch engine validates it; an out-of-catalogue node, a forbidden key, an `html` widget or a disallowed tag such as `script` or `iframe` (`tree/text.ts`) is rejected. Attribute and URL-scheme rules (`on*` attributes, `javascript:` links) are specified in COMPONENT_SCHEMA.md section 5; I did not confirm them line by line in code. State: validator implemented; AI path not built.
- Prompt injection must not grant permissions. The model has no tool that pushes, deletes, discloses credentials, changes a connection or changes a role. Those actions are separate API routes that check the staff session and role, and the model's text cannot call them. State: designed (AI engine not built).
- Uploaded ZIP files: reading is bounded (`zip-read.ts` has a default entry size limit of 2 MB). Design Library import checks limits (`DESIGN_IMPORT_LIMITS`). State: implemented.
- Image bytes from an upload or from AI are stored as data, hashed, and checked for type before they enter a package. State: partly implemented (`assets-server.ts`, plugin `class-apply-assets.php` re-computes a hash); not reviewed in depth.

## 8. Access control inside MarsOS

| Control | State |
| --- | --- |
| Every route calls `requireWb()` (401 without session, 403 for the role CLIENT). | implemented |
| Every query filters by `organizationId`. | implemented in the files read; a full audit has not been done |
| Admin-only actions use `isWebsiteBuilderAdmin` (settings, deleting a customer, revoking someone else's connection). | implemented |
| Errors are mapped by `serverError`, which does not return stacks or secrets. | implemented |
| CLIENT accounts see a design only through a preview link. | designed |

## 9. Preview links (phase 8)

| Control | State |
| --- | --- |
| Private: a long random token, not guessable, no listing. | designed |
| Revocable by staff at any time. | designed |
| Expiring: every link has an expiry date and stops working after it. | designed |
| `noindex`: response header and meta tag so search engines never index a preview. | designed |
| A link shows the approved or draft version it was made for and nothing else; it exposes no staff API. | designed |
| Comments from the preview are text only, length-limited, and rendered escaped. | designed |

No preview code exists. The table `wb_previews` exists in the SQL file only.

## 10. Hand-over sequence

The order matters; the site must be in its final state before access is removed (BRIDGE_API.md section 8).

1. Final QA: the latest deployment is `done`, no drift, screenshots at 1440, 768 and 390 approved.
2. Disconnect: `POST /disconnect` with an explicit confirmation word. Keep the Application Password UUID in memory.
3. Remove the plugin through core REST: deactivate, then delete. `uninstall.php` removes the plugin's data.
4. Verify removal: the bridge route returns 404, the plugin is no longer listed, every page still returns 200 and matches the final screenshot.
5. Revoke the Application Password through core REST.
6. Confirm revocation: the old credential returns 401. Then wipe the stored `appPasswordEnc` and record the dates in `wb_handovers`.

If a step fails the process stops and records its state; it does not loop. If plugin deletion is blocked by the host, the owner gets manual steps and the password is revoked anyway. State: implemented (the `/disconnect` route, `handover-server.ts`, the Handover page). It ran in the local end-to-end test (CHECKLIST.md): all Bridge routes answered 404 afterwards and the pages stayed up. Not run on a real hosted site.

## 11. Secrets in the repository and in logs

- No credential is written into docs, tests or fixtures. Local test credentials come from environment variables.
- `console.error` in `server.ts` logs the error message only.
- The local database used by tests is `127.0.0.1` only. `.env.local` points at production, so no module script may read it for local work. `wb-apply-local-sql.mjs` is for the local database only.

## 12. Known gaps

- The SSRF helper is shared with another module (coupling).
- The plugin allow-list is a hand copy of the TypeScript catalogue until generation exists.
- Nothing has been run against a hostile package or a hostile site.
- No dependency audit, penetration test or load test has been done.
- The app route middleware behaviour for the new paths has not been checked (INTEGRATION_MAP.md section 4).
