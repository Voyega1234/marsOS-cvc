# Elementor Import/Export, Push, Header/Footer and Yoast Spec (questions F, G, H, I, J)

Versions: Elementor Free **4.4.2**, Hello Elementor **3.5.2**, Yoast SEO **28.9**.

Paths are relative to each plugin or theme root (`elementor/`, `hello-elementor/`, `wordpress-seo/`). Elementor Pro source was not studied; Pro facts come from public pages only.

## Observed behavior

- There are three ways to get a page into a site:
  1. Write post meta directly, via REST or PHP.
  2. Call `Document::save()` from PHP.
  3. Import a template JSON file or a kit zip.

  Only route 2 runs Elementor's full save pipeline. Template import also goes through `save()`, but it regenerates element IDs and downloads remote images.
- A single **template export** is a JSON file. A **kit export** is a zip containing a `manifest.json`, site settings, templates and content.
- Hello Elementor renders its own header and footer from kit settings when Elementor Pro's Theme Builder is not present. That is the only built-in Free route to an editable header/footer.
- Yoast stores SEO fields as `_yoast_wpseo_*` post meta. Only three of them are writable over the core REST API, and only on `post`, not `page`.

## Verified technical facts (with citations)

### F. Saving and CSS (push-relevant summary; full detail in COMPONENT_SPEC §F)

**`Document::save()`** (`elementor/core/base/document.php:812-908`)
- Checks edit rights (`:838`).
- Runs kses when the user lacks `unfiltered_html` (`:856-858`).
- Writes `_elementor_data` slashed (`:1383-1387`) and `_elementor_version` (`:1443-1446`).
- Deletes post CSS (`:881-884`) and the element cache (`:2000-2001`).
- Does **not** set `_elementor_edit_mode`. That needs `set_is_built_with_elementor(true)` (`:954-962`).

**REST meta registration** (`elementor/modules/wp-rest/classes/elementor-post-meta.php`)
- Keys: `_elementor_edit_mode` (`:32-48`), `_elementor_template_type` (`:50-68`), `_elementor_data` (`:70-86`), `_elementor_page_settings` (`:168-193`).
- Edit context only. Auth is `Document::is_editable_by_current_user()` (`:232-236`).
- `_elementor_data` and `_elementor_page_settings` are kses-sanitised for users without `unfiltered_html` (`:88-109`, `:195-201`).
- `_elementor_conditions` is registered only with Pro (`:26-28`).

**Stale CSS.** A meta write does not invalidate `_elementor_css`, and an existing status is not regenerated (`elementor/core/files/css/base.php:217-236,711-713`).

**Cache clear**
- `DELETE /wp-json/elementor/v1/cache`, needs `manage_options` (`elementor/core/files/manager.php:397-409`; clearing logic `:123-163`).
- CLI equivalents: `wp elementor flush_css`, `replace_urls`, `import_library` (`elementor/modules/wp-cli/command.php:42,107,165`).

**MCP abilities.** Elementor's built-in MCP abilities (create page and others) load only when an MCP adapter plugin and `wp_register_ability` exist (`elementor/modules/mcp/module.php:131-135`). The create-page ability uses the save path shown in COMPONENT_SPEC §F (`modules/mcp/abilities/create-page-ability.php:168-173`).

### G. Template import/export and kit manifest

**Single template export** (`elementor/includes/template-library/sources/local.php:1580-1607`) produces JSON with these keys:
- `content`: the elements array
- `page_settings`
- `version`: `"0.4"` (`DB::DB_VERSION`, `elementor/includes/db.php:25`)
- `title`
- `type`
- optional `global_classes` / `global_variables` (atomic V4; `sources/base.php:568-578`)

**Template import**
- Entry points: `import_single_template()` (`local.php:1543-1561`), then `save_item()` (`:489-545`).
- Templates are saved as CPT `elementor_library` with taxonomy `elementor_library_type` (`local.php:40-45`).
- Zip upload of several JSON files is supported (`:933-945`).
- `prepare_import_template_data()` (`sources/base.php:464-517`) runs `on_import` per control. It also regenerates every element ID (`replace_elements_ids`, `:276-282`).

**Images during import** (`elementor/includes/template-library/classes/class-import-images.php`)
- Remote image URLs are fetched with `wp_safe_remote_get`.
- Images are deduplicated by a sha1 stored in attachment meta `_elementor_source_image_hash` (`:48-87,110+,203`).
- They are inserted as new attachments, and the MEDIA control's `url`/`id` are replaced.
- On failure, the MEDIA control falls back to the placeholder (`includes/controls/media.php:75-101`).

**Kit export** (module `elementor/app/modules/import-export-customization/`; Kit import/export customization experiment, beta, default active: `elementor/app/app.php:284-321`)
- Format version `3.0` (`module.php:31`). The legacy module `app/modules/import-export/` uses `2.0` (`module.php:27`).
- `manifest.json` fields (`processes/export.php:346-354`):
  - `name`, `title`, `description`, `author`
  - `version`
  - `elementor_version`
  - `created`
  - `thumbnail`
  - `site`
  - plus per-runner sections: `site-settings`, `templates`, `content`, `wp-content`, `plugins`
- Zip layout, from the runners in `runners/export/*.php`:
  - `site-settings.json`
  - `templates/<id>.json`
  - `content/<post_type>/<id>.json`
  - `wp-content/<post_type>/<post_type>.xml` (WXR for non-Elementor posts)
- Site-settings allow-list (`runners/export/site-settings.php:9-21`):
  - `theme`
  - `globalColors`
  - `globalFonts`
  - `themeStyleSettings`
  - `generalSettings`
  - `experiments`
  - `customCode`
  - `customIcons`
  - `customFonts`
  - `classes`
  - `defaultStyles`
  - `variables`

### H. Free route for header, footer and navigation

**Hello Elementor theme**
- Registers nav menu locations `menu-1` ("Header") and `menu-2` ("Footer") (`hello-elementor/functions.php:42-43`).
- Its header/footer can be switched off with the filter `hello_elementor_header_footer` (`functions.php:121-125`).

**Render order in `header.php:34-39`** (footer mirrors it in `footer.php:13-18`). The first matching case wins:
1. If `elementor_theme_do_location('header')` exists and returns true, Pro's Theme Builder renders the header. This function is not defined anywhere in Elementor Free 4.4.2 (grep found no definition).
2. Otherwise, if the experiment `hello-theme-header-footer` is active, `template-parts/dynamic-header.php` renders. That experiment is stable and default active for new sites ≥ 3.3.0 (`includes/elementor-functions.php:205-245`).
3. Otherwise, the static `template-parts/header.php` renders.

**Header/footer settings**
- Kit tabs `hello-settings-header` and `hello-settings-footer` (`includes/elementor-functions.php:20-26`). Values are stored in the **active kit's** `_elementor_page_settings`.
- Header keys (`includes/settings/settings-header.php`):
  - `hello_header_logo_display` (`:51`), `hello_header_tagline_display` (`:62`), `hello_header_menu_display` (`:73`)
  - `hello_header_layout` (`:103`), `hello_header_width` (default `boxed`, `:192`)
  - `hello_header_menu` (menu ID, `:623`), `hello_header_menu_layout` (`horizontal`, `:633`), `hello_header_menu_dropdown` (`tablet`, `:666`)
  - plus colour and typography keys
- Footer keys (`settings-footer.php`):
  - `hello_footer_logo_display`, `hello_footer_tagline_display`, `hello_footer_menu_display`, `hello_footer_copyright_display` (`:50-86`)
  - `hello_footer_layout` (`:118`), `hello_footer_width` (`:207`)
  - `hello_footer_copyright_text` (`elementor-functions.php:126`)

**Page-level options**
- Hello honours the Elementor page setting `hide_title` (`functions.php:240-258`).
- Page template `elementor_header_footer` gives a full-width body with the theme header/footer. `elementor_canvas` gives no header or footer (`elementor/modules/page-templates/module.php:30-40`).

**In-content navigation (Free).** Use the `wp-widget-nav_menu` widget (WIDGET_MAPPING.md), or a header container compiled from our own components (logo image + `icon-list` inline links + button). The second option is static links, not a WP menu.

### I. Free vs Pro

Pro facts come from https://elementor.com/pro/ (public feature list) and https://developers.elementor.com/docs/ only.

| Capability | Free 4.4.2 (verified in source) | Pro (public docs) |
|---|---|---|
| Flexbox Container, Grid Container | yes (`container.php`) | yes |
| Basic widgets (heading, text, button, image, icon, icon-box, image-box, gallery, accordion, toggle, tabs, icon-list, divider, spacer, html, shortcode, video, google maps, counter, progress, testimonial, alert, social icons, star rating, rating) | yes (`includes/widgets/`) | yes |
| Nested accordion / tabs | yes (`modules/nested-*`) | yes |
| Global colours/fonts (kit) | yes (`core/kits/`) | yes |
| Custom breakpoints | yes (`additional_custom_breakpoints`) | yes |
| Template library import/export, kit zip | yes (`app/modules/import-export-customization/`) | yes |
| Theme Builder (header, footer, single, archive, conditions) | **no** (`elementor_theme_do_location` absent; `_elementor_conditions` only with Pro) | yes |
| Form widget | **no** | yes |
| Nav Menu / WordPress Menu widget | **no** | yes |
| Posts, Loop Grid, Loop Carousel | **no** | yes |
| Popup Builder | **no** | yes (Advanced plan+, per pricing page) |
| Custom CSS per element, custom code | **no** in Free UI (`customCode` is part of the kit export allow-list but is a Pro feature per public docs) | yes |
| Dynamic tags | **no** in Free (core tags module only) | yes |

### J. Yoast SEO meta (Yoast 28.9)

**Prefixes.** Meta keys are `_yoast_wpseo_` + field (`wordpress-seo/inc/class-wpseo-meta.php:45`). The form prefix is `yoast_wpseo_` (`:52`).

**Fields** (`class-wpseo-meta.php`)

| Field | Meta key | Values | REST (`/wp/v2/<type>` `meta`) | Citation |
|---|---|---|---|---|
| focus keyphrase | `_yoast_wpseo_focuskw` | string | **posts only** | `:101-108`, `:286-312` |
| SEO title | `_yoast_wpseo_title` | string; replace vars allowed | **posts only** | `:109-114` |
| meta description | `_yoast_wpseo_metadesc` | string | **posts only** | `:115-120` |
| cornerstone | `_yoast_wpseo_is_cornerstone` | `'1'` / `''` | no | `:141` |
| noindex | `_yoast_wpseo_meta-robots-noindex` | `'0'` default, `'1'` noindex, `'2'` index | no | `:147-155` |
| nofollow | `_yoast_wpseo_meta-robots-nofollow` | `'0'` / `'1'` | no | `:156` |
| advanced robots | `_yoast_wpseo_meta-robots-adv` | comma list | no | `:164` |
| breadcrumb title | `_yoast_wpseo_bctitle` | string | no | `:173` |
| canonical | `_yoast_wpseo_canonical` | URL | no | `:177` |
| redirect | `_yoast_wpseo_redirect` | URL | no | `:181` |
| schema types | `_yoast_wpseo_schema_page_type`, `_yoast_wpseo_schema_article_type` | Yoast enums | no | `:188-196` |
| OG / Twitter | `_yoast_wpseo_opengraph-title`, `-description`, `-image`, `-image-id`, `_yoast_wpseo_twitter-*` | string / URL / ID | no | `:241-273`; exist only when options `opengraph` / `twitter` are true (default true: `inc/options/class-wpseo-option-social.php:39,42`) |

**REST exposure detail** (`class-wpseo-meta.php:286-312`)
- Every key is registered with `register_meta` and a sanitize callback, but **without** `show_in_rest`.
- Only `focuskw`, `title` and `metadesc` are re-registered with `show_in_rest`, and only for `object_subtype 'post'`, with auth `edit_post`.
- On `page` and custom post types, none of these keys can be written over core REST.
- Reads of these values are stripped for unauthorised users via `rest_prepare_post` (`:336`).

**Defaults delete.** Saving a value equal to the field's default deletes the meta instead (`remove_meta_if_default` / `dont_save_meta_if_default`, `:340-341,588-620`).

**PHP API.** `WPSEO_Meta::set_value( $key_without_prefix, $value, $post_id )` runs `wp_slash` then `update_post_meta` (`:721-733`). `WPSEO_Meta::delete()` is at `:739`.

**Indexables (Yoast's SEO cache tables) update automatically:**
- on a `_yoast_wpseo_*` meta change, at shutdown (`src/integrations/watchers/indexable-post-meta-watcher.php:55-67,81`)
- on `wp_insert_post` (`indexable-post-watcher.php:133`)

So a plain `update_post_meta` is picked up. No manual reindex is needed.

**Replace variables**
- Regex `%%([^%]+(%%single)?)%%?` (`inc/class-wpseo-replace-vars.php:165`).
- Default post title template: `'%%title%% %%page%% %%sep%% %%sitename%%'`. Default social title: `'%%title%%'` (`inc/options/class-wpseo-option-titles.php:312,321`).
- Default separator is `sc-dash` (`:34`).
- Writing a literal title (no `%%`) is fine. Writing `%%title%%` keeps it dynamic.

**Read back the rendered head**
- `GET /wp-json/yoast/v1/get_head?url=<url>` (`src/routes/indexables-head-route.php:22,73`).
- The `yoast_head` / `yoast_head_json` REST fields on posts (`src/routes/yoast-head-rest-field.php`).

## Proposed internal implementation

1. **Companion plugin (recommended), one REST route `POST /mars/v1/elementor-page`.** Auth is an application password, plus a capability check that the user can edit the post and has `unfiltered_html`.
   1. Upsert the post.
   2. Call `documents->get`, then `set_is_built_with_elementor(true)`, then `save(['elements','settings'])`. This handles template type, version, CSS invalidation and plain text.
   3. Set the `_wp_page_template` template.
   4. Call `WPSEO_Meta::set_value()` for every Yoast field. This works on pages and CPTs, unlike REST.
   5. Return the post ID, permalink and `_elementor_version`.
2. **REST-only fallback (no plugin).**
   1. Upload media to `/wp/v2/media` and set `alt_text`.
   2. `POST /wp/v2/pages` with `meta: {_elementor_data: JSON string, _elementor_edit_mode:"builder", _elementor_template_type:"wp-page", _elementor_page_settings:{hide_title:"yes"}}` and `template: "elementor_header_footer"`.
   3. `DELETE /elementor/v1/cache` (admin).
   4. Yoast fields on posts only go into `meta._yoast_wpseo_title`, `metadesc` and `focuskw`. On pages, report "Yoast fields not set (needs companion plugin)". Never pretend success.
   5. Verify by `GET /wp/v2/pages/<id>?context=edit` and `/yoast/v1/get_head`.
3. **Header/footer on Free.**
   1. Create a WP menu via `/wp/v2/menus` + `/wp/v2/menu-items` (WP ≥ 5.9). Assign the `menu-1`/`menu-2` locations via `/wp/v2/menu-locations` or the menu's `locations` field.
   2. Set Hello kit keys (`hello_header_menu`, `hello_header_layout`, colours, `hello_footer_copyright_text`) in the active kit's `_elementor_page_settings` through the companion plugin. The kit is a document, so use `documents->get(kit_id)->save(['settings'=>…])`. Read the existing kit settings and merge ours in first, because whether `save()` merges or replaces page settings was not verified.
   3. If the theme is not Hello, fall back to a top `container` with `html_tag:"header"` inside each page. That header is editable but duplicated on every page; flag it to the user.
4. **Contact form on Free.** Create the form in Contact Form 7, WPForms Lite or Fluent Forms through that plugin's own admin or API, then emit a `shortcode` widget. Never emit the Pro `form` widget on Free sites.
5. **Kit export as delivery artefact (optional).** For hand-off we can produce a kit zip that follows the 3.0 manifest. Do not make it the primary push path: import regenerates IDs and requires an admin UI step.

## Assumptions

- Application-password REST users created as Administrator have `unfiltered_html` on single-site installs. That is WordPress core behaviour, not verified here. Multisite sub-site admins do not have it.
- `/wp/v2/menus`, `/wp/v2/menu-items` and `/wp/v2/menu-locations` exist in WP ≥ 5.9 (WordPress core, not in the downloaded sources).
- Pro feature availability is taken from public marketing and docs pages, which can change without notice.

## Known limitations

- The REST-only route cannot set Yoast fields on pages, cannot regenerate one page's CSS without clearing the whole site, and cannot run `after_save` hooks.
- Kit settings (Hello header/footer, globals) have no REST endpoint in Free. They need the companion plugin or a manual step in the editor.
- Template/kit import paths were read in source only; no import was executed.
- Yoast Premium fields (related keyphrases and similar) were not studied.

## MVP priority

1. **P0:** companion-plugin save route; REST fallback with cache clear; Yoast `title`/`metadesc`/`focuskw` via `set_value`; `template=elementor_header_footer`; `hide_title`.
2. **P1:** Hello header/footer through kit settings + WP menus; noindex/canonical/OG via `set_value`; shortcode form.
3. **P2:** template JSON export for customers (`version 0.4`); kit zip (3.0 manifest).

## Functional acceptance tests

| # | Scenario | Pass condition |
|---|---|---|
| I-1 | Push page via companion plugin | `_elementor_edit_mode=builder`, `_elementor_version=4.4.2`, `_elementor_css` absent/empty right after push; frontend shows new CSS |
| I-2 | Push via REST fallback without cache clear | Test documents that CSS is stale (expected failure), so the cache-clear step is required |
| I-3 | REST push as a user without `unfiltered_html` | A `<script>` in an `html` widget is stripped; compiler warns beforehand |
| I-4 | Yoast title on a page via REST meta | Value not stored (silently ignored or rejected); engine reports it, never claims success |
| I-5 | Yoast title on a page via `set_value` | `/yoast/v1/get_head` returns the new `<title>` |
| I-6 | Yoast noindex | `_yoast_wpseo_meta-robots-noindex='1'`, head contains `noindex` |
| I-7 | Hello header menu | Menu assigned to `menu-1`; header shows the menu items on a Free site with no Pro |
| I-8 | Contact form | `shortcode` widget renders the CF7 form; submission reaches CF7 |
| I-9 | Template export round trip | Our JSON as `{content,page_settings,version:"0.4",title,type:"page"}` imports via Templates > Import with no error; element IDs differ after import |
| I-10 | Pro widget on Free site | Compiler refuses `form` / `nav-menu` when Pro is not detected |
