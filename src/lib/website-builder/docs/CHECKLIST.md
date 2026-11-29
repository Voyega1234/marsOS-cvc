# Website Builder — Validation Checklist

Last run: 2026-11-29. Every line below records something that was actually executed. Items that were not run are
listed under "Not validated" and "Not built"; nothing there may be reported as working.

## Test environment

- Three local WordPress Playground sites (PHP 8.3, SQLite, one worker each): `source` (port 9400), `dest` (9401),
  `fresh` (9402). Elementor 4.4.2 (free), Yoast SEO 28.9, MarsOS Website Bridge 0.1.0.
- Playground is a WebAssembly sandbox. It is not real hosting: no MySQL, no page cache, no CDN, no security plugin,
  no Elementor Pro. Results must be repeated on a real staging site before the first customer push.
- No paid AI call was made. No production database, no production WordPress site and no external account was touched.

## 1. Push to WordPress (Elementor)

| Check | Result |
| --- | --- |
| Bridge plugin end-to-end suite (status, capabilities, validate-package, import state machine, snapshot, automatic rollback, refusals, Yoast group) | 77 / 77 passed on `source` at the time of this section; the suite later grew to 147 checks, see section 8 |
| Example page pushed to `source`, `dest`, `fresh` | Import `done`, pixel difference 0 between sites |
| Figma + Stitch page pushed to `dest` and `source` (final build) | validate ok, 5 / 5 steps, 41 Elementor elements |
| Same page, `dest` vs `source`, screenshots at 1440 / 768 / 390 | 0 different pixels at all three widths |
| Rendered measurements (heading text, colour, gap, padding, card order), `dest` vs `source` | Identical |
| HTML widgets / shortcode widgets on the page | 0 |
| Scripts or event handlers inside the page content | 0 |
| Browser page errors, failed requests, horizontal overflow | 0 / 0 / none, at all three widths |
| Page opened in the real Elementor editor (`fresh`) | Loads, 41 elements, 0 unknown widget types, 0 page errors |
| Native edit in the Elementor editor (heading text) then save | Saved, visible on the public page, all other measurements unchanged |

"No distortion" here means: the same package renders pixel-identically on two independent WordPress sites, and the
rendered values equal the values in the MarsOS tree. The "MarsOS preview vs WordPress" comparison is a separate
check; it is recorded in section 6 (added 2026-11-29). It was measured on a local Playground only.

## 2. Yoast SEO

| Check | Result |
| --- | --- |
| Title, meta description, canonical (Thai path), robots, og:title, og:description, og:image, Yoast marker in the public `<head>` | All match exactly on `dest` and `source` (`seoReport` written 1, skipped 0) |
| Update, noindex, canonical and og removal, empty strings delete keys, empty map is a no-op, 9 refusal cases | Passed (part of the 77) |
| Rollback restores the previous Yoast values | Passed |

Not checked: the meta keys were verified through the rendered head, not by reading post meta directly.

## 3. Handover and disconnect (`fresh`)

| Step | Result |
| --- | --- |
| Revoke the Application Password | Bridge answers 401 `E_AUTH` with the old password |
| Delete the Bridge plugin folder | Bridge route returns 404 `rest_no_route` |
| Public page after removal | HTTP 200, 0 different pixels at 1440 / 768 / 390 versus before removal |
| Yoast head after removal | Identical to before removal |
| References to the Bridge in the page HTML | 0 |

The site keeps working with Elementor and Yoast only. This table records a manual run done when the plugin had no
`/disconnect` or `/rollback` endpoint. Plugin 0.2.0 has both routes, and the scripted handover in section 7 (2026-11-29)
used them.

## 4. Figma hand-off (file based)

| Check | Result |
| --- | --- |
| Engine tests (`interop/figma/export.test.ts`, `import.test.ts`) | 7 / 7 and 14 / 14 |
| Round-trip chain: export, edits file, preview, validated patch, new tree | 12 / 12 checks |
| Edits visible on the pushed WordPress page | Heading text and accent colour `rgb(228, 87, 46)`, hero gap 40px, mobile-only padding 28px, card order changed |
| Things that cannot exist in Elementor (rotation, opacity) | Rejected, tree untouched |
| Colour outside the design tokens | Flagged, not applied without confirmation |

Not validated: the real Figma application. The edits file was written by a script in the shape the Figma plugin is
specified to produce. The Figma plugin source exists (`interop/figma/plugin/`) but has never been run inside the real Figma application.

## 5. Google Stitch hand-off (file based)

| Check | Result |
| --- | --- |
| Engine tests (`interop/stitch/tailwind.test.ts`, `import-html.test.ts`, `export.test.ts`) | 16 / 16, 21 / 21, 6 / 6 |
| Chain: prompt + DESIGN.md out, HTML in, validated insert-only patch | 11 / 11 checks |
| Existing nodes after import | Untouched (Figma edits still present) |
| Hostile content in the HTML (script, `onclick`, `javascript:` link, external fetch) | Dropped and reported |
| Imported section pushed to WordPress on two sites | 0 different pixels between sites |

Compared with the original Stitch HTML rendered in Chrome, the WordPress result is **not** pixel-faithful:

| Original | In WordPress | Reported to the user |
| --- | --- | --- |
| Absolutely positioned badge | Full-width bar above the section | `ABSOLUTE_POSITION`, `POSITION_OFFSET` |
| Two-column CSS grid | Stacked in one column | `GRID_LAYOUT` |
| Inline SVG | Removed | `SKIPPED_SVG` |
| Fonts and colours from the HTML | Project design tokens | `COLOR_NOT_IN_TOKENS` (by design) |
| Negative or `auto` margins | Ignored | `MARGIN_IGNORED` |

Not validated: real Google Stitch output. The HTML is a hand-written fixture in the Stitch style
(`interop/stitch/fixtures/stitch-landing.html`).

## 6. Preview renderer fidelity (2026-11-29)

Added 2026-11-29. The preview renderer (`render/document.ts`, `render/page.ts`) was rewritten to mirror Elementor's own
box model (ELEMENTOR_ENGINE_SPEC.md section 6a), and the compiler was changed in two places (`elementor/emitters.ts`,
`elementor/compile.ts`; ELEMENTOR_ENGINE_SPEC.md section 1). Everything below was measured on a local WordPress
Playground with Elementor 4.4.2 and Hello Elementor 3.5.2.

| Check | Result |
| --- | --- |
| DOM and computed-style comparison, MarsOS preview vs WordPress, 4 pages at 1440 / 768 / 390 (scratch script, not part of the repository). Element position and size tolerance 0.6px, plus 36 computed style properties per element | 288 elements, 900 parts compared, 0 differing parts, apart from the icon difference below |
| Same comparison on the all-options fixture at 1440, before the rewrite | 224 differing parts |
| Known difference: icons | MarsOS draws a Font Awesome glyph (`<i>`), WordPress an inline SVG; WordPress shows 36 extra `<path>` nodes. The icon box is the same size on both sides |
| Pixel comparison with `scripts/wb-visual-qa.mjs` (2% threshold) | 12 / 12 shots within the threshold, largest difference 0.03%. Before the rewrite: 0 / 9 |
| Bridge validator on the new compiler output | Accepted the settings; the push finished `DONE` for 4 pages |
| Unit tests | `render/render.test.ts` 20 / 20, `elementor/compile.test.ts` 20 / 20, `scripts/wb-visual-qa.test.mjs` 18 / 18 |

The all-options fixture page covers every catalogue field of container, heading, text, image, button, icon box and
spacer. It includes responsive overrides, token-linked and literal typography, a button without a link, an icon box
without an icon, a spacer without a height, and nested boxed and full-width containers.

Visual QA script: pages created by the product use the template `elementor_canvas`, so the whole page comes from
MarsOS and is compared full-page. A page on `elementor_header_footer` also shows the WordPress theme's header and
footer, which MarsOS does not draw. For such pages the script compares only the Elementor content region on both
sides and writes a note on the shot (TEST_PLAN.md section 5).

Limits:

- Measured only on the local Playground with Elementor 4.4.2 and Hello Elementor 3.5.2. Other Elementor versions,
  other themes and a real hosted WordPress were not measured.
- The custom font in the test design system fell back to the same generic font on both sides, so a web-font loading
  difference was not exercised.
- No real Figma or Stitch export, no real paid AI call and no customer WordPress site was involved.

## Defects found during this validation and fixed

1. **Compile refused the imported page (E-071).** The imported image kept the alt text from the HTML while the mapped
   library asset had another alt; WordPress renders the attachment alt. `assetIdForUrl` may now return
   `{ assetId, alt, decorative }`; the library alt wins and `IMAGE_ALT_FROM_LIBRARY` is reported.
2. **Image overflowed its box on mobile and the footer overlapped it.** Elementor column containers wrap on mobile, and
   a wrapped widget is sized from the image's natural width. A percentage-width image now also sets the widget width
   to 100%. Measured after the fix at 390px: widget 358px, image 358px.
3. **Margins were dropped** (`mb-8` on a heading touched the cards). Non-negative margins now map to Elementor margin,
   including tablet and mobile overrides.
4. **Button row was left-aligned inside a centred column.** A child container without its own width now inherits the
   parent's centre / end alignment.

Known remaining risk: rule 2 lives in the Stitch importer only. An image node created by another path with a
percentage width and a small source file can still overflow on mobile; the compiler does not guard it yet.

## Not built, not tested (cannot be validated)

- Bridge plugin: navigation menus, theme header / footer, Pro templates.
- Asset upload de-duplication: the push now uploads only assets that have no stored attachment for the connection
  (`deploy-server.ts`, unit `assets`); this was not re-measured for duplicates.
- Not tested anywhere: a real hosted WordPress, other Elementor or theme versions, real Figma or Google Stitch export
  files, the Figma plugin inside real Figma, real paid AI calls.

## Required before the first real customer push

1. Repeat sections 1 to 3, the section 6 comparison and the section 7 end-to-end run on a real staging WordPress (MySQL, real theme, caching plugin, Elementor Pro if the
   customer uses it).
2. Run one real Figma file and one real Stitch export through sections 4 and 5.
3. Owner runs `scripts/sql/add-website-builder-tables.sql` on production; nothing has been applied there.

## 7. End-to-end run and final test counts (2026-11-29)

Measured by the lead on 2026-11-29, local machine only.

**End-to-end run.** `src/lib/website-builder/e2e-playground.itest.ts` against three local WordPress Playground sites
(WordPress 7.1.5, Elementor 4.4.2 free, Yoast SEO 28.9, Hello Elementor 3.5.2), real push, QA and handover code, no AI
call: 12 / 12 steps pass. The steps: fixture; connection A; PREVIEW push; structural QA; public HTML check (Yoast title
and description, noindex, media-library image); second push after one heading change; rollback; preview link and client
approval lock; connection B on a fresh site; FINAL push with the project DEPLOYED and the pages indexable; structural QA
and approve; handover with DISCONNECT and REVOKE (all Bridge routes answer 404 afterwards, the pages stay up, the project
is HANDED_OVER).

**Precondition found on that run.** The handover step removes the Bridge plugin folder and revokes the Application
Password on the "fresh" site. Before every E2E run, copy the plugin folder back to
`<fresh>/wp-content/plugins/marsos-website-bridge`, issue a new Application Password and activate the plugin. Without
that, steps 8a to 9 fail with "bridge plugin folder missing on fresh".

**Final test counts.**

| Suite | Result |
| --- | --- |
| Unit tests, all 43 `*.test.ts` files under the module | All pass; `render/render.test.ts` 20 / 20, `elementor/compile.test.ts` 20 / 20 |
| `scripts/wb-visual-qa.test.mjs` | 18 / 18 |
| Integration tests (`*.itest.ts`, local Postgres only), 14 files | All pass: routes-server 10, server 3, deploy-build 13, deploy-server 13, design-library 9, foundation 9, generate-server 8, handover-server 9, interchange 10, pages 9, qa-server 6, render-server 6, reviews-public 8, reviews 14 |
| End-to-end run on three local Playground sites | 12 / 12 |

**Still not tested anywhere:** a real hosted WordPress, other Elementor or theme versions, real Figma or Google Stitch
export files, real paid AI calls.

## 8. Last verification round (2026-11-29, evening)

Measured by the lead on the local machine only: local dev server, local Postgres, local WordPress Playground sites
(WordPress 7.1.5, Elementor 4.4.2 free, Yoast SEO 28.9, Hello Elementor 3.5.2). No AI button was pressed and no paid
call was made.

| Check | Result |
| --- | --- |
| Bridge plugin suite on `source` (147 checks, plugin 0.2.0) | 143 passed in the full run. The 4 failures were all in the Yoast group and all had one cause: the test site carries a local helper that forces "discourage search engines" on (needed for PREVIEW pushes), so Yoast printed `noindex` and no canonical. With that helper switched off, the Yoast group alone passed 34 / 34. Together every one of the 147 checks has passed, in two runs, not in one. |
| End-to-end run (`e2e-playground.itest.ts`) after it was changed to read `WB_E2E_PLAYGROUND_ROOT` | 12 / 12; without the variable it stops with exit code 2 |
| Isolated production build (copy of the project, local database) | exit 0, compiled successfully |
| Type check, module files | no errors |
| React hooks lint, module files | no rules-of-hooks errors, no exhaustive-deps warnings |
| Download bundles (`bundles/bundles.test.ts`) | 6 / 6; the zips served by `/api/website-builder/downloads/…` have the same SHA-256 as the packer output; an unknown name answers 404 |
| Every module API route calls `requireWb` | yes (no route file without it) |
| All 16 Website Builder screens opened in a headless browser | no page error, no failed request. Two known messages were left out: the dev server cancelling a link prefetch, and the sandboxed comparison frame refusing scripts of the customer page (intended) |

On-screen flow, one project, clicked in a headless browser from start to end:

| Step on screen | Result |
| --- | --- |
| Editor canvas: edit a heading in place, autosave, restore | text changed, look unchanged, one copy of each style block before and after, no page error |
| PREVIEW push when the site already has another page with the same slug | refused and rolled back by itself with a Thai message that names the page and the slug (`E_VERIFY_FAILED`) |
| PREVIEW push (4 pages) | DONE, 4 pages created |
| "ตรวจโครงสร้างหน้าเว็บ" | 200, all 4 pages pass |
| Plan download, `scripts/wb-visual-qa.mjs`, report upload | 12 / 12 shots within 2 % (largest 0.03 %); upload 200. A report made for another push is refused with 400 "deploymentId ไม่ตรงกับการ push นี้" |
| "อนุมัติ QA" | 200, screen shows "อนุมัติแล้ว" |
| Client link: create, open as an outside visitor, wrong token, revoke | 201; pages 200 with `noindex` header, no scripts, no edit attributes; wrong token 404; after revoke 404 with the Thai message |
| "Push ขึ้นเว็บจริง" before client approval | button disabled |
| Review screen: create link, record "อนุมัติ", confirm "อนุมัติและล็อก" | 201; project APPROVED and locked; unlock button appears |
| "Push ขึ้นเว็บจริง" + confirm, to the `fresh` site | DONE, 4 pages created, project DEPLOYED, public pages 200 and indexable |
| QA on the FINAL push: structure check, approve | 200 / 200 |
| Handover screen: "เริ่มส่งมอบ", then "ทำขั้นถัดไป" with typed DISCONNECT and REVOKE | the button stays disabled until the exact word is typed; ends "ส่งมอบเสร็จแล้ว"; project HANDED_OVER; plugin folder gone; Bridge status route 404 and WordPress 401 with the old password; public pages still 200 |

Not covered by this round: the same list as at the end of section 7. The on-screen flow ran on the local Playground
sites only.
