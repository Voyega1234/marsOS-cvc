# Elementor Widget Mapping (question C)

Versions: Elementor Free **4.4.2**, Hello Elementor 3.5.2. See the COMPONENT_SPEC.md header for evidence.

Paths are relative to the Elementor plugin root. Widget files are in `includes/widgets/` unless stated otherwise. The `widgetType` value is the string returned by each widget class's `get_name()`, at the cited line.

Value shapes (SLIDER, DIMENSIONS, URL, MEDIA, ICONS, GAPS, BOX_SHADOW) are defined once in COMPONENT_SPEC.md §B.

## Observed behavior

- A widget stores only the settings the user changed. Missing keys fall back to the control default at render time. Many style controls also fall back to a **kit global**: colour or typography marked "global default" in the tables below.
- Group controls expand into prefixed keys, built as `<group name>_<field>` (`includes/controls/groups/base.php:180-182`).
  - Typography fields are emitted only when `<name>_typography` is `"custom"` (`groups/typography.php:432-444`).
  - Box-shadow fields are emitted only when `<name>_box_shadow_type` is `"yes"` (`groups/box-shadow.php:96-98`).
- Responsive controls accept `_tablet` / `_mobile` suffixed copies of the key. See RESPONSIVE_SPEC.md.
- Elementor Free 4.4.2 has **no nav-menu widget and no form widget**. Both are Pro-only. See §"Navigation and forms" below.

## Verified technical facts (with citations)

Notation used in the tables:
- **R**: responsive (accepts device suffixes).
- **G:x**: the control has a kit global default, `x` ∈ primary, secondary, text, accent.

Every row below is Free, so the Free/Pro column is omitted.

### Typography group fields (used by every `*_typography` prefix)

Source: `includes/controls/groups/typography.php:105-244`, starter `:432-444`.

| Logical property | Key suffix | Value shape |
|---|---|---|
| enable custom typography | `_typography` | `"custom"` (required starter) |
| font family | `_font_family` | string, e.g. `"Kanit"` |
| font size | `_font_size` (R) | SLIDER `{unit:"px"\|"em"\|"rem"\|"vw", size}` |
| weight | `_font_weight` | `"100"`…`"900"`, `"normal"`, `"bold"` |
| transform | `_text_transform` | `uppercase`, `lowercase`, `capitalize`, `none` |
| style | `_font_style` | `normal`, `italic`, `oblique` |
| decoration | `_text_decoration` | `underline`, `overline`, `line-through`, `none` |
| line height | `_line_height` (R) | SLIDER `{unit:"px"\|"em"\|"", size}` |
| letter spacing | `_letter_spacing` (R) | SLIDER px/em |
| word spacing | `_word_spacing` (R) | SLIDER px/em |

### Common keys on every widget (Advanced tab)

Source: `includes/widgets/common-base.php`.

| Logical property | Setting key | Value shape | Citation |
|---|---|---|---|
| margin | `_margin` (R) | DIMENSIONS | `common-base.php:322` |
| padding | `_padding` (R) | DIMENSIONS | `:334` |
| width mode | `_element_width` (R) | `""`, `inherit` (full), `auto` (inline), `initial` (custom) | `:349` |
| custom width | `_element_custom_width` (R) | SLIDER; only used when `_element_width = initial` | `:371` |
| flex child sizing | `_flex_size`, `_flex_grow`, `_flex_shrink`, `_flex_align_self`, `_flex_order` (R) | see COMPONENT_SPEC §B | `groups/flex-item.php` |
| position | `_position` | `""`, `absolute`, `fixed` | `:566` |
| z-index | `_z_index` (R) | number | `:785` |
| CSS ID | `_element_id` | string | `:796` |
| CSS classes | `_css_classes` | space-separated string | `:814` |
| background | `_background_background`, `_background_color`, `_background_image`... | group | `:922` |
| border | `_border_border`, `_border_width`, `_border_color`; radius `_border_radius` | group + DIMENSIONS | `:997` |
| hide on device | `hide_desktop` / `hide_tablet` / `hide_mobile` | `"hidden-desktop"` etc., **not `"yes"`** | `element-base.php:1479-1504`, `common-base.php:1348` |

### heading (`widgetType: "heading"`, `heading.php:35`)

| Logical property | Setting key | Value shape | Citation |
|---|---|---|---|
| text | `title` | string (HTML allowed) | `heading.php:~181` |
| link | `link` | URL | `:~200` |
| size preset | `size` | `default`, `small`, `medium`, `large`, `xl`, `xxl` | `:~215` |
| tag | `header_size` | `h1`…`h6`, `div`, `span`, `p`; default `h2` | `:~230` |
| alignment | `align` (R) | `start`, `center`, `end`, `justify` (left/right are mapped through the dictionary) | `:~250` |
| typography | `typography_*` (G:primary) | typography group | `:~300` |
| colour | `title_color` (G:primary) | hex/rgba | `:~320` |
| hover colour | `title_hover_color` | hex | `:~340` |
| text stroke / shadow | `text_stroke_*`, `text_shadow_*` | groups | `:~350-391` |

Keys verified from the control list at `heading.php:181-391`. The `~` line numbers are approximate positions inside that range.

### text-editor (`widgetType: "text-editor"`, `text-editor.php:32`)

| Logical property | Setting key | Value shape | Citation |
|---|---|---|---|
| rich text | `editor` | HTML string (subject to kses if pusher lacks `unfiltered_html`) | `text-editor.php:137` |
| drop cap | `drop_cap` | `"yes"` / `""` | `:~150` |
| columns | `text_columns` (R) | `""`, `"1"`…`"10"` | `:~165` |
| column gap | `column_gap` (R) | SLIDER | `:~185` |
| alignment | `align` (R) | `start`, `center`, `end`, `justify` | `:~220` |
| typography | `typography_*` (G:text) | group | `:~260` |
| paragraph spacing | `paragraph_spacing` (R) | SLIDER | `:~280` |
| text colour | `text_color` (G:text) | hex | `:~300` |
| link colour | `link_color`, `link_hover_color` | hex | `:~330-360` |

Range verified: `text-editor.php:137-380`.

### button (`widgetType: "button"`, `button.php:34`; controls in `includes/traits/button-trait.php`)

| Logical property | Setting key | Value shape | Citation (button-trait.php) |
|---|---|---|---|
| preset type | `button_type` | `""`, `info`, `success`, `warning`, `danger` | `:64` |
| label | `text` | string | `:82` |
| link | `link` | URL; default `{url:"#"}` | `:96` |
| size | `size` | `xs`, `sm`, `md`, `lg`, `xl`; default `sm` | `:111` (sizes `:34-38`) |
| icon | `selected_icon` | ICONS | `:123` |
| icon position | `icon_align` | `row` / `row-reverse` (start/end) | `:136` |
| icon spacing | `icon_indent` | SLIDER | `:170` |
| button HTML id | `button_css_id` | string | `:200` |
| alignment | `align` (R) | **`left`, `center`, `right`, `justify`**; NOT start/end | `:247-270` |
| content alignment (when justified) | `content_align` (R) | start/center/end/space-between | `:276` |
| typography | `typography_*` (G:accent) | group | `:308` |
| text colour | `button_text_color` | hex | `:341` |
| background type | `background_background` | `classic` (default), `gradient` | `:354-372` |
| background colour | `background_color` (G:accent) | hex | `:354-372` |
| shadow | `button_box_shadow_box_shadow_type` + `button_box_shadow_box_shadow` | `"yes"` + BOX_SHADOW | `:375` |
| hover text colour | `hover_color` | hex | `:394` |
| hover background | `button_background_hover_background` + `button_background_hover_color` | group | `:407` |
| hover border colour | `button_hover_border_color` | hex | `:423` |
| hover animation | `hover_animation` | animation name | after `:423` |
| border | `border_border`, `border_width`, `border_color` | group | `:472` |
| radius | `border_radius` (R) | DIMENSIONS | `:482` |
| padding | `text_padding` (R) | DIMENSIONS | `:495` |

### image (`widgetType: "image"`, `image.php:31`)

| Logical property | Setting key | Value shape | Citation |
|---|---|---|---|
| image | `image` | MEDIA `{url,id,size,alt,source}`; `id` = attachment ID | `image.php:130` |
| rendition | `image_size` | `thumbnail`, `medium`, `medium_large`, `large` (default), `full`, `custom` | `:~145` |
| caption source | `caption_source` | `none`, `attachment`, `custom` | `:~160` |
| caption | `caption` | string (when `custom`) | `:~175` |
| link mode | `link_to` | `none`, `file`, `custom` | `:~190` |
| link | `link` | URL (when `custom`) | `:~205` |
| lightbox | `open_lightbox` | `default`, `yes`, `no` | `:~220` |
| alignment | `align` (R) | `start`, `center`, `end` | style section |
| width / max-width / height | `width`, `space`, `height` (R) | SLIDER | style section |
| object-fit | `object-fit` (R) — note the **hyphen** | `""`, `fill`, `cover`, `contain`, `scale-down` | style section |
| object-position | `object-position` (R) | CSS position keyword | style section |
| opacity | `opacity` | SLIDER 0–1 | style section |
| border | `image_border_border`, `image_border_width`, `image_border_color` | group | style section |
| radius | `image_border_radius` (R) | DIMENSIONS | style section |
| shadow | `image_box_shadow_*` | group | style section |

Range verified: `image.php:130-554`.

**Alt text.** When `image.id` is set, alt text is read from the attachment's `_wp_attachment_image_alt` and the instance `alt` is ignored (`includes/controls/media.php:479-500`). Set alt on the attachment, not only in JSON.

### icon (`widgetType: "icon"`, `icon.php:30`)

| Logical property | Setting key | Value shape | Citation |
|---|---|---|---|
| icon | `selected_icon` | ICONS, default `{value:"fas fa-star",library:"fa-solid"}` | `icon.php:115` |
| view | `view` | `default`, `stacked`, `framed` | `:~130` |
| shape | `shape` | `square`, `rounded`, `circle` (stacked/framed only) | `:~145` |
| link | `link` | URL | `:~160` |
| alignment | `align` (R) | `left`, `center`, `right` | `:~180` |
| colours | `primary_color` (G:primary), `secondary_color` | hex | style |
| size | `size` (R) | SLIDER | style |
| padding | `icon_padding` | SLIDER | style |
| rotation | `rotate` | SLIDER `{unit:"deg"}` | style |

Range verified: `icon.php:115-373`.

### icon-box (`widgetType: "icon-box"`, `icon-box.php:31`)

| Logical property | Setting key | Value shape | Citation |
|---|---|---|---|
| icon | `selected_icon` | ICONS | `icon-box.php:114` |
| view / shape | `view`, `shape` | as icon widget | `:127`, `:145` |
| title | `title_text` | string | `:164` |
| description | `description_text` | string | `:178` |
| link | `link` | URL | `:192` |
| title tag | `title_size` | `h1`…`h6`, `div`, `span`, `p`; default `h3` | `:204` |
| icon position | `position` (R) | `block-start` (default), `inline-start`, `inline-end`, `block-end` | `:234` |
| vertical align | `content_vertical_alignment` | `top`, `middle`, `bottom` | `:273` |
| text align | `text_align` (R) | `start`, `center`, `end`, `justify` | `:308` |
| icon spacing | `icon_space` (R) | SLIDER | `:343` |
| title spacing | `title_bottom_space` (R) | SLIDER | `:372` |
| icon colours | `primary_color` (G:primary), `secondary_color` | hex | `:419`, `:435` |
| icon size | `icon_size` (R) | SLIDER | `:522` |
| icon padding | `icon_padding` | SLIDER | `:540` |
| rotate | `rotate` | SLIDER deg | `:582` |
| frame border width | `border_width` | DIMENSIONS | `:604` |
| radius | `border_radius` | DIMENSIONS | `:619` |
| title typography | `title_typography_*` (G:primary) | group | `:654` |
| title colour | `title_color` (G:primary), `hover_title_color` | hex | `:690`, `:714` |
| description typography | `description_typography_*` (G:text) | group | `:758` |
| description colour | `description_color` (G:text) | hex | `:777` |

### image-box (`widgetType: "image-box"`, `image-box.php:31`)

| Logical property | Setting key | Value shape | Citation |
|---|---|---|---|
| image | `image` | MEDIA (default placeholder) | `image-box.php:114` |
| rendition | `thumbnail_size` | as `image_size`; default `full` | `:128` |
| title / description | `title_text`, `description_text` | string | `:139`, `:153` |
| link | `link` | URL | `:167` |
| title tag | `title_size` | default `h3` | `:179` |
| image position | `position` (R) | `top` (default), `left`, `right` | `:209` |
| vertical align | `content_vertical_alignment` | `top`, `middle`, `bottom` | `:237` |
| text align | `text_align` (R) | `start`, `center`, `end`, `justify` | `:265` |
| image spacing | `image_space` (R) | SLIDER | `:300` |
| title spacing | `title_bottom_space` (R) | SLIDER | `:326` |
| image width | `image_size` (R) | SLIDER, default `{unit:"%",size:30}`. **Name clash:** here `image_size` is a width, not a rendition | `:364` |
| image height / fit / position | `image_height`, `image_object_fit`, `image_object_position` | SLIDER / select | `:392`, `:404`, `:425` |
| border | `image_border_*` | group | `:452` |
| radius | `image_border_radius` | **SLIDER** (not DIMENSIONS) | `:461` |
| shadow | `image_box_shadow_*` | group | `:473` |
| opacity | `image_opacity` | SLIDER | `:506` |
| title style | `title_typography_*`, `title_color`, `hover_title_color` | | `:611`, `:647`, `:671` |
| description style | `description_typography_*`, `description_color` | | `:715`, `:734` |

### image-gallery (`widgetType: "image-gallery"`, `image-gallery.php:30`)

| Logical property | Setting key | Value shape | Citation |
|---|---|---|---|
| images | `wp_gallery` | GALLERY: array of `{id, url}`. **`id` (attachment ID) is mandatory** | `image-gallery.php:134` |
| rendition | `thumbnail_size` | rendition name | `:146` |
| columns | `gallery_columns` (R) | `1`…`10`; default 4 | `:157` |
| caption | `gallery_display_caption` | `""` (show) / `none` | `:167` |
| link | `gallery_link` | `file` (default), `attachment`, `none` | `:183` |
| lightbox | `open_lightbox` | `default`, `yes`, `no` | `:197` |
| order | `gallery_rand` | `""` / `rand` | `:260` |
| spacing | `image_spacing` + `image_spacing_custom` | `""`/`custom` + SLIDER | `:283`, `:300` |
| border / radius | `image_border_*`, `image_border_radius` | | `:330`, `:339` |
| caption style | `align`, `text_color`, `typography_*` (G:accent), `caption_space` | | `:364`, `:402`, `:417`, `:442` |

Render path: the widget plucks the `id` of every item and calls `[gallery ids="…"]` (`image-gallery.php:475-496`). URL-only items render nothing. **Upload media first.**

### accordion (`widgetType: "accordion"`, `accordion.php:32`; legacy, works without nested-elements)

| Logical property | Setting key | Value shape | Citation |
|---|---|---|---|
| items | `tabs` | REPEATER: `[{_id, tab_title, tab_content}]` | `accordion.php:129-178` |
| icon / active icon | `selected_icon`, `selected_active_icon` | ICONS (fa-plus / fa-minus) | `:182`, `:210` |
| title tag | `title_html_tag` | default `div` | `:240` |
| FAQ schema | `faq_schema` | `"yes"` / `""` | `:259` |
| frame | `border_width`, `border_color` | SLIDER / hex | `:278`, `:300` |
| title style | `title_background`, `title_color` (G:primary), `tab_active_color` (G:accent), `title_typography_*`, `title_padding` | | `:323`–`:391` |
| icon style | `icon_align` (`left`/`right`), `icon_color`, `icon_active_color`, `icon_space` | | `:416`–`:460` |
| content style | `content_background_color`, `content_color` (G:text), `content_typography_*`, `content_padding` | | `:493`–`:537` |

The `toggle` widget (`toggle.php:32`) has the same model, but more than one item can be open at once.

### nested-accordion (`widgetType: "nested-accordion"`, `modules/nested-accordion/widgets/nested-accordion.php:38-40`)

Requires the `nested-elements` and `container` experiments (`modules/nested-accordion/module.php:14-15`).

| Logical property | Setting key | Value shape | Citation |
|---|---|---|---|
| items | `items` | REPEATER: `[{_id, item_title, element_css_id}]` | `nested-accordion.php:121`, `:135`, `:152` |
| title layout | `accordion_item_title_position_horizontal` (R) | start/center/end/stretch | `:174` |
| icon position | `accordion_item_title_icon_position` | start/end | `:219` |
| icons | `accordion_item_title_icon`, `accordion_item_title_icon_active` | ICONS | `:244`, `:258` |
| title tag | `title_tag` | default `div` | `:276` |
| FAQ schema | `faq_schema` | `"yes"` / `"no"` (default) | `:313` |
| default state | `default_state` | `expanded` (first open) / `all_collapsed` | `:345` |
| max open | `max_items_expended` | `one` / `multiple` | `:359` |
| animation | `n_accordion_animation_duration` | SLIDER ms | `:373` |
| spacing | `accordion_item_title_space_between`, `accordion_item_title_distance_from_content` | SLIDER | `:407`, `:433` |
| content style | `content_background_*`, `content_border_*`, `content_border_radius`, `content_padding` | | `:506`–`:544` |
| header style | `title_typography_*`, `icon_size`, `icon_spacing` | | `:577`, `:609`, `:633` |

**Structure.** Each item's body is a child `container` element in the widget's `elements` array, in the same order as `items`. This ordering is inferred from the nested-elements design; the source was not traced end to end.

### icon-list (`widgetType: "icon-list"`, `icon-list.php:31`)

| Logical property | Setting key | Value shape | Citation |
|---|---|---|---|
| layout | `view` | `traditional` (vertical) / `inline` | `icon-list.php:114` |
| items | `icon_list` | REPEATER: `[{_id, text, selected_icon, link}]` | `:139`, `:153`, `:166`, `:177` |
| link area | `link_click` | `full_width` / `inline` | `:210` |
| spacing | `space_between` (R) | SLIDER | `:235` |
| alignment | `icon_align` (R) | start/center/end | `:256` |
| divider | `divider` (`"yes"`), `divider_style`, `divider_weight`, `divider_width`, `divider_height`, `divider_color` | | `:284`–`:397` |
| icon colour | `icon_color`, `icon_color_hover` | hex | `:434`, `:459` |
| icon size | `icon_size` (R) | SLIDER, default 14 px | `:493` |
| text indent | `text_indent` | SLIDER | `:520` |
| icon alignment | `icon_self_align`, `icon_self_vertical_align`, `icon_vertical_offset` | | `:543`, `:574`, `:600` |
| text style | `icon_typography_*` (G:text), `text_shadow_*`, `text_color`, `text_color_hover` | | `:635`–`:687` |

### divider, spacer, html, shortcode

| Widget | widgetType (citation) | Key | Shape | Citation |
|---|---|---|---|---|
| divider | `divider` (`divider.php:32`) | `style`, `width` (R), `align` (R), `look` (`line`/`line_text`/`line_icon`), `text`, `html_tag`, `icon`, `color` (G:secondary), `weight`, `gap` | select / SLIDER / hex | `divider.php:382-696` |
| spacer | `spacer` (`spacer.php:28`) | `space` (R) | SLIDER, default 50 px | `spacer.php:127` |
| html | `html` (`html.php:28`) | `html` | raw HTML string. **kses strips `<script>` if the pusher lacks `unfiltered_html`** | `html.php:101` |
| shortcode | `shortcode` (`shortcode.php:28`) | `shortcode` | string like `[contact-form-7 id="123"]` | `shortcode.php:108` |

### WordPress widgets (`widgetType: "wp-widget-<id_base>"`)

Any registered classic WP widget is exposed with widgetType `wp-widget-<id_base>` (`includes/widgets/wordpress.php:54`). Its form values live in the `wp` setting object (`:179-244`).

For core Navigation Menu that gives `{"widgetType":"wp-widget-nav_menu","settings":{"wp":{"title":"","nav_menu":"<menu term id>"}}}`. The `nav_menu` field name comes from WordPress core `WP_Nav_Menu_Widget` and is not verified in these sources.

### Navigation and forms (Free vs Pro)

| Need | Free 4.4.2 | Pro (public docs) |
|---|---|---|
| Navigation menu widget | none. Use `wp-widget-nav_menu`, Hello theme menus `menu-1`/`menu-2`, or a `shortcode` widget from a menu plugin | Pro "Menu" / "WordPress Menu" widget (https://elementor.com/pro/) |
| Form widget | none. Use the `shortcode` widget with Contact Form 7 / WPForms Lite / Fluent Forms | Pro "Form" widget |
| Header/footer templates | none (no Theme Builder; `elementor_theme_do_location` absent from Free: grep found no definition) | Pro Theme Builder |

## Proposed internal implementation

- Keep one mapping table per widget in code: `logicalProp → {key, shape, responsive, global}`. Generate both the compiler and its validator from it, so any key not in the table fails a unit test.
- **Alignment normaliser.** Logical `start|center|end|justify` maps to:
  - `start|center|end|justify` for heading, text-editor, icon-box and icon-list
  - `start|center|end` for image (no `justify`)
  - `left|center|right|justify` for button and icon
- Always emit explicit colour and typography, or explicit `__globals__`, for heading, text-editor, button, icon-box, accordion and divider, so kit defaults never leak in.
- **Media pipeline.** Upload to `/wp/v2/media` first, set alt on the attachment, then emit `image.id` plus `image.url`. Gallery and image-box need the same treatment.
- **Repeaters.** Generate a 7-hex `_id` per item, deterministic from the component path.
- **FAQ.** Prefer the `accordion` widget with `faq_schema:"yes"`, because it is plain repeater data with no nested children and is safer. Use nested-accordion only when item bodies need rich layout.
- **Contact form.** Use the `shortcode` widget pointing to a form created through the form plugin's own API.
- **Menus.** Create the WP menu via REST (`/wp/v2/menus`, WP ≥ 5.9) and assign it to Hello's `menu-1` / `menu-2` locations. See IMPORT_EXPORT_SPEC §H.

## Assumptions

- The approximate `~` line numbers lie inside the verified ranges given under each table. Key names were extracted from the source control registrations, but some exact lines were not pinned.
- The `icon_align` value strings for button (`row`/`row-reverse`) are based on the 3.x+ refactor. Not re-checked character by character; validate in an editor round-trip test.
- Nested-accordion child order equals `items` order (see note above).

## Known limitations

- Atomic V4 widgets (`e-heading`, `e-button`, and so on) are not mapped.
- Pro-only widgets (Form, Nav Menu, Posts, Loop Grid, Slides, Popups) cannot be used on Free sites. Emitting them on a Free site leads to the elements being silently dropped (`includes/managers/elements.php:79-111`).
- Hover animations, motion effects and entrance animations (`_animation`) are not mapped.

## MVP priority

1. **P0:** heading, text-editor, button, image, spacer, html, common keys (`_margin`, `_padding`, `_element_width`, `_css_classes`, `_element_id`, `hide_*`).
2. **P1:** icon, icon-box, image-box, icon-list, divider, accordion (FAQ), shortcode (forms).
3. **P2:** image-gallery (needs a media pipeline), nested-accordion, `wp-widget-nav_menu`.

## Functional acceptance tests

| # | Widget | Input | Must hold |
|---|---|---|---|
| W-1 | heading | font size 48 / mobile 32 | Output has `typography_typography:"custom"`, `typography_font_size`, `typography_font_size_mobile`. Frontend computed size is 48 px desktop and 32 px at ≤767 px |
| W-2 | button | align right | Key `align:"right"` (not `end`); button is right-aligned |
| W-3 | heading | align right | Key `align:"end"`; heading is right-aligned in LTR |
| W-4 | image | alt "Team" | Attachment `_wp_attachment_image_alt` = "Team"; rendered `<img alt="Team">` |
| W-5 | image-gallery | 3 images | All items have numeric `id`; frontend renders 3 `<img>` |
| W-6 | accordion | 4 FAQ items + schema | 4 repeater items each with a unique `_id`; page source contains FAQPage JSON-LD |
| W-7 | shortcode | CF7 form id | Frontend renders the CF7 `<form>` |
| W-8 | any | unknown key injected | Validator rejects before push |
| W-9 | hide | hide on mobile | Key `hide_mobile:"hidden-mobile"`; element has class `elementor-hidden-mobile` |
