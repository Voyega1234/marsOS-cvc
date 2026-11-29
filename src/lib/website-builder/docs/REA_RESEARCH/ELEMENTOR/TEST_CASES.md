# Elementor Compatibility Engine: Test Cases

Target: Elementor Free **4.4.2** on a fresh WordPress site with Hello Elementor **3.5.2** and Yoast SEO **28.9**. On that site Container and Atomic experiments are default-on.

Test IDs cross-reference the spec files:
- C-* in COMPONENT_SPEC.md
- W-* in WIDGET_MAPPING.md
- R-* in RESPONSIVE_SPEC.md
- I-* in IMPORT_EXPORT_SPEC.md

## Observed behavior

The engine has three layers, and each one needs its own tests:
1. **Compile**: component tree to Elementor JSON. Unit tests, no WordPress needed.
2. **Push**: JSON to a WordPress site. Integration tests against a disposable local WP install, never a customer site.
3. **Edit round trip**: a customer opens the page in Elementor and saves. Manual or Playwright tests.

## Verified technical facts (with citations)

The assertions below rely on facts cited in the spec files. The key ones:

- **Element shape.** Elements have `id/elType/settings/elements/isInner`, and widgets add `widgetType` (`includes/base/element-base.php:651-673`, `includes/base/widget-base.php:783-788`).
- **Unknown types vanish without error** (`includes/managers/elements.php:79-111`). A missing element on the frontend is therefore the failure signal, not an error.
- **CSS is stale after a raw meta write** (`core/files/css/base.php:217-236,711-713`).
- **Hide value** is `hidden-<device>` (`includes/base/element-base.php:1479-1504`).
- **Yoast REST meta** is post-only, for three keys (`wordpress-seo/inc/class-wpseo-meta.php:286-312`).

## Proposed internal implementation

### 1. Compiler unit tests (Vitest, no network)

| ID | Case | Assertion |
|---|---|---|
| U-1 | Example 1 from COMPONENT_SPEC | Deep-equals the golden JSON |
| U-2 | Example 2 hero | Deep-equals the golden JSON; child containers `isInner:true`, `content_width:"full"` |
| U-3 | IDs | All `id` and repeater `_id` match `/^[0-9a-f]{7}$/`, unique per document, stable across two compiles of the same tree |
| U-4 | Widget skeleton | Every widget has `widgetType` and no `isInner`; every element has `elements` array |
| U-5 | Typography starter | Any `*_font_*` key implies sibling `*_typography:"custom"` |
| U-6 | Box shadow starter | Any `*_box_shadow_box_shadow` implies `*_box_shadow_box_shadow_type:"yes"` |
| U-7 | Alignment normaliser | Logical `end` produces `align:"end"` on heading and `align:"right"` on button |
| U-8 | Hide | `hidden.mobile` produces `hide_mobile:"hidden-mobile"` |
| U-9 | Responsive pruning | Mobile value equal to desktop emits no `_mobile` key |
| U-10 | Inactive breakpoints | `_laptop` dropped with a warning when the site kit lacks `viewport_laptop` |
| U-11 | Key allow-list | Every emitted key exists in the widget mapping table (W-8) |
| U-12 | Pro gate | `form`/`nav-menu` widget requested with `site.hasPro=false` fails compile with a clear error (I-10) |
| U-13 | Media | `image` without an attachment `id` fails compile (gallery always, image when an alt is required) |
| U-14 | Global leak guard | heading/text-editor/button without explicit colour gets either a literal or a `__globals__` reference, never empty |
| U-15 | JSON encoding | Thai text, quotes and `</script>` survive `JSON.stringify`, then PHP-equivalent slash/unslash, then `JSON.parse` (C-3) |
| U-16 | Row on mobile | `flex_direction:"row"` without `flex_direction_mobile` gets a lint warning |

### 2. Push integration tests (local WP in Docker or wp-env, throwaway DB)

| ID | Case | Assertion |
|---|---|---|
| P-1 | Companion plugin push of Example 1 | Meta `_elementor_edit_mode=builder`, `_elementor_template_type=wp-page`, `_elementor_version=4.4.2`; `GET` frontend 200 and contains heading text (C-2, I-1) |
| P-2 | Re-push changed colour via plugin | `uploads/elementor/css/post-<id>.css` mtime changes, or inline CSS shows the new hex (C-7) |
| P-3 | REST fallback push + `DELETE /elementor/v1/cache` | Frontend shows the new CSS |
| P-4 | REST fallback without cache clear on an already-rendered page | Old CSS still served. Documents why the step is mandatory (I-2) |
| P-5 | REST push as Editor role without `unfiltered_html` | `<script>` stripped from `html` widget (I-3) |
| P-6 | Yoast on post via REST meta | `_yoast_wpseo_title` stored; `/yoast/v1/get_head` shows it |
| P-7 | Yoast on page via REST meta | Not stored; engine reports the limitation (I-4) |
| P-8 | Yoast on page via plugin `set_value` | Stored; head shows title and description (I-5) |
| P-9 | Yoast noindex | Head contains `noindex` (I-6) |
| P-10 | Hello header menu | Menu in `menu-1`; header nav visible (I-7) |
| P-11 | Shortcode form | CF7 form renders inside the Elementor page (W-7, I-8) |
| P-12 | Gallery | 3 attachments uploaded, gallery renders 3 images (W-5) |
| P-13 | Accordion FAQ | FAQPage JSON-LD present when `faq_schema:"yes"` (W-6) |
| P-14 | Unknown widgetType | Frontend lacks the element and the engine post-push check flags it (render diff: expected text not found) |
| P-15 | Template JSON import | Import via `wp elementor library import` succeeds; IDs regenerated (I-9) |

### 3. Responsive and visual tests (Playwright at 1280, 1024, 767 and 375 px)

| ID | Case | Assertion |
|---|---|---|
| V-1 | Padding per device | Computed padding matches R-1 |
| V-2 | Hero stacks | Two columns side by side at 1280 px, stacked at 375 px (R-2) |
| V-3 | Row stays row | R-3 |
| V-4 | Hide mobile | `display:none` at 375 px (R-4, W-9) |
| V-5 | Heading font size | 48 px / 32 px (W-1) |
| V-6 | Kit colour leak | Heading colour is the design token, not `rgb(110,193,228)` (#6EC1E4) (C-6) |
| V-7 | Nested class | Child container has `e-child`, parent `e-parent` (C-5) |

### 4. Editor round trip (Playwright with a logged-in admin on the local WP)

| ID | Case | Assertion |
|---|---|---|
| E-1 | Open pushed page in Elementor | Editor loads, no "widget not found" / empty placeholders, Navigator shows the expected tree |
| E-2 | Change heading text and Update | `_elementor_data` keeps all our other keys unchanged (diff only on `title`) |
| E-3 | Switch to mobile view | Mobile values shown in the panel (R-6) |
| E-4 | Re-push after customer edit | Engine detects the customer change (hash of last pushed data ≠ current) and asks before overwriting |

## Assumptions

- The test WP is local and disposable. No test ever targets a customer site or the production database.
- The companion plugin exists for P-1, P-2 and P-8. Until it exists, only the REST fallback tests can run.
- Playwright runs from the project root, following the existing project convention.

## Known limitations

- Pro scenarios cannot be integration-tested without a Pro licence. U-12 covers the gate only.
- Atomic V4 elements are not covered.
- Multisite (no `unfiltered_html` for site admins) needs a separate environment.

## MVP priority

1. **P0:** U-1 to U-8, U-11, U-15; P-1, P-3, P-6, P-7; V-2, V-6; E-1, E-2.
2. **P1:** all other compiler units; P-8 to P-13; V-1, V-3 to V-5, V-7; E-3.
3. **P2:** P-14, P-15, E-4.

## Functional acceptance tests

The engine is MVP-ready when all of the following hold:
- The P0 list passes on a fresh Elementor 4.4.2 + Hello 3.5.2 + Yoast 28.9 site.
- E-1 and E-2 pass, meaning a customer can open and save our page with no data loss.
- Any push that hits a known limitation reports it explicitly. Examples: Yoast on pages via REST, no cache-clear permission, missing `unfiltered_html`.
