# Elementor Component Spec: document JSON, Container, Globals, Saving

Scope: questions A (document JSON and post meta), B (Flexbox Container), E (Kit and globals), F (saving and CSS).

**Versions studied** (downloaded from wordpress.org on 2026-11-29 and read as source only, never executed):

| Package | Version | Evidence |
|---|---|---|
| Elementor (Free) | **4.4.2** | `elementor/elementor.php:6` (`Version: 4.4.2`), `:31` (`ELEMENTOR_VERSION`) |
| Hello Elementor theme | 3.5.2 | `hello-elementor/style.css:7` |
| Yoast SEO | 28.9 | `wordpress-seo/wp-seo-main.php:18` (`WPSEO_VERSION`) |

**Citation convention:** `elementor/...` means the root of the Elementor plugin zip. Line numbers refer to 4.4.2 and will drift in other versions. Docs URLs are cited where the docs add something.

---

## Observed behavior

- An Elementor page is an ordinary WordPress post, usually a `page`. Its layout lives in the post meta `_elementor_data` as a JSON string holding an array of elements. Each element nests its children in `elements`.
- The editor only opens a post in builder mode when `_elementor_edit_mode` is `builder`.
- The frontend renders from `_elementor_data`, not from `post_content`. Elementor writes a plain-text copy into `post_content` for search and for fallback when Elementor is deactivated.
- Element CSS is generated from `settings` into `uploads/elementor/css/post-<id>.css`, or printed inline, and its status is cached in `_elementor_css`. That cache is not regenerated automatically after a raw meta write.
- **Flexbox Container is on by default for new installs of 4.4.2.** Legacy Section/Column still exist and are used only when the Container experiment is inactive.
- **Atomic (V4) elements are also on by default for new installs** (`e_atomic_elements`). They use a different element model with `$$type` props. Classic widgets (`widgetType: heading` and so on) still work side by side. This spec targets **classic widgets inside classic `container` elements only**.

## Verified technical facts (with citations)

### A. Document JSON (`_elementor_data`)

**Element shape**

An element is produced by `get_raw_data()` with these keys:
- `id`
- `elType`
- `settings`
- `elements`
- `isInner`
- `isLocked`, only when set

Source: `elementor/includes/base/element-base.php:651-673`.

**Widgets** add `widgetType` and drop `isInner` (`elementor/includes/base/widget-base.php:783-788`).

**Defaults when keys are missing:** `elements: []` and `isInner: false` (`element-base.php:1516-1522`).

**`settings` value:** an empty array `[]` when no settings are defined, otherwise an object (https://developers.elementor.com/docs/data-structure/general-elements).

**`isInner` matters for containers.** A container with `isInner: true` gets the class `e-child`; otherwise it gets `e-parent` (`elementor/includes/elements/container.php:121`). Nested-container CSS depends on that class.

**Unknown names are dropped silently.** An unknown `elType` or `widgetType` is skipped without any error (`elementor/includes/managers/elements.php:79-111`, `elementor/core/base/document.php:1111-1115`).

**ID generation**

- The editor uses `Math.random().toString(16).substr(2, 7)`, giving at most 7 lowercase hex characters (`elementor/assets/js/common.js:215-217`).
- PHP `Utils::generate_random_string()` returns `dechex( rand() )` (`elementor/includes/utils.php:406-407`).
- The template import/export utility uses 7 hex characters by default (`elementor/core/utils/template-library-import-export-utils.php:12,121-127`).
- Template import regenerates every element ID (`elementor/includes/template-library/sources/base.php:276-282`, `replace_elements_ids`).

**Repeater items** (accordion tabs, icon-list items, global colors) carry an `_id`. Per-item CSS selectors are built as `.elementor-repeater-item-<_id>` (`elementor/core/files/css/base.php:896`). For global colors, `_id` becomes the global ID (`elementor/core/editor/data/globals/endpoints/colors.php:33`).

**Related post meta** (constants in `elementor/core/base/document.php`)

| Meta key | Content | Writer / citation |
|---|---|---|
| `_elementor_data` | JSON string of the elements array | `TYPE_META_KEY` neighbours `:44`; `save_elements()` `:1380-1420` writes `wp_slash( wp_json_encode( $data ) )` via `update_metadata` (`:1383-1387`) |
| `_elementor_edit_mode` | `'builder'` or empty | constant `:46`; `set_is_built_with_elementor()` `:954-962`. **Not set by `save()`** |
| `_elementor_template_type` | document type, e.g. `wp-page`, `wp-post`, `page`, `section`, `kit` | constant `:42`; `save_template_type()` |
| `_elementor_version` | `ELEMENTOR_VERSION` at save | `save_version()` `:1443-1446` |
| `_elementor_page_settings` | **serialized PHP array** (not JSON) of page settings | `elementor/core/settings/page/manager.php:31,204-211` |
| `_elementor_css` | CSS file status cache (`status`, `time`, ...) | `elementor/core/files/css/post.php:28-30,58`; `core/files/css/base.php:138` |
| `_elementor_element_cache` | Rendered-element cache | `document.php:48`; deleted on save (`:2000-2001`) |
| `_wp_page_template` | WP page template; Elementor values `elementor_canvas`, `elementor_header_footer`, `elementor_theme` | written from page setting `template` (`core/settings/page/manager.php:154-165`); values `elementor/modules/page-templates/module.php:30-40,155-157` |

**Page settings are partly special.** These keys are not stored in `_elementor_page_settings`; they map to post fields instead (`core/settings/page/manager.php:316-326`):
- `id`
- `post_title`
- `post_status`
- `template`
- `post_excerpt`
- `post_featured_image`
- `menu_order`
- `comment_status`

`hide_title` is a page-settings control, `'yes'` or empty (`elementor/core/document-types/page-base.php:85-94`).

**Supported post types:** the option `elementor_cpt_support`, default `['page','post']` (`elementor/includes/plugin.php:44,763`).

**Slashing.** `update_metadata()` unslashes its input, so Elementor itself passes `wp_slash( wp_json_encode(...) )` (`document.php:1383-1387`; `update_json_meta()` `:1055-1060` does the same). Code that writes raw meta must do the same, or every backslash in the JSON (`\"`, `\/`, `ก` for Thai) gets stripped and the JSON breaks.

### B. Flexbox Container (`elType: "container"`)

**Experiment flag**

- Experiment name `container`. Option key `elementor_experiment-container`, using the prefix `elementor_experiment-` (`elementor/core/experiments/manager.php:36,336`).
- `release_status` is stable and the global default is inactive. `new_site` has `default_active` true for installs ≥ 3.16.0 (`manager.php:408-426`).
- The install-version check is at `:123-135`; a fresh install compares against the current version, so the experiment is **active**.
- Dependent experiment: `nested-elements` is default active and depends on `container` (`elementor/modules/nested-elements/module.php:12-26`).

**Container settings** (`elementor/includes/elements/container.php`)

| Purpose | Key | Type / value shape | Default | Line |
|---|---|---|---|---|
| Layout type | `container_type` | `"flex"` \| `"grid"` (prefix class `e-`) | `flex` | 372-389 |
| Content width | `content_width` | `"boxed"` \| `"full"` (prefix class `e-con-`) | `boxed` | 391-405 |
| Width (full only) | `width` | SLIDER `{unit,size,sizes}`, responsive, outputs `--width` | – | 429-454 |
| Boxed inner width | `boxed_width` | SLIDER, outputs `--content-width`; placeholder = Kit `container_width` | – | 456-482 |
| Min height | `min_height` | SLIDER, outputs `--min-height` | – | 484-504 |
| Flex group | prefix `flex_` | see the flex table below | – | 506-526 |
| Grid group | prefix `grid_` | see the grid table below | – | 528-537 |
| Overflow | `overflow` | `""` \| `"hidden"` \| `"auto"` | – | 556-571 |
| HTML tag | `html_tag` | `div`, `header`, `footer`, `main`, `article`, `section`, `aside`, `nav`, `a` | div | 573-596 |
| Link (when `a`) | `link` | URL object | – | 610-622 |
| Background | group `background` | `background_background`, `background_color`, `background_image`, ... | – | 664 |
| Background hover | group `background_hover` | same field names with `background_hover_` | – | 726 |
| Overlay | group `background_overlay` | same | – | 798 |
| Border | group `border` | `border_border`, `border_width`, `border_color` | – | 1012 |
| Radius | `border_radius` | DIMENSIONS, responsive | – | 1037-1041 |
| Shadow | group `box_shadow` | `box_shadow_box_shadow_type: "yes"`, `box_shadow_box_shadow` | – | 1049-1052 |
| Hover variants | `border_hover`, `border_radius_hover`, `box_shadow_hover` | groups | – | after 1052 |
| Margin | `margin` | DIMENSIONS, responsive | – | 1377-1388 |
| Padding | `padding` | DIMENSIONS, responsive | – | 1389-1400 |
| Flex-item (self) | group `_flex` | `_flex_size`, `_flex_grow`, `_flex_shrink`, `_flex_basis`, `_flex_align_self`, `_flex_order` | – | 1499-1502 |
| CSS ID | `_element_id` | text | – | 1768 |
| Hide on device | `hide_desktop`, `hide_tablet`, `hide_mobile` | `"hidden-<device>"` (see RESPONSIVE_SPEC) | – | 1906 |

**Flex group fields.** The group name is `flex`, so each key is `flex_<field>` (`elementor/includes/controls/groups/base.php:180-182`). Fields are defined in `elementor/includes/controls/groups/flex-container.php`.

| Key | Values | Line | CSS var |
|---|---|---|---|
| `flex_direction` | `row`, `column`, `row-reverse`, `column-reverse`; default `""` (renders as column) | 28-62 | `--flex-direction` |
| `flex_justify_content` | `flex-start`, `center`, `flex-end`, `space-between`, `space-around`, `space-evenly` | 90-125 | `--justify-content` |
| `flex_align_items` | `flex-start`, `center`, `flex-end`, `stretch` | 127-153 | `--align-items` |
| `flex_gap` | GAPS `{column,row,isLinked,unit}` | 155-180 | `--gap`, `--row-gap`, `--column-gap` |
| `flex_wrap` | `nowrap`, `wrap` | 182-201 | `--flex-wrap` |
| `flex_align_content` | as justify; only applies when `flex_wrap = wrap` | 203-241 | `--align-content` |

All of these fields are responsive.

There are two hidden helper fields, `_is_row` and `_is_column` (`:67-88`). The editor derives them; do not emit them.

**Row containers wrap on mobile automatically.** Choosing `row` or `row-reverse` also emits `--flex-wrap-mobile: wrap` (or `wrap-reverse`) through the `selectors_dictionary` (`flex-container.php:53-56`). This happens even when `flex_wrap` is not set.

**Grid group fields** (`elementor/includes/controls/groups/grid-container.php`, prefix `grid_`):
- `grid_columns_grid`: SLIDER, default `{unit:"fr",size:3}` (`:41`)
- `grid_rows_grid`: default `{unit:"fr",size:2}` (`:70`)
- `grid_gaps`: GAPS (`:95`)
- `grid_auto_flow`: `row` \| `column` (`:114`)
- `grid_justify_items` (`:130`), `grid_align_items` (`:158`), `grid_justify_content` (`:185`), `grid_align_content` (`:225`)
- `grid_outline`: editor only (`:30`)

**Value shapes**

| Control type | Shape | Citation |
|---|---|---|
| SLIDER | `{"unit":"px","size":"","sizes":[]}` | `elementor/includes/controls/slider.php:47-53` |
| DIMENSIONS | `{"unit":"px","top":"","right":"","bottom":"","left":"","isLinked":true}` | `includes/controls/dimensions.php:43-52`, `base-units.php:29-32` |
| GAPS | `{"column":"","row":"","isLinked":true,"unit":"px"}` | `includes/controls/gaps.php:42-48` |
| URL | `{"url":"","is_external":"","nofollow":"","custom_attributes":""}` | `includes/controls/url.php:45-51` |
| MEDIA | `{"url":"","id":"","size":""}`; `alt` is read from the instance only when `id` is empty (otherwise from `_wp_attachment_image_alt`) | `includes/controls/media.php:46-51,479-500` |
| ICONS | `{"value":"fas fa-star","library":"fa-solid"}` (SVG: `{"value":{"id":..,"url":..},"library":"svg"}`) | `includes/controls/icons.php:45-49` |
| BOX_SHADOW | `{"horizontal":0,"vertical":0,"blur":10,"spread":0,"color":"rgba(0,0,0,0.5)"}` | `includes/controls/box-shadow.php:44-51` |

**Background group** (`elementor/includes/controls/groups/background.php`). The type selector is `<name>_background`, with values `classic`, `gradient`, `video` or `slideshow` (`:153`, types listed `:54+`). Fields:
- Solid colour: `color` (`:169`)
- Gradient: `color_stop` (`:183`), `color_b` (`:200`, default `#f2295b`), `color_b_stop` (`:212`), `gradient_type` (`linear`/`radial`, `:229`), `gradient_angle` (`{unit:"deg",size:180}`, `:244`), `gradient_position` (`:264`)
- Image: `image` MEDIA (`:291`), `position` (`:312`), `attachment` (`:427`), `repeat` (`:456`), `size` (`:477`), `bg_width` (`:498`)

For a container these become `background_background`, `background_color`, `background_image`, `background_size`, and so on.

**Border group** (`groups/border.php`):
- `border` select: `""`, `none`, `solid`, `double`, `dotted`, `dashed`, `groove` (`:59`)
- `width`: DIMENSIONS (`:76`)
- `color` (`:89`)

On a container these become `border_border`, `border_width`, `border_color`.

**Popover groups need their starter key.** Group fields inside a popover only exist when the starter key is set (`groups/base.php:320-324,377-379`), and CSS is emitted only for visible controls (`core/files/css/base.php:975-996`).
- Typography: `<prefix>_typography: "custom"` (`groups/typography.php:432-444`).
- Box shadow: `<prefix>_box_shadow_type: "yes"` (`groups/box-shadow.php:96-98`).

### E. Kit and globals

**Active kit**
- Option `elementor_active_kit`, holding the kit post ID (`elementor/core/kits/manager.php:22,30-31`).
- The kit is a document of type `kit` (`core/kits/documents/kit.php:39`).
- Kit settings live in the kit post's `_elementor_page_settings` (serialized array).

**Colors** (`core/kits/documents/tabs/global-colors.php`)
- `system_colors` is a repeater of `{_id,title,color}`. Defaults: `primary` #6EC1E4, `secondary` #54595F, `text` #7A7A7A, `accent` #61CE70 (`:76-93,105`).
- `custom_colors` holds custom entries (`:127`).

**Typography** (`global-typography.php`)
- `system_typography` (`:164`) defaults: primary Roboto 600, secondary Roboto Slab 400, text Roboto 400, accent Roboto 500 (`~:128-150`).
- Items are `{_id,title,typography_typography:"custom",typography_font_family,...}`.
- `custom_typography` (`:186`); `default_generic_fonts` default `Sans-serif` (`:194`).

**Layout** (`settings-layout.php`)
- `container_width`: SLIDER, default size 1140 px (`:52`)
- `container_padding` (`:85`)
- `space_between_widgets`: GAPS `{row:20,column:20,unit:px}` (`:103`)
- `page_title_selector` (`:136`)
- `active_breakpoints` (`:17,213`); breakpoint values `viewport_<device>`

**Theme style**
- Buttons: `button_typography_*`, `button_text_color`, `button_background_*`, `button_border_*`, `button_border_radius`, `button_padding`, plus hover variants (`theme-style-buttons.php`).
- Typography: `body_color`, `body_typography_*`, `paragraph_spacing`, `link_normal_color`, `link_hover_color`, `h1_color`…`h6_color`, `h1_typography_*`…`h6_typography_*` (`theme-style-typography.php`).

**Element references to globals.** An element stores references in `settings.__globals__`, a map from control key to a global reference:
- Colors: `{"title_color":"globals/colors?id=primary"}`
- Typography: `{"typography_typography":"globals/typography?id=primary"}`

The constants are `Global_Colors::COLOR_PRIMARY` = `globals/colors?id=primary` (`global-colors.php:14-17`) and `Global_Typography::TYPOGRAPHY_PRIMARY`…`TYPOGRAPHY_ACCENT` (`global-typography.php:15-21`).

At CSS time these resolve to CSS variables (`elementor/core/files/css/base.php:834-836,925-966,1040-1083`):
- `var( --e-global-color-<id> )`
- `var( --e-global-typography-<id>-<property> )`

**Widgets inherit globals silently.** Many widget controls declare a global default, and that default applies whenever the local value is empty (`core/files/css/base.php:794-816`; `core/files/css/post.php:370-397`):
- heading: typography primary, `title_color` primary
- text-editor: typography text
- button: typography accent, background accent
- divider: color secondary
- accordion: title primary, active accent, content text

The options `elementor_disable_color_schemes` and `elementor_disable_typography_schemes` switch this off (`core/kits/manager.php:377-383`).

**Consequence:** a compiled heading with no colour is **not** browser-default black. It renders in the kit's primary colour (#6EC1E4 on a fresh site).

### F. Saving and CSS

**Supported PHP path**

`Plugin::$instance->documents->get( $post_id )` returns a `Document`. `$document->save( [ 'elements' => $array, 'settings' => $page_settings ] )` (`document.php:812-908`) then does the following, in order:
1. Applies the filter `elementor/document/save/data`.
2. Returns `false` if the current user cannot edit (`:838`). Edit rights come from `is_editable_by_current_user()` (`:683-690`; `includes/user.php:173-188`), which needs a logged-in user with edit capability and a supported post type.
3. Runs `kses_post_deep` over the data when the user lacks `unfiltered_html` (`:856-858`).
4. Calls `save_settings`, then `save_elements`. The latter writes `_elementor_data` and the plain-text `post_content` copy (`:1380-1420`).
5. Calls `save_template_type` and `save_version`.
6. Deletes the post CSS (`:881-884`) and the element cache (`:2000-2001`).
7. Fires `elementor/document/after_save`.

**Creating a document:** `Plugin::$instance->documents->create( $type, $post_data, $meta )` (`core/documents-manager.php:376-428`).

**`save()` does not set builder mode.** Call `$document->set_is_built_with_elementor( true )` explicitly. Elementor's own MCP "create page" ability does exactly this: `wp_insert_post`, then `documents->get`, then `set_is_built_with_elementor(true)`, then `save()` (`elementor/modules/mcp/abilities/create-page-ability.php:168-173`).

**WP REST path (Free, no companion plugin)**

Elementor registers these meta keys with `show_in_rest` (context `edit`) for every post type that supports `elementor` (`elementor/modules/wp-rest/classes/elementor-post-meta.php:17-30`, hooked on `rest_api_init` in `modules/wp-rest/module.php:26-32`):
- `_elementor_edit_mode`, enum `''|'builder'` (`:32-48`)
- `_elementor_template_type`, enum of document types (`:50-68`)
- `_elementor_data`, a string (`:70-86`)
- `_elementor_page_settings`, an object (`:168-193`)

Rules:
- Writes are authorised with `Document::is_editable_by_current_user()` (`:232-236`).
- Users without `unfiltered_html` get `_elementor_data` decoded, run through kses, and re-encoded (`:88-109`).
- `_elementor_version` and `_elementor_css` are **not** REST-registered.

**What a raw meta write (REST meta or `update_post_meta`) misses compared with `Document::save()`:**
- `_elementor_version` is not written.
- The plain-text `post_content` is not regenerated.
- The `elementor/document/after_save` hooks never run.
- **The post CSS is not invalidated.** The frontend regenerates CSS only when the `_elementor_css` status is `''` (`core/files/css/base.php:217-236`), and `is_update_required()` returns `false` (`:711-713`). An old `_elementor_css` therefore keeps serving the old stylesheet.

**Cache clearing**
- `Plugin::$instance->files_manager->clear_cache()` deletes generated CSS files plus the `_elementor_css`, `_elementor_element_cache` and assets meta site-wide (`core/files/manager.php:123-163`).
- REST `DELETE /wp-json/elementor/v1/cache` requires `manage_options` (`core/files/manager.php:397-409`).
- WP-CLI: `wp elementor flush_css` (`modules/wp-cli/command.php:42`).

**CSS output**
- Per-post file `uploads/elementor/css/post-<id>.css` (`core/files/base.php:12-14`, `core/files/css/post.php:28-30`).
- With the option `elementor_css_print_method = internal`, CSS is printed inline instead (`core/files/css/base.php:119-120`).
- Kit/global CSS is a separate kit post file (`post-<kitId>.css`).

## Proposed internal implementation

1. **Compiler output** is a pure function from `ComponentTree` to `{ elements: ElementorElement[], pageSettings: object, meta: object }`.
   - The `elements` array is exactly the `_elementor_data` payload: top-level containers with `isInner:false`, nested containers with `isInner:true`, and widgets with `widgetType` and no `isInner`.
   - Emit only keys listed in WIDGET_MAPPING.md. Treat any other key as a compiler bug.
2. **IDs.** Generate 7-character lowercase hex IDs that are unique within the document, using a deterministic seeded hash of the component path. Deterministic IDs keep diffs and re-push stable. Every repeater item also needs a 7-hex `_id`.
3. **Explicit styles.** Always emit explicit colours and typography, or explicit `__globals__` references, for text widgets. Never rely on an empty value, because empty means "inherit kit global" (see E).
4. **Typography.** Always write `<prefix>_typography: "custom"` before any `<prefix>_font_*` key. Same for box shadow: `<prefix>_box_shadow_type: "yes"`.
5. **Push transport, preferred: a small companion plugin.** It exposes a REST route that runs, in order:
   1. `wp_insert_post` or update of the target post
   2. `$doc = Plugin::$instance->documents->get( $id )`
   3. `$doc->set_is_built_with_elementor( true )`
   4. `$doc->save( [ 'elements' => ..., 'settings' => ... ] )`
   5. Set `_wp_page_template` through the page setting `template`

   This path gets version, CSS invalidation, plain text and hooks for free.
6. **Push transport, fallback: REST only, no plugin.**
   1. Send `POST /wp/v2/pages/<id>` with `meta._elementor_data` (a JSON **string**), `meta._elementor_edit_mode = "builder"`, `meta._elementor_template_type = "wp-page"`, `meta._elementor_page_settings` (object) and `template` (top-level post field).
   2. Then call `DELETE /elementor/v1/cache`, which needs an admin application password.
   3. If the account lacks `manage_options`, report "CSS stale" and do not claim success.
7. **Kit.** Never overwrite the customer's kit wholesale. To set brand colours, append entries to `custom_colors` / `custom_typography` with our own `_id` prefix. Reference them with `__globals__` only when the customer wants global editing; otherwise emit literal values.
8. **Target guard.** Refuse to compile `container` output if the site reports the Container experiment inactive, by checking the `elementor_experiment-container` option or the Elementor system info. Do not fall back silently.

## Assumptions

- Storing numeric values as strings (`"40"`) or as numbers (`40`) inside DIMENSIONS and SLIDER both render, because CSS substitution is textual. The editor itself stores DIMENSIONS sides as strings and slider `size` as a number. We will mirror the editor.
- WordPress core's REST meta handler slashes values before `update_metadata`. This is WP core behaviour and was not verified in the downloaded sources.
- A missing `_elementor_version` does not break rendering. It may trigger Elementor's DB upgrade or compat paths when the document is opened. Not verified at runtime.
- Nested containers should be emitted with `content_width: "full"`. The editor's default for a dragged-in child was not verified; explicit is safer.

## Known limitations

- No runtime WordPress install was used. Everything is read from source plus public docs. Rendering claims (colours, wrap) are code-derived, not screenshot-verified.
- Atomic/V4 elements (`e_atomic_elements`, `elementor/modules/atomic-widgets/module.php:184,248-260`, default active for new sites ≥ 4.0.0) are out of scope. If a customer converts a classic widget to atomic, our re-push would overwrite it.
- The REST fallback cannot invalidate a single post's CSS. `DELETE /elementor/v1/cache` clears the whole site's generated CSS, which is cheap but global.
- `kses_post_deep` strips `<script>` and some attributes from HTML widgets when the pushing user lacks `unfiltered_html`. Multisite non-super-admins never have it.

## MVP priority

1. **P0:**
   - The element skeleton (`id`/`elType`/`widgetType`/`settings`/`elements`/`isInner`).
   - Container keys: `content_width`, `boxed_width`, `width`, `flex_direction`, `flex_justify_content`, `flex_align_items`, `flex_gap`, `flex_wrap`, `padding`, `margin`, `min_height`, `background_background`+`background_color`/`background_image`, `border_*`, `border_radius`.
   - The companion-plugin save path, and `_wp_page_template = elementor_header_footer`.
2. **P1:** gradient backgrounds, box shadow, the grid container, the REST-only fallback with cache clear, `__globals__` references.
3. **P2:** kit writes (custom colours/typography), background overlay and hover variants, shape dividers.

## Functional acceptance tests

| # | Given | Compiled output must contain | In real Elementor 4.4.2 |
|---|---|---|---|
| C-1 | Any page | Every element has a 7-hex `id`, unique in the doc; widgets have `widgetType` and no `isInner` | Opens in the editor with no "unknown element" placeholders |
| C-2 | Push via companion plugin | Meta `_elementor_edit_mode=builder`, `_elementor_template_type=wp-page`, `_elementor_version=4.4.2` exist after push | "Edit with Elementor" opens the builder, not the classic editor |
| C-3 | Raw JSON containing Thai text and `"` | Stored meta round-trips through `json_decode` with no lost backslashes | Thai text renders correctly |
| C-4 | Row layout | `flex_direction:"row"` on the parent | Children sit side by side on desktop and wrap on mobile |
| C-5 | Nested container | Child has `isInner:true` | Frontend markup has class `e-child` |
| C-6 | Heading with colour token | `title_color` literal **or** `__globals__.title_color` | Colour equals the token, not #6EC1E4 |
| C-7 | Re-push after edit (REST fallback) | Cache-clear call issued | Frontend CSS reflects the new values (check `post-<id>.css` timestamp) |

---

## Example 1: one container with heading, text-editor and button

Store the value as the JSON string of this array in `_elementor_data`:

```json
[
  {
    "id": "3f2a9c1",
    "elType": "container",
    "isInner": false,
    "settings": {
      "content_width": "boxed",
      "flex_direction": "column",
      "flex_align_items": "center",
      "flex_gap": { "column": "20", "row": "20", "isLinked": true, "unit": "px" },
      "padding": { "unit": "px", "top": "60", "right": "20", "bottom": "60", "left": "20", "isLinked": false },
      "background_background": "classic",
      "background_color": "#F5F7FA"
    },
    "elements": [
      {
        "id": "8b41d07",
        "elType": "widget",
        "widgetType": "heading",
        "settings": {
          "title": "Welcome to Mars",
          "header_size": "h1",
          "align": "center",
          "title_color": "#111827",
          "typography_typography": "custom",
          "typography_font_size": { "unit": "px", "size": 48, "sizes": [] },
          "typography_font_size_mobile": { "unit": "px", "size": 32, "sizes": [] },
          "typography_font_weight": "700"
        },
        "elements": []
      },
      {
        "id": "c09e5a2",
        "elType": "widget",
        "widgetType": "text-editor",
        "settings": {
          "editor": "<p>We build fast websites you can edit yourself.</p>",
          "align": "center",
          "text_color": "#374151",
          "typography_typography": "custom",
          "typography_font_size": { "unit": "px", "size": 18, "sizes": [] }
        },
        "elements": []
      },
      {
        "id": "5d7f310",
        "elType": "widget",
        "widgetType": "button",
        "settings": {
          "text": "Contact us",
          "link": { "url": "https://example.com/contact", "is_external": "", "nofollow": "", "custom_attributes": "" },
          "align": "center",
          "button_text_color": "#FFFFFF",
          "background_background": "classic",
          "background_color": "#2563EB",
          "border_radius": { "unit": "px", "top": "8", "right": "8", "bottom": "8", "left": "8", "isLinked": true },
          "typography_typography": "custom",
          "typography_font_weight": "600"
        },
        "elements": []
      }
    ]
  }
]
```

## Example 2: nested two-column hero with an image

```json
[
  {
    "id": "a10b2c3",
    "elType": "container",
    "isInner": false,
    "settings": {
      "content_width": "boxed",
      "html_tag": "section",
      "flex_direction": "row",
      "flex_direction_mobile": "column",
      "flex_align_items": "center",
      "flex_gap": { "column": "40", "row": "24", "isLinked": false, "unit": "px" },
      "min_height": { "unit": "vh", "size": 70, "sizes": [] },
      "padding": { "unit": "px", "top": "80", "right": "20", "bottom": "80", "left": "20", "isLinked": false }
    },
    "elements": [
      {
        "id": "a10b2c4",
        "elType": "container",
        "isInner": true,
        "settings": {
          "content_width": "full",
          "width": { "unit": "%", "size": 50, "sizes": [] },
          "width_mobile": { "unit": "%", "size": 100, "sizes": [] },
          "flex_direction": "column",
          "flex_align_items": "flex-start",
          "flex_gap": { "column": "16", "row": "16", "isLinked": true, "unit": "px" }
        },
        "elements": [
          { "id": "a10b2c5", "elType": "widget", "widgetType": "heading",
            "settings": { "title": "Grow with SEO", "header_size": "h1", "title_color": "#0F172A",
              "typography_typography": "custom", "typography_font_size": { "unit": "px", "size": 52, "sizes": [] } },
            "elements": [] },
          { "id": "a10b2c6", "elType": "widget", "widgetType": "text-editor",
            "settings": { "editor": "<p>Content that ranks and converts.</p>", "text_color": "#334155" },
            "elements": [] },
          { "id": "a10b2c7", "elType": "widget", "widgetType": "button",
            "settings": { "text": "Get started",
              "link": { "url": "/contact/", "is_external": "", "nofollow": "", "custom_attributes": "" },
              "button_text_color": "#FFFFFF", "background_background": "classic", "background_color": "#16A34A" },
            "elements": [] }
        ]
      },
      {
        "id": "a10b2c8",
        "elType": "container",
        "isInner": true,
        "settings": {
          "content_width": "full",
          "width": { "unit": "%", "size": 50, "sizes": [] },
          "width_mobile": { "unit": "%", "size": 100, "sizes": [] }
        },
        "elements": [
          { "id": "a10b2c9", "elType": "widget", "widgetType": "image",
            "settings": {
              "image": { "url": "https://example.com/wp-content/uploads/2026/11/hero.jpg", "id": 123, "size": "", "alt": "Team at work", "source": "library" },
              "image_size": "large",
              "width": { "unit": "%", "size": 100, "sizes": [] },
              "image_border_radius": { "unit": "px", "top": "16", "right": "16", "bottom": "16", "left": "16", "isLinked": true }
            },
            "elements": [] }
        ]
      }
    ]
  }
]
```

Page settings to save with it: `{ "hide_title": "yes", "template": "elementor_header_footer" }`. The `template` value goes to `_wp_page_template`, not into `_elementor_page_settings`.
