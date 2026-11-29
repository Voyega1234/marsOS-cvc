# Website Builder: Elementor Compatibility Engine

Status: decision document for the MVP. Targets: Elementor Free **4.4.2** (`E:elementor.php:6`, requires WP 6.8 at `:10`), Hello Elementor **3.5.2** (`H:style.css:7`) and Yoast SEO **28.9** (`Y:wp-seo.php:11`, requires WP 7.0 at `:19`). Pro is optional.

Citation prefixes `E:`, `H:` and `Y:` are the same as in COMPONENT_SCHEMA.md. WordPress core source was **not** available, so every claim about a WP core function is marked "not verified". Except for the items recorded as run in section 6a and in CHECKLIST.md, nothing here has been run.

The engine has four parts:
1. **Compiler**: pure TypeScript in the app.
2. **Applier**: PHP in the MarsOS Website Bridge plugin (BRIDGE_API.md §6–7).
3. **Decompiler**: app side; reads the bridge's export.
4. **Draft renderer**: React in the app. It is never authoritative.

The authoritative preview is real Elementor on a preview WordPress site.

---

## Observed behavior

- Elementor builds a page from `_elementor_data`, and builds the page's CSS from the same settings into `uploads/elementor/css/post-<id>.css`. The default print method is `external` (verified in source at `E:includes/settings/settings.php:424`). The CSS meta is `_elementor_css` (verified in source at `E:core/files/css/post.php:30`).
- `Document::save($data)` is the one entry point that writes elements and page settings together. It then deletes the post's CSS so that the CSS is rebuilt on the next view (verified in source at `E:core/base/document.php:812-908`).
- A raw `update_post_meta('_elementor_data', …)` bypasses element validation and leaves stale CSS (research `TEST_CASES.md` facts, citing `E:core/files/css/base.php:217-236,711-713`). The engine therefore never writes element meta directly.
- Kit settings and page settings are **replaced** whole on save, not merged: `save_settings` writes the full array. Verified in source at `E:core/settings/page/manager.php:204-213` and `E:core/kits/documents/kit.php:81-108` (Kit::save → parent save → tab `on_save` → `clear_cache`).

## Verified technical facts

| # | Fact | Evidence |
|---|---|---|
| EF1 | `Document::save` order: editable check → kses **only if the user lacks `unfiltered_html`** → `save_settings` (if settings non-empty) → `save_elements` (if `elements` set) → `save_version` → delete CSS. | verified in source at `E:core/base/document.php:812-908` |
| EF2 | `save_elements` runs `get_elements_raw_data(…, true)`. That calls `get_data_for_save` on every element, drops elements that cannot be instantiated, then `wp_slash(wp_json_encode())` → `update_metadata('post', …, '_elementor_data', …)`. | verified in source at `E:core/base/document.php:1074-1127,1380-1420` |
| EF3 | `get_data_for_save` normalises SVG icon settings and calls the element's `on_save`. | verified in source at `E:includes/base/element-base.php:675-694` |
| EF4 | Unknown setting keys survive `sanitize_settings`. Only unknown `__dynamic__` tags are removed, and repeaters are recursed into. | verified in source at `E:includes/base/controls-stack.php:1159-1162` and `sanitize_settings` |
| EF5 | Page settings: `post_title` and `template` are special. They are applied to the post (`post_title`) and `_wp_page_template` (`template`) and stripped before the meta write. | verified in source at `E:core/settings/page/manager.php:109,156,316-321`, `E:core/settings/base/manager.php:168-185` |
| EF6 | Template slugs `elementor_canvas` and `elementor_header_footer`. | verified in source at `E:modules/page-templates/module.php:35,40` |
| EF7 | Active kit id option `elementor_active_kit`, read with `Kits\Manager::get_active_id()`; `get_active_kit()` returns the document. | verified in source at `E:core/kits/manager.php:22,30,48` |
| EF8 | Kit layout tab `before_save` writes `viewport_md`/`viewport_lg` from the breakpoints. Site-identity tab writes `blogname`, `blogdescription`, `site_icon` and `custom_logo` only when `post_status` is `publish`. | verified in source at `E:core/kits/documents/tabs/settings-layout.php:273-296`, `settings-site-identity.php:133-158` |
| EF9 | Kit keys: `container_width` (default 1140px, `settings-layout.php:53`), `space_between_widgets` (`:104`), `page_title_selector` (`:137`), `system_colors`/`custom_colors` (`global-colors.php:106,128`), `system_typography`/`custom_typography` (`global-typography.php:165,187`). | verified in source at the paths given |
| EF10 | Hello header/footer are driven by kit keys. Header: `hello_header_logo_display` (`settings-header.php:96`), `…_tagline_display` (`:97`), `…_menu_display` (`:98`), `…_width` (`:225`), `…_logo_type` (`:313`), `…_menu` (`:624`), `…_menu_layout` (`:634`), `…_menu_dropdown` (`:667`). Footer: `hello_footer_logo_display` (`settings-footer.php:51`), `…_layout` (`:119`), `…_width` (`:208`), `…_menu` (`:608`), `…_copyright_text` (`:668`). | verified in source at the paths given |
| EF11 | Saving the kit with `hello_header_menu` sets theme mod `nav_menu_locations['menu-1']`, and `hello_footer_menu` sets `['menu-2']`. | verified in source at `H:includes/settings/settings-header.php:751-758`, `settings-footer.php:719-722` |
| EF12 | Hello's dynamic footer passes the copyright through `wp_kses_post`. | verified in source at `H:template-parts/dynamic-footer.php:55-57` |
| EF13 | Elementor exposes `DELETE /elementor/v1/cache` (files manager), clearing all generated CSS. | verified in source at `E:core/files/manager.php:123,398-399` |
| EF14 | Unknown widget types render nothing, with no error, and are also dropped when saved. | verified in source at `E:includes/managers/elements.php:79-111`, `E:core/base/document.php:1110-1114` |
| EF15 | Container is a stable feature on 4.4.2. Many paths check `is_feature_active('container')`, e.g. `E:includes/managers/elements.php:272`. | verified in source at `E:core/experiments/manager.php:408`; default state of `nested-elements` not verified |

## Proposed internal implementation

### 1. Compiler

```ts
// src/lib/website-builder/elementor/compile.ts — pure, synchronous, no I/O
export function compileDocument(input: {
  doc: WbDocument;                       // COMPONENT_SCHEMA §1
  designSystem: ResolvedDesignSystem;    // tokens with values + kit item ids
  assets: AssetMap;                      // assetId -> {attachmentId, url, alt} for THIS connection
  links: LinkMap;                        // pageId -> permalink for THIS connection
  caps: BridgeCapabilities;              // BRIDGE_API §5
}): CompileResult;

export interface CompileResult {
  ok: boolean;
  issues: ValidationIssue[];             // any E- makes ok=false, output empty
  elementorData: ElementorElement[];     // _elementor_data
  pageSettings: Record<string, unknown>; // _elementor_page_settings (without special keys)
  postFields: { post_title: string; post_name: string; post_status: "publish" | "draft"; page_template: string };
  compiledHash: string;                  // sha256 of canonical(elementorData, pageSettings, postFields)
}

export function compileKit(ds: ResolvedDesignSystem, hello: HelloSettings | null, caps: BridgeCapabilities): KitDelta;
export function compileSite(input: SiteInput): SitePackage;   // all documents + kit + navigation + seo -> package files
```

Steps:
1. **Validate.** Run COMPONENT_SCHEMA §6 on the whole document plus the capability gates (V-081). Stop on any `E-`.
2. **Resolve to IR.** For each node, build one resolved record:
   - token refs → `{globalId}` for colour/typography, literal for spacing/radius (T1–T5)
   - asset refs → MEDIA values from `assets`
   - `{pageId}` links → absolute URLs from `links`
   - inherited responsive values computed and equal overrides pruned. Exception: the `noPrune` fields keep a tablet or mobile value even when it equals the desktop value, because Elementor's own device default differs from the desktop value there. They are exactly container `width`, container `boxedWidth`, container `direction` and icon-box `position`; the flag is set per field in `elementor/emitters.ts`, and fields without it are still pruned.

   The draft renderer reads this **same IR** (§6), so draft and Elementor cannot disagree about values. They can only disagree about CSS.
3. **Emit.** Walk `roots` depth-first and call the catalogue emitter per type (COMPONENT_SCHEMA §3.1). Each emitter is a table-driven key mapper; no emitter contains free-form logic beyond the mapping table.
4. **Enforce defaults.** Defeat kit leaks:
   - Every container gets explicit `padding` and `flex_gap` (padding `0` when not designed). This overrides the 10px padding and 20px gap fallbacks (COMPONENT_SCHEMA F6).
   - Every G control gets a global or literal (V-041).
   - Child containers get `isInner:true`, and accordion item bodies get `content_width:"full"`.
   - `enforceWidgetDefaults` (`elementor/emitters.ts`) stops Elementor's own control defaults from leaking into widgets that have no value:
     - an icon box without an icon compiles `selected_icon: { library: "", value: "" }` (otherwise Elementor draws a star)
     - an icon box without a description compiles `description_text: ""` (otherwise Elementor shows lorem text)
     - a spacer without a height compiles `space` 20px (Elementor's default is 50px)
     - a button without a link compiles an empty link object (otherwise Elementor renders `href="#"`)
5. **Assert.**
   - Every key emitted is in the mapping allow-list (U-11).
   - No `html` widget, `__dynamic__`, `custom_css` or `_attributes` appears (V-050).
   - Every text field is clean (V-052).
   - Every `globals/colors?id=X` / `globals/typography?id=X` refers to a system id or to an item in `compileKit` output (V-043).
6. **Hash.** `compiledHash` over the canonical output.

Determinism rules:
- **D1.** No clock, randomness, environment or network inside the compiler. Ids come from the tree (COMPONENT_SCHEMA §1), and repeater `_id`s from `content.items[n].id`.
- **D2.** Same input gives byte-identical output (test EN-1). The site package is ordered by `wb_pages.id`.
- **D3.** Serialisation order:
  - Element keys: `id, elType, isInner` (containers only), `widgetType` (widgets only), `settings, elements`. Widgets carry no `isInner`.
  - All object keys inside `settings` are sorted by code unit. This puts `__globals__` first.
- **D4.** Value shapes:
  - DIMENSIONS and GAPS sides are decimal strings without trailing zeros (`"24"`, `"1.5"`).
  - SLIDER `size` is a JSON number, `sizes: []`.
  - Colours are upper-case `#RRGGBB` or `#RRGGBBAA`.
  - `isLinked` is `true` only when all sides are equal.
- **D5.** Elementor re-encodes on save (EF2), so stored bytes never equal `compiledHash` input. Drift detection uses the bridge's **read-back** hash (BRIDGE_API §6.4), never `compiledHash`.
- **D6.** The compiler never calls AI. AI only proposes patches to the tree (COMPONENT_SCHEMA §7).

### 2. Page meta, post fields and CSS regeneration

What the bridge writes per page, through `Document::save` and WP post APIs (BRIDGE_API §7):

| Target | Value | Mechanism | Evidence |
|---|---|---|---|
| `post_title` | `settings.title` | `wp_update_post` / `wp_insert_post` | WP core, not verified |
| `post_name` | `settings.slug` | same | not verified |
| `post_status` | `publish` (final), `draft` (preview mode never touches the live site; see BRIDGE_API §4) | same | not verified |
| `post_type` | `page` | same | – |
| `_wp_page_template` | `elementor_header_footer` / `elementor_canvas`. Pages created by the product use `elementor_canvas`: page creation and the generator both set it, so the whole page comes from MarsOS | page setting `template` in `Document::save` settings | verified in source at `E:core/settings/page/manager.php:156` |
| `_elementor_edit_mode` | `builder` | `$document->set_is_built_with_elementor(true)` | verified in source at `E:core/base/document.php:954` |
| `_elementor_template_type` | `wp-page` | set by the document type on creation | not verified (PoC-1 reads it back) |
| `_elementor_version` | the running Elementor version | `save_version` inside save | verified in source at `E:core/base/document.php:812-908` |
| `_elementor_data` | `elementorData` | `Document::save(['elements'=>…])` | verified in source at `document.php:1380-1420` |
| `_elementor_page_settings` | `{"hide_title":"yes"}` plus optional background | `Document::save(['settings'=>…])`; **replaces** | verified in source at `page/manager.php:204-213` |
| `_marsos_page_id` | `wb_pages.id` | `update_post_meta` | – (ours) |
| `_marsos_pushed_sha256` | read-back hash | `update_post_meta` after verify | – (ours) |
| Yoast | `_yoast_wpseo_title`, `_yoast_wpseo_metadesc`, `_yoast_wpseo_focuskw`, `_yoast_wpseo_meta-robots-noindex`, `_yoast_wpseo_canonical`, `_yoast_wpseo_opengraph-image(-id)` | `WPSEO_Meta::set_value($key, $value, $post_id)`; key without prefix | `set_value` verified in source at `Y:inc/class-wpseo-meta.php:721`; REST meta registers only three keys for posts (research, citing `:286-312`); per-key names not verified (PoC-6) |
| Front page | `show_on_front=page`, `page_on_front=<id>` | `update_option` on the allow-list | not verified |

The bridge never takes `post_title` or `template` from the page settings sent by the app. It builds them from `postFields`, so EF5's special path is used deliberately and is never a side channel.

**CSS regeneration.** `Document::save` already deletes the post CSS (EF1). After the whole batch, the bridge:
1. calls `( new \Elementor\Core\Files\CSS\Post( $post_id ) )->update()` for each page touched and for the active kit id. `update()` is verified in source at `E:core/files/css/base.php:133`; the constructor signature is not verified.
2. after a kit change, calls `\Elementor\Plugin::$instance->files_manager->clear_cache()` (verified in source at `E:core/files/manager.php:123`). Global values change every page, including client-built ones.
3. verifies that each page's CSS meta `_elementor_css.status` is `file` or `inline`, not `empty`. The shape of this meta is not verified (PoC-1).

Page CDN or page-cache plugins are not purged. The report lists any detected cache plugin (BRIDGE_API §5 `plugins`).

### 3. Header, footer and navigation

**Decision: on Free + Hello, the header and footer are Hello's dynamic header and footer, configured only through kit keys. On Pro, they are Theme Builder templates. The editor exposes the difference.**

| Aspect | Free + Hello (MVP P1) | Pro (P2) |
|---|---|---|
| Storage | Kit settings `hello_header_*`, `hello_footer_*` (EF10) | `elementor_library` posts, `_elementor_template_type` `header` / `footer`, `_elementor_conditions` `["include/general"]` (not verified) |
| Our tree | `kind:"header"` with one `hello-header` root (COMPONENT_SCHEMA §3.20) | `kind:"header"` with container roots |
| Menu | WP menu built from `navigation.json`, assigned through `hello_header_menu` = term id → `menu-1` (EF11); footer → `menu-2` | Pro `nav-menu` widget (`menu` = menu slug; not verified) |
| Logo | `custom_logo` option (site identity tab, EF8), `hello_header_logo_type: "logo"` | image widget / Pro site-logo |
| Fidelity | Hello layouts only. No CTA button in the header, no top bar, no per-page header, and the mobile toggle is Hello's | full |
| Compile output | `KitDelta.settings.hello_*` | a second document per template plus conditions |

Hello sets the theme mods only inside its tab `on_save`. That runs only on `Kit::save` (EF11, `E:core/kits/documents/kit.php:81-108`). The bridge must therefore save the kit through `$kit->save(['settings'=>$merged])`, never through `update_post_meta`. Hello's `_wp_page_template` default and its header/footer "disable" setting (`hello_footer_disable_note`, `settings-footer.php:99`) are not used.

Navigation (`navigation.json`):
- **Structure.** `{menus:[{key:"primary", name:"MarsOS Primary", items:[{id, label, pageId?|url?, children?}]}]}`. Depth ≤ 2, ≤ 30 items per menu. Labels are `plain` text.
- **Menu creation.** The bridge creates or updates a menu identified by term meta `_marsos_menu_key`, through `wp_update_nav_menu_object` / `wp_update_nav_menu_item` (WP core, not verified).
- **Item types.** Items for our pages are `post_type` items pointing at the page id, so they survive slug changes. External items are `custom`.
- **In-page menus.** The `nav-menu` catalogue type (WP widget `wp-widget-nav_menu`, `settings.wp.nav_menu`, not verified: PoC-12) renders a WP menu inside a page, for example a footer column on Pro.

### 4. Kit keys and merge rule

**Decision: the bridge reads the active kit's current settings, applies our delta, and saves the full result through `Kit::save`. It never sends a full kit from the app.**

`KitDelta` (written to `design-system.json` → `kit` in the package):

| Key | Our value | Merge rule |
|---|---|---|
| `system_colors` | the 4 items `primary`, `secondary`, `text`, `accent` with brand values; titles kept | replace the `color` field per `_id`; never add or remove items (F5) |
| `custom_colors` | MarsOS items (ids from `sha256("marsos:color:<role>")`) | upsert by `_id`; items with other ids untouched; MarsOS items no longer in the design system are **kept** (a client page may still use them) and retitled `MarsOS · <role> (unused)` |
| `system_typography` | 4 items | replace typography fields per `_id` |
| `custom_typography` | MarsOS items (`sha256("marsos:type:<role>")`) | upsert by `_id`, same rule as colours |
| `container_width` | design system content width (SLIDER px), default 1200 | overwrite |
| `space_between_widgets` | design system default gap (GAPS) | overwrite |
| `body_background_background` / `body_background_color` | `classic` + background token value | overwrite (key names not verified: PoC-2) |
| `default_generic_fonts` | `"Sans-serif"` | overwrite (key not verified) |
| `page_title_selector` | `h1.entry-title` (unchanged) | untouched |
| `viewport_*`, `active_breakpoints` | **never written** | untouched |
| `site_name`, `site_description`, `site_logo`, `site_favicon` | from `site-settings.json` | overwrite; take effect only when the kit is `publish` (EF8). The kit is always published (not verified) |
| `hello_header_*`, `hello_footer_*` | from the `hello-header` / `hello-footer` components | overwrite only the keys we model |
| everything else (button, form, image defaults, custom CSS, lightbox) | – | untouched |

Merge procedure in the bridge (BRIDGE_API §6.3, step "kit"):

```php
$kit      = \Elementor\Plugin::$instance->kits_manager->get_active_kit();      // EF7
$current  = $kit->get_settings();      // full stored array; exact getter for raw (non-default-filled) data not verified -> PoC-2
$merged   = marsos_kit_merge( $current, $delta );   // rules above; pure PHP, tested
$kit->save( [ 'settings' => $merged ] );            // runs tab before_save / on_save -> Hello menus, viewport_md/lg
```

Whether `get_settings()` returns defaults filled in (which would then be saved as explicit values) is not verified. The recommended decision is to read the raw meta `_elementor_page_settings` of the kit post as `$current` and save through `Kit::save`. This is to be confirmed by the proof of concept: PoC-2 compares `_elementor_page_settings` before and after a no-op merge, and expects them identical apart from `viewport_md`/`viewport_lg`.

### 5. Decompile (Elementor → tree)

Used when:
- adopting an existing Elementor page
- detecting client edits (E-4)
- reading a page after the client edited it, before a re-push

Input: `GET /import/{job}` export or `/status?include=pages` (BRIDGE_API §3), which returns raw `_elementor_data` and page settings.

Algorithm:
1. Parse the JSON. For each element, look up `(elType, widgetType)` in the reverse catalogue.
2. If found **and** every settings key is in that type's allow-list (or is an Elementor-added key from the ignore-list below), map each key back to our field.
   - `__globals__` values `globals/colors?id=X` become token refs when `X` is a MarsOS or system id. Otherwise they become a literal resolved from the kit.
   - Responsive suffixes become `responsive.<device>`.
3. Otherwise emit an **opaque** node (COMPONENT_SCHEMA §3.21) holding the raw element. Children of an opaque container are decompiled recursively when the container is a plain `container` with unknown keys only in `settings`. This lets a client-styled section keep editable children.
4. Ids: keep the Elementor `id` when it matches `/^[0-9a-f]{7}$/` and is unique in the project. Otherwise assign a new id and record `{oldId → newId}`. The bridge rewrites ids only on the next push.
5. Ignore-list (keys Elementor may add on save that carry no design meaning): `_title` (Navigator label), `__globals__` entries with empty value, `editor_mode`. This list is not verified and grows from PoC-10 observations.
6. Text is sanitised by the app (COMPONENT_SCHEMA §5). Markup outside the allow-list raises W-051, and the field becomes opaque content instead of being stripped. Decompile must not lose client data.

The decompiler never runs on push. Push is tree → compile → apply, with no read-modify of client data except the kit merge.

### 6. Draft renderer CSS contract

The React draft renderer (`src/components/website-builder/…`) is a **non-authoritative** preview. Its contract:
- **Input.** Only the resolved IR from compile step 2. It never reads the tree directly.
- **DOM classes.** It emits Elementor-like DOM classes so that the same CSS rules apply:
  - `e-con`, `e-flex`, `e-parent`/`e-child`, `e-con-boxed` / `e-con-full`, `e-con-inner`
  - `elementor-widget-<type>`
  - `elementor-hidden-<device>`
- **CSS variables.** It sets the same CSS variables Elementor's container uses:
  - `--width`, `--min-height`, `--flex-direction`, `--flex-wrap`, `--justify-content`, `--align-items`, `--gap`
  - `--padding-top/right/bottom/left`, `--content-width`, `--container-max-width`
  - Elementor's global variables are `--e-global-color-<id>` and `--e-global-typography-<id>-font-family/-font-size/-font-weight/-line-height`. The preview renderer does not set these; it writes the design-system colours and typography as its own custom properties on `.wb-doc` (see section 6a).

  The container variables are verified in source at `E:assets/css/frontend.css:1430-1458,1511,1657-1661`, and the Elementor global variable names at `global-colors.php:66`, `global-typography.php:74-114`.
- **Base stylesheet.** It ships a hand-written stylesheet reproducing these rules (the current renderer is described in section 6a):
  - Container defaults: `--width:100%`, `flex-shrink:1`, boxed content width `min(100%, var(--container-max-width))`, padding fallback 10px and gap fallback 20px. The fallbacks are never hit, because the compiler always sets padding and gap.
  - Mobile rule `≤767px`: `--width:100%` and `--flex-wrap: var(--flex-wrap-mobile)`.
  - Tablet rule `≤1024px`.
- **Breakpoints.** It uses media queries at `max-width:1024px` and `max-width:767px`, matching COMPONENT_SCHEMA §2. The editor's device toggle renders at 1440, 768 and 390 px wide (`DEVICE_WIDTH` in `editor-types.ts`).
- **Widget internals.** These are written in our own wording, not copied: icon-box layout, button padding, accordion markup. Elementor's own widget CSS is not bundled. It is GPL, and bundling would tie us to one version. Section 6a lists which widget rules are mirrored and how closely they were measured.
- **Fonts** load from Google Fonts with the same families.
- **Measurement.** Fidelity is measured, not assumed. Visual QA (`scripts/wb-visual-qa.mjs`) screenshots the preview and the WordPress page at 1440 / 768 / 390 and reports the pixel difference per shot. A draft that differs never blocks a push. Only the preview WP is approved by the user. The measurements made so far (local Playground only) are in section 6a and CHECKLIST.md.

### 6a. Preview renderer fidelity

The preview renderer (`render/document.ts`, `render/page.ts`) mirrors Elementor's own box model: the same markup structure, the same custom-property-driven container rules and the same selector specificity. It is still not authoritative (section 6). What follows describes how it is built. The measured result is in CHECKLIST.md under "Preview renderer fidelity (2026-11-29)".

**Markup**
- The wrapper is `<div data-elementor-type="wp-page" data-elementor-id="0" class="elementor wb-doc">`.
- Every node is an `.elementor-element` with `data-wb-id` and `data-wb-type`. WordPress uses `data-id` for the same 7-hex id.
- Containers carry `e-con e-flex e-con-boxed|e-con-full e-parent|e-child`. A boxed container has an inner `<div class="e-con-inner">`.
- Widgets carry `elementor-widget elementor-widget-<type>`. There is no inner `.elementor-widget-container` and no `.elementor-button-wrapper`.

**CSS**
- Containers are driven by custom properties: `--display`, `--flex-direction`, `--gap`, `--padding-*`, `--margin-*`, `--min-height`, `--width`, `--content-width`, `--border-radius`, `--overflow`, `--z-index`.
- Per-node rules use the selector `.wb-doc .elementor-element[data-wb-id="<id>"]`. It has the same specificity as Elementor's `.elementor-<post> .elementor-element.elementor-element-<id>`.
- Block order in the sheet: desktop, `@media (max-width:1024px)`, `@media (max-width:767px)`, `@media (min-width:768px)`, `@media (max-width:1024px) and (min-width:768px)`.
- Container `width` and `boxedWidth` are written per device range: the desktop value under `min-width:768px`, the tablet value under `768–1024`, the mobile value under `max-width:767px`.
- The base sheet is written in our own wording with Elementor-equal selectors and specificity. Elementor's CSS files are not bundled or copied.

**Kit**
- Design-system colours and typography become custom properties on `.wb-doc`: `--wb-c-<slot>` and `--wb-t-<slug>-<prop>`.
- The kit default widget rules are always emitted: heading uses the primary typography and primary colour, text editor uses the text typography and text colour, button uses the accent typography and accent background.
- `.e-con{--container-max-width}` is `contentWidth` (default 1200px), 1024px on tablet and 767px on mobile. Widget spacing comes from `defaultGap`.
- Typography linked to a token with no device override is written as `var()` references, one per field the token defines, plus always `letter-spacing` and `word-spacing`. With a device override, the literal values are written.

**Widget rules mirrored**
- A custom widget width adds the class `elementor-widget__width-initial`.
- The widget bottom margin is `calc(var(--kit-widget-spacing, 0px) + B)`.
- Icon-box view and position classes, the wrapper gap and the icon rules exist only when an icon is set. Icon-box position on mobile defaults to `block-start`.
- Image `object-fit` applies at a device only when a height exists at that device or on desktop.
- A button without a link is `<a class="elementor-button elementor-size-<s>" role="button">` with no `href`.
- The spacer default is 20px, the same value the compiler writes (section 1, step 4).

**Preview page**
- The page has three style elements. `<style id="wb-reset">` is our own-wording equivalent of the Hello Elementor reset. `<style id="wb-css">` holds the document sheet only (base sheet plus per-node rules); the editor canvas replaces this one on every edit. `<style id="wb-edit">` exists in edit mode only.
- The body background comes from the document sheet (`body{background-color}`). `<body>` is a plain tag.

**Known, explained difference.** Icons are a Font Awesome glyph (`<i>`) in MarsOS and an inline SVG on WordPress. The icon box is the same size on both sides.

**Measured against.** Elementor 4.4.2 and Hello Elementor 3.5.2 on a local WordPress Playground, on 2026-11-29. No other Elementor version, theme or hosted WordPress was measured.

### 7. Capability matrix

`/capabilities` (BRIDGE_API §5) is read before every compile. Rows decide what compiles:

| Feature | Requires | If missing |
|---|---|---|
| Any page | Elementor active, version ≥ 3.25 (not verified as a floor; tested 4.4.2), `container` active | push refused `E_CAP_CONTAINER` |
| `accordion` (nested) | `nested-elements` active | node fails V-081; author must remove it |
| Header/footer Free | theme `hello-elementor` active | header/footer documents skipped with warning `W_CAP_HELLO`; WP theme's own header remains |
| Header/footer Pro | `elementor-pro` active and licence state reported by Pro as active (we only read; never bypass) | fall back to Hello if present, else skip |
| SEO meta | `wordpress-seo` active | `seo.json` skipped, warning `W_CAP_YOAST` |
| `form-embed` | the named form plugin active | node fails V-081 |
| `nav-menu` | always (WP core widget) | – |
| Thai fonts | none (Google fonts via Elementor; F14) | – |
| Hosted video / large images | `upload_max_filesize` ≥ asset size, `max_execution_time` | asset rejected before upload |
| Plugin `unfiltered_html` | **not required**; the bridge sanitises itself | – |

### 8. Proof-of-concept plan

The PoC runs against the two local Playground sites from the research: **9400** as source/preview and **9401** as destination. Both run WP with Elementor 4.4.2, Hello 3.5.2 and Yoast 28.9. Credentials stay in the local environment and are never written in docs or logs.
- The PoC is run by the implementing developer, with the owner's go-ahead.
- It does not start, reset or reconfigure those sites as part of this document.
- None of it has run yet.

| PoC | Experiment | Pass condition | Decides |
|---|---|---|---|
| PoC-1 | Push COMPONENT_SCHEMA §8 to 9401 via a bridge prototype `Document::save`; screenshot at 1440/1024/375 (the widths of this early prototype step; Visual QA uses 1440/768/390) | heading `#1B2B3A`, three equal cards on desktop, stacked on mobile; `_elementor_template_type=wp-page`; CSS file present | compile output shape, card widths, icon names |
| PoC-2 | Kit merge-save: no-op merge, then a colour change, then `hello_header_menu` | no-op leaves kit meta unchanged except `viewport_md/lg`; CSS var changes; `nav_menu_locations['menu-1']` set | §4 getter choice, Hello on_save |
| PoC-3 | Delete custom colour `7dd9cf2` from the kit by hand | card background is transparent (F2); bridge verify reports `E_GLOBAL_MISSING` | V-043 necessity |
| PoC-4 | (a) Heading with `__globals__.typography_typography` + literal `typography_font_size_mobile`. (b) Kit typography item with `_mobile` sizes | record which CSS is emitted | T4 (unlinked override) and responsive kit typography |
| PoC-5 | Save a document containing `widgetType:"marsos-fake"` | element missing from stored meta; bridge id comparison fails with `E_ELEMENT_DROPPED` | verify step |
| PoC-6 | `WPSEO_Meta::set_value('title', …)`, `metadesc`, `meta-robots-noindex` on a page, then `GET /wp-json/yoast/v1/get_head?url=` | head contains title, description, robots | Yoast write path |
| PoC-7 | Upload a 3000 px JPEG through `/wp/v2/media`; compute sha256 of `wp_get_original_image_path()` | equals app-side sha256 of the uploaded bytes | asset dedupe |
| PoC-8 | Call the bridge with app password A (pinned), then B, then with a cookie + nonce | A accepted; B and cookie rejected; `rest_get_authenticated_app_password()` returns A's UUID; `DELETE /wp/v2/users/me/application-passwords/<uuid>` then 401 | auth pin + revoke |
| PoC-9 | Deactivate + delete the bridge, revoke the password | pages, kit, menus, Yoast unchanged; front-end screenshot identical; no `_marsos_*` meta or options left | hand-over |
| PoC-10 | Open a pushed page in the editor (E-1), change heading text, Update (E-2) | no "widget not found"; diff of `_elementor_data` only on `title` plus recorded Elementor-added keys; record linked-global storage and `is_external` value | decompile ignore-list, T2 |
| PoC-11 | Accordion with `faq_schema:"yes"` | `FAQPage` JSON-LD in the page | accordion FAQ |
| PoC-12 | Place a WP "Navigation Menu" widget in the editor, read its stored settings; also an icon-list and a counter with custom typography | record exact `wp` key and group prefixes | nav-menu, icon-list, counter keys |
| PoC-13 | Push 30 pages + kit + menus + 40 images | each `step` < 20 s; whole push < 700 s (one Vercel invocation) | step budget |
| PoC-14 | `DELETE /wp/v2/plugins/marsos-website-bridge/marsos-website-bridge` after deactivate (`PUT status=inactive`) | plugin files gone, `uninstall.php` ran | hand-over automation |

**Ten likely failure points and how each is detected:**

| # | Failure | Detection |
|---|---|---|
| 1 | Kit default colours leak (#6EC1E4 headings) | V-041 at compile; QA computed-style check CS-13 |
| 2 | Dangling global id after a client deletes a kit item | bridge verify: every global id in pushed pages exists in kit (`E_GLOBAL_MISSING`); `/status` drift |
| 3 | Unknown or unavailable widget silently dropped on save | bridge verify compares element-id set before/after save (`E_ELEMENT_DROPPED`) |
| 4 | Stale CSS after save (cache plugin, CDN) | bridge verify reads `_elementor_css`; app fetches the page and checks a sentinel CSS var value in `post-<id>.css`; cache plugins reported |
| 5 | Kit save wipes unknown kit settings | merge is read-raw → merge → save; PoC-2 no-op test; snapshot allows rollback |
| 6 | Row containers collapse into wrapped rows on mobile | V-032; QA screenshot at 390 |
| 7 | Alt text missing because Elementor reads attachment alt | bridge sets `_wp_attachment_image_alt`; verify reads it back; QA checks `img[alt]` |
| 8 | Yoast meta not shown (wrong key, page vs post) | verify calls `WPSEO_Meta::get_value` (`Y:inc/class-wpseo-meta.php:655`); app checks `get_head` |
| 9 | Step exceeds PHP `max_execution_time` or Vercel 800 s | step budget from `/capabilities.limits`; job state persisted after every unit; app resumes |
| 10 | Client edited the page since last push and we overwrite | `/status` drift (`_marsos_pushed_sha256` ≠ current hash); app asks before push; `force` required |

## Assumptions

- Target sites run Elementor ≥ 3.25 with Container active. A legacy section/column site is out of scope; it would be adopted through decompile as opaque nodes.
- The client keeps Hello Elementor active. If the theme changes, Hello kit keys become inert, but nothing breaks.
- One Elementor kit per site (the active kit).
- PHP `max_execution_time` is ≥ 30 s on hosting. Lower values are reported and shrink the step budget.

## Known limitations

- Free header/footer fidelity is limited to Hello's options (§3).
- Draft renderer fidelity was measured only against Elementor 4.4.2 with Hello Elementor 3.5.2 on a local Playground (§6a). Other Elementor versions, other themes and a real hosted WordPress were not measured. Only the preview WP is authoritative.
- Spacing tokens become literals, so a client cannot re-theme spacing from the kit.
- Stored `_elementor_data` bytes differ from compiled bytes (D5). Equality checks are semantic (decoded and canonicalised) or read-back based.
- Page caches and CDNs outside WordPress are not purged.
- Pro Theme Builder conditions and the Pro `nav-menu` are not verified (no Pro source in the scratchpad).

## MVP priority

| Priority | Scope |
|---|---|
| P0 | compileDocument + compileKit (colours, typography, layout keys); §2 page writes and CSS regeneration; capability gate for container; PoC-1, 2, 3, 5, 10 |
| P1 | Hello header/footer + navigation; Yoast; decompile with opaque nodes; draft-vs-preview screenshot QA; PoC-4, 6, 7, 8, 9, 11, 12, 13, 14 |
| P2 | Pro header/footer templates; adopting existing sites |

## Functional acceptance tests

| ID | Test | Expect |
|---|---|---|
| EN-1 | Compile the same site twice | identical bytes and `compiledHash` |
| EN-2 | Compile COMPONENT_SCHEMA §8 | equals the golden JSON (CS-1) |
| EN-3 | Every emitted key | in the allow-list (U-11) |
| EN-4 | Container with no designed padding | emits `padding` all `"0"` and `flex_gap` |
| EN-5 | `compileKit` with a client custom colour present | output delta does not mention it; merge keeps it (PHP unit test) |
| EN-6 | Kit merge with a removed MarsOS colour | item kept and retitled `(unused)` |
| EN-7 | Caps without `nested-elements` | accordion node fails V-081 |
| EN-8 | Decompile EN-2 output | equals the original tree (round trip) |
| EN-9 | Decompile a page with a Pro widget | opaque node; recompile re-emits it byte-equal in settings |
| EN-10 [WP] | PoC-1 | passes on 9401 |
| EN-11 [WP] | Client edits text in editor, then decompile | only that node's `h` changes |
| EN-12 [WP] | Header from `hello-header` with a 5-item menu | Hello header shows logo + 5 links; mobile toggle at ≤767 |
| EN-13 [WP] | Change design-system primary, re-push kit only | every pushed heading changes colour; client-built heading using `primary` changes too |
