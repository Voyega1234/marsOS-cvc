# Website Builder: Canonical Component Schema

Status: decision document for the MVP. Target stack: Elementor Free **4.4.2**, Hello Elementor **3.5.2** and Yoast SEO **28.9** (the versions on the local Playground sites). Elementor Pro is optional and detected at run time.

Citation conventions:
- `E:` is the Elementor plugin root, `H:` Hello Elementor and `Y:` Yoast (`wordpress-seo`). Sources were read from the pinned copies in the session scratchpad.
- "verified in source at …" means the claim was read in that file. "not verified" means it was not read and not run.
- **Nothing in this document has been executed against WordPress.**

The tree described here is the **single source of truth**. Every page, header, footer and section template is held in this tree, and everything else is derived from it: the draft React view, the Elementor JSON, the package and the QA diff. Nothing is converted from HTML into widgets afterwards.

---

## Observed behavior

- Elementor stores a page as a JSON array of elements in post meta `_elementor_data`. Each element is `{id, elType, settings, elements, isInner}`, and widgets also carry `widgetType`. Verified in source at `E:includes/base/element-base.php:651-673` and `E:includes/base/widget-base.php:783-788`.
- Settings are flat key/value maps. Group controls expand to prefixed keys, for example `typography_font_size`. Responsive values are sibling keys with `_tablet` or `_mobile` appended.
- When Elementor saves a document it re-encodes the JSON itself (`wp_json_encode` of its own element model). It drops every element whose type is not registered, without raising an error. Verified in source at `E:core/base/document.php:1380-1387` (re-encode) and `:1110-1114` (`if ( ! $element ) continue;`).
- On save, unknown setting keys are **kept**. `sanitize_settings` only removes dynamic tags it does not know and recurses into repeaters. Verified in source at `E:includes/base/controls-stack.php` (`sanitize_settings`, called from `get_data` at `:1159-1162`).
- When a widget has no value for a property, it renders the kit's default global, for example heading colour = system colour `primary` (#6EC1E4). Defaults: verified in source at `E:core/kits/documents/tabs/global-colors.php:75-96`.

## Verified technical facts

| # | Fact | Evidence |
|---|---|---|
| F1 | `__globals__[key]`, when non-empty, takes precedence over the literal value of `key` in generated CSS. | verified in source at `E:core/files/css/base.php:833-837` |
| F2 | A `__globals__` reference to an id that no longer exists in the kit emits **no CSS rule**. The literal is **not** used as a fallback. | verified in source at `E:core/files/css/base.php:925-966` |
| F3 | A typography group is linked to a global through the starter key, e.g. `__globals__.typography_typography`. Sub-properties are emitted only for the fields the global item defines. | verified in source at `E:core/files/css/base.php:327-370` |
| F4 | Global colour CSS variable is `--e-global-color-<_id>`. Typography variables are `--e-global-typography-<_id>-<prop>`. | verified in source at `E:core/kits/documents/tabs/global-colors.php:66`, `global-typography.php:74-114` |
| F5 | The four system colours `primary`, `secondary`, `text` and `accent` cannot be added or removed; their values can be changed. Custom colours live in `custom_colors`. | verified in source at `global-colors.php:105-133` |
| F6 | Container defaults, when no value is set: `--width:100%`, padding `var(--container-default-padding-*, 10px)`, gap `var(--widgets-spacing, 20px)`, content width `min(100%, var(--container-max-width, 1140px))`. On mobile `--width:100%` is forced and `--flex-wrap: var(--flex-wrap-mobile)` applies. | verified in source at `E:assets/css/frontend.css:1430-1458,1657-1661` |
| F7 | `flex_direction: row` also emits `--flex-wrap-mobile: wrap`. | verified in source at `E:includes/controls/groups/flex-container.php:53-56` |
| F8 | Hide controls store `hidden-<device>`, which becomes the class `elementor-hidden-<device>`. | verified in source at `E:includes/base/element-base.php:1479-1504` |
| F9 | The value of a popover group (typography, box shadow) is written only when its starter key is set (`<p>_typography: "custom"`, `<p>_box_shadow_type: "yes"`). | verified in source at `E:includes/controls/groups/base.php:320-324,377-379` |
| F10 | MEDIA alt text comes from the attachment's `_wp_attachment_image_alt` when `id` is set. The instance `alt` is ignored in that case. | verified in source at `E:includes/controls/media.php:479-500` |
| F11 | Legacy `accordion` and `toggle` are hidden from the widget panel while Container is active. `nested-accordion` is shown only while Container is active. | verified in source at `E:includes/widgets/accordion.php:103-105`, `toggle.php:103-105`, `E:modules/nested-accordion/widgets/nested-accordion.php:58-60` |
| F12 | Nested-accordion item *i* renders child container *i*. Item order is the same as child order. | verified in source at `nested-accordion.php:840`, `E:includes/base/widget-nested-base.php:128-132` |
| F13 | Elementor's own id generator is `dechex(rand())`, which has variable length. The editor's id format was not read. | verified in source at `E:includes/utils.php:406-408`; editor format not verified |
| F14 | The Elementor font list contains the Thai Google fonts we offer: Kanit, Prompt, Sarabun, IBM Plex Sans Thai, Noto Sans Thai, Noto Serif Thai, Anuphan, Bai Jamjuree, Mitr and Chakra Petch. Inter, Manrope, Poppins and DM Sans are also present. | verified in source at `E:includes/fonts.php:242-1542` (e.g. Kanit `:820`, Sarabun `:1542`) |
| F15 | Elementor Free registers no `[elementor-template]` shortcode. Its only shortcode is `elementor-element`. | verified in source at `E:modules/element-cache/module.php:49` (the only `add_shortcode` in `includes/`, `core/` and `modules/`) |

## Proposed internal implementation

### 1. Document envelope

The envelope is stored as the JSON text in `wb_pages.tree`. One envelope = one Elementor document.

```ts
interface WbDocument {
  schemaVersion: 1;                     // integer; bump only with a migration function
  pageId: string;                       // wb_pages.id (cuid)
  kind: "page" | "header" | "footer" | "section-template";
  revision: number;                     // server-owned; +1 per accepted patch
  roots: NodeId[];                      // ordered top-level nodes
  nodes: Record<NodeId, WbNode>;        // flat map, every node exactly once
  settings: DocumentSettings;
  treeHash: string;                     // "sha256:<64 hex>", see 1.3
}
type NodeId = string;                   // /^[0-9a-f]{7}$/, equals the Elementor element id

interface DocumentSettings {
  title: string;                        // 1..120 chars, plain text
  slug: string;                         // /^[a-z0-9-]{1,80}$/ or Thai-safe percent-encoded via WP; kind=page only
  template: "elementor_header_footer" | "elementor_canvas"; // required, no default: a missing or unknown value is E-020; pages created by the product use "elementor_canvas"
  hideTitle: boolean;                   // default true -> page setting hide_title:"yes"
  bodyBackgroundToken?: TokenId;        // optional page background
}
```

Per kind:
- `page`: roots are top-level containers only (rule V-012).
- `header` / `footer` on **Free + Hello**: exactly one root, of type `hello-header` / `hello-footer` (§3.20). It compiles to kit keys, not to elements.
- `header` / `footer` on **Pro**: normal container roots, compiled into an `elementor_library` template (ELEMENTOR_ENGINE_SPEC §3).
- `section-template`: one container root. It is stored for reuse and is never pushed as its own WordPress page in the MVP.

Ids:
- 7-hex is the only node id format. The Figma and Stitch interchange formats must carry this id unchanged (see "Known limitations": the Figma spec contradicts this).
- The server generates ids with a CSPRNG and checks that each one is unique **within the project** (all documents), not only within the page. Pro header/footer templates and pages then never collide when they render on one URL.
- An id is never reused after deletion inside the same project, so stale QA reports stay unambiguous.
- Repeater rows have their own 7-hex `_id`. They are stored in our tree as `content.items[n].id` with the same uniqueness rule.

### 1.2 Node shape

Every node carries all 13 required fields. Fields marked *derived* are recomputed by the server on every patch. A client cannot set them; a value it sends is discarded.

| Field | Key | Type | Allowed values / rule | Default | Limit |
|---|---|---|---|---|---|
| Stable ID | `id` | NodeId | 7 lowercase hex, unique per project | server-generated | – |
| Component Type | `type` | string | one catalogue key (§3) | – | – |
| Elementor Widget Mapping | `el` | `{elType:"container"\|"widget", widgetType?:string}` | *derived* from the catalogue; stored so that QA and decompile do not need the catalogue | from catalogue | – |
| Parent ID | `parentId` | NodeId \| null | null only for roots | – | – |
| Children | `children` | NodeId[] | allowed only for `container` and `accordion` (items' bodies) | `[]` | ≤ 40 per node |
| Content | `content` | object | per-type schema (§3); text, links, media slots, repeater items | `{}` | strings per §5 |
| Style | `style` | object | per-type schema, desktop (base) values | `{}` | – |
| Advanced | `advanced` | `{margin?, padding?, width?, cssId?, cssClasses?, zIndex?, position?:"" }` | common to all nodes; `position` absolute/fixed is rejected in the MVP | `{}` | `cssClasses` ≤ 5 |
| Responsive | `responsive` | `{tablet?: Partial<{style,advanced,content}>, mobile?: Partial<…>, hidden?: {desktop?,tablet?,mobile?: true}}` | only keys flagged **R** in §3 | `{}` | – |
| Design Token references | `tokens` | `Record<PropertyPath, TokenId>` | path such as `style.color` or `responsive.mobile.style.typography`; when a token is set, the literal at the same path must be absent | `{}` | – |
| Asset references | `assets` | `Record<PropertyPath, {assetId:string, alt?:string, decorative?:boolean}>` | `assetId` = `wb_assets.id` | `{}` | – |
| Compatibility requirements | `compat` | `{requires: ("container"\|"nested-elements"\|"pro"\|"plugin:<slug>")[], minElementor: "3.25.0"}` | *derived* from type + content | from catalogue | – |
| Validation rules | `validation` | `{status:"ok"\|"warning"\|"error", issues:{code:string, path:string, severity:"error"\|"warning"}[]}` | *derived* by running §6 on the node | `{status:"ok",issues:[]}` | ≤ 50 issues |
| (hash) | `h` | string | *derived*, see 1.3 | – | – |
| (opaque) | `opaque` | `{elType, widgetType?, settings: object, elements: unknown[]}` | only on `type:"opaque"` (§3.21) | – | ≤ 200 KB serialised |

Document limits (rule V-010):

| Limit | Value |
|---|---|
| Max depth | 8; a root container is depth 1 |
| Max children | 40 per node |
| Max nodes | 1 200 per document |
| Max serialised document | 2 MB; leaves room under the 4.5 MB Vercel inbound cap for patches with context |

Number values are stored in our model as JS numbers with ≤ 4 fraction digits and converted to Elementor's string/number shapes only by the compiler. A length is `{value:number, unit:"px"|"%"|"em"|"rem"|"vw"|"vh"}`. A box is `{top,right,bottom,left}` of numbers, in px unless `unit` is given.

### 1.3 Content-hash rule

- **Canonical JSON**:
  - Object keys are sorted by UTF-16 code unit, with no whitespace.
  - Absent optional fields are omitted, never `null` or `{}`. Empty objects and empty arrays inside `content`, `style`, `advanced`, `responsive`, `tokens` and `assets` are removed before hashing.
  - `-0` is written as `0`.
  - Strings are already NFC, because input is normalised on write.
- **Node hash**: `h = "sha256:" + hex(sha256(canonical({id,type,parentId,children,content,style,advanced,responsive,tokens,assets,opaque})))`.
  - Derived fields (`el`, `compat`, `validation`, `h`) are excluded.
  - Child order is part of the parent's hash.
- **Subtree hash** (used for `replaceSubtree` preconditions and QA): `sh(n) = sha256(h(n) + sh(c1) + … + sh(ck))`.
- **Document hash**: `treeHash = sha256(canonical({schemaVersion,kind,settings,roots}) + sh(root1) + … )`. It is written to `wb_page_versions.treeHash`.
- Hashes are computed **only on the server**. The client receives them but never computes them authoritatively.

### 2. Responsive model

| Device | Elementor suffix | Range | Inherits from |
|---|---|---|---|
| desktop | (none) | > 1024 px | – |
| tablet | `_tablet` | ≤ 1024 px | desktop |
| mobile | `_mobile` | ≤ 767 px | tablet, then desktop |

Breakpoint ranges: verified in source at `E:core/breakpoints/manager.php:313-341`.

Decisions:
1. **Our breakpoints are Elementor's defaults, fixed.** The kit's `viewport_tablet` and `viewport_mobile` are never written. The extra devices (`laptop`, `widescreen`, `*_extra`) are rejected (V-031). Writing breakpoints regenerates every page's CSS site-wide and would change pages the client built.
2. `responsive.<device>` holds **overrides only**, and only for catalogue properties marked **R**. The compiler prunes an override equal to the inherited value (TEST U-9). Fields flagged `noPrune` in `elementor/emitters.ts` are exempt. They are exactly container `width`, container `boxedWidth`, container `direction` and icon-box `position`, which keep a tablet or mobile value even when it equals desktop, because Elementor's own device default differs from the desktop value there.
3. Visibility is `responsive.hidden.{desktop|tablet|mobile}: true`, compiled to `hide_<device>: "hidden-<device>"` (F8). Hiding on all three devices is an error (V-033). Delete the node instead.
4. A container with `direction: row` **must** declare `responsive.mobile.style.direction` (V-032). Otherwise F7 wraps it silently and the draft would differ.
5. A token reference can be overridden per device. For example, `tokens["responsive.mobile.style.typography"] = "type.h2"` makes an h1 use the h2 scale on mobile. The compiler then emits unlinked literals for that group (§4, decision T4).

### 3. MVP catalogue

General notes for all components:
- **Free** = Elementor Free 4.4.2.
- **"R"** = responsive.
- Value shapes follow the research tables, verified in source at `E:includes/controls/{slider,dimensions,gaps,url,media,icons,box-shadow}.php` (see REA_RESEARCH/ELEMENTOR/COMPONENT_SPEC.md §B "Value shapes"). The ones used by the compiler:
  - SLIDER `{"unit":"px","size":<number>,"sizes":[]}`
  - DIMENSIONS `{"unit":"px","top":"<n>","right":"<n>","bottom":"<n>","left":"<n>","isLinked":<bool>}`. The four sides are **strings**. `isLinked` is true only when all four are equal.
  - GAPS `{"column":"<n>","row":"<n>","isLinked":<bool>,"unit":"px"}`
  - URL `{"url":"…","is_external":""|"on","nofollow":""|"on","custom_attributes":""}`. The `is_external` value `"on"` is not verified; the PoC checks it in E-2.
  - MEDIA `{"url":"…","id":<int>,"size":"","alt":"","source":"library"}`
  - ICONS `{"value":"fas fa-bolt","library":"fa-solid"}`

**Common Advanced keys** (all widgets): `_margin` (R), `_padding` (R), `_element_width` (R: `""`|`inherit`|`auto`|`initial`), `_element_custom_width` (R), `_element_id`, `_css_classes`, `_z_index`, `hide_*`. Source: verified in source at `E:includes/widgets/common-base.php:322-814,1348`. Containers use `margin`, `padding`, `_element_id` and `hide_*` without the leading underscore on margin and padding (verified in source at `E:includes/elements/container.php:1377-1400,1768,1906`).

**Alignment vocabularies.** Our model always stores logical `start|center|end|justify`. The compiler maps them per widget:

| Widget key | Elementor values | Mapping from logical | Evidence |
|---|---|---|---|
| heading `align` | `start,center,end,justify` | identity | verified in source at `E:includes/widgets/heading.php:264-293` |
| text-editor `align` | `start,center,end,justify` | identity | verified in source at `text-editor.php:256-284` |
| image `align` | `start,center,end` | identity; justify rejected | verified in source at `image.php:257-281` |
| icon `align` | `start,center,end` (default center) | identity | verified in source at `icon.php:183-208` |
| icon-box / image-box `text_align` | `start,center,end,justify` | identity | verified in source at `icon-box.php:308`, `image-box.php:265` (via research table) |
| testimonial `testimonial_alignment` | `start,center,end` (default center) | identity | verified in source at `testimonial.php:239-262` |
| button `align` | `left,center,right,justify` | start→left, end→right | verified in source at `E:includes/widgets/traits/button-trait.php:247-273` |
| social-icons `align` | `left,center,right` | start→left, end→right | verified in source at `social-icons.php:319-340` |
| container `flex_justify_content` / `flex_align_items` | `flex-start,center,flex-end,…` | start→flex-start, end→flex-end | verified in source at `E:includes/controls/groups/flex-container.php:90-153` |

RTL is out of scope: Thai and English are both LTR.

#### 3.1 Catalogue table

Notes on the table:
- "G" = the widget control that falls back to a kit global when empty. The compiler **always** sets it (V-041).
- Style fields listed are the MVP subset; any other Elementor key is not producible from our tree.
- Elementor control defaults that would show through when a field is empty are overwritten by the compiler (`enforceWidgetDefaults`, ELEMENTOR_ENGINE_SPEC §1 step 4):
  - `icon-box` without an icon compiles `selected_icon: { library: "", value: "" }`; without a description it compiles `description_text: ""`.
  - `spacer` without a height compiles `space` 20px (Elementor's default is 50px).
  - `button` without a link compiles an empty link object, so Elementor does not render `href="#"`.

| Type | elType / widgetType | Free/Pro | Content fields → keys | Style fields → keys | Evidence |
|---|---|---|---|---|---|
| `container` | container | Free (Container experiment) | `htmlTag` → `html_tag` (`div,section,header,footer,main,article,aside,nav`; `a` not allowed); `link` (only when `htmlTag` is `a`) is not in the MVP | `contentWidth` → `content_width` `boxed\|full`. `boxedWidth` → `boxed_width` SLIDER. `width` → `width` SLIDER (R). `minHeight` → `min_height` SLIDER (R). `direction` → `flex_direction` (R). `justify` → `flex_justify_content` (R). `alignItems` → `flex_align_items` (R). `gap` → `flex_gap` GAPS (R). `wrap` → `flex_wrap` (R). `padding` → `padding` DIM (R). `margin` → `margin` DIM (R). `background` → `background_background:"classic"` + `background_color`. `backgroundImage` → `background_image` MEDIA + `background_size` (`cover`) + `background_position` (`center center`). `border` → `border_border`, `border_width` DIM, `border_color`. `radius` → `border_radius` DIM (R). `shadow` → `box_shadow_box_shadow_type:"yes"` + `box_shadow_box_shadow`. `overflow` → `overflow` | verified in source at `E:includes/elements/container.php:372-1400`, `groups/flex-container.php:28-241`, `groups/background.php:153-498` |
| `heading` | widget / `heading` | Free | `text` → `title`, inline HTML §5. `tag` → `header_size` `h1…h6,p,div,span`. `link` → `link` URL | `align` → `align` (R). `color` → `title_color` **G:primary**. `typography` → `typography_*` **G:primary** | verified in source at `heading.php:181-391` |
| `text` | widget / `text-editor` | Free | `html` → `editor`, rich HTML §5 | `align` → `align` (R). `color` → `text_color` **G:text**. `typography` → `typography_*` **G:text**. `linkColor` → `link_color` | verified in source at `text-editor.php:137-380` |
| `image` | widget / `image` | Free | `image` (asset) → `image` MEDIA. `size` → `image_size` (`large` default; `full`). `link` → `link_to:"custom"` + `link`. `caption` → `caption_source:"custom"` + `caption` | `align` → `align` (R). `width` → `width` SLIDER (R). `maxWidth` → `space` SLIDER (R). `height` → `height` SLIDER (R). `fit` → `object-fit` (R; hyphenated key). `radius` → `image_border_radius` DIM (R) | verified in source at `image.php:130-554` |
| `button` | widget / `button` | Free | `text` → `text` (plain). `link` → `link` URL. `icon` → `selected_icon` ICONS. `iconPosition` → `icon_align` `row\|row-reverse` | `align` → `align` (R, mapped). `size` → `size` `xs…xl`. `textColor` → `button_text_color`. `background` → `background_background:"classic"` + `background_color` **G:accent**. `typography` → `typography_*` **G:accent**. `hoverText` → `hover_color`. `hoverBackground` → `button_background_hover_background:"classic"` + `button_background_hover_color`. `border` → `border_border`/`border_width`/`border_color`. `radius` → `border_radius` DIM (R). `padding` → `text_padding` DIM (R) | verified in source at `widgets/traits/button-trait.php:64-495` |
| `icon` | widget / `icon` | Free | `icon` → `selected_icon`. `link` → `link` | `align` → `align` (R). `color` → `primary_color` **G:primary**. `size` → `size` SLIDER (R). `view` → `view` `default\|stacked\|framed`. `shape` → `shape` | verified in source at `icon.php:115-373` |
| `icon-box` | widget / `icon-box` | Free | `icon` → `selected_icon`. `title` → `title_text`. `description` → `description_text` (inline HTML). `link` → `link`. `titleTag` → `title_size` (default `h3`) | `position` → `position` `block-start\|inline-start\|inline-end` (R). `textAlign` → `text_align` (R). `iconColor` → `primary_color` **G:primary**. `iconSize` → `icon_size` (R). `iconSpace` → `icon_space` (R). `titleColor` → `title_color` **G:primary**. `titleTypography` → `title_typography_*` **G:primary**. `descriptionColor` → `description_color` **G:text**. `descriptionTypography` → `description_typography_*` **G:text**. `titleSpace` → `title_bottom_space` (R) | key names verified in source at `icon-box.php` (control list); line numbers via research table |
| `image-box` | widget / `image-box` | Free | `image` (asset) → `image` MEDIA. `title` → `title_text`. `description` → `description_text`. `link` → `link`. `titleTag` → `title_size` | `position` → `position` `top\|left\|right` (R). `textAlign` → `text_align` (R). `imageWidth` → `image_size` **SLIDER %** (a width, not a rendition). `imageRadius` → `image_border_radius` **SLIDER**. `titleColor`, `titleTypography`, `descriptionColor`, `descriptionTypography` as icon-box | verified in source at `image-box.php` (control list) |
| `icon-list` | widget / `icon-list` | Free | `items[]` → `icon_list` repeater `{_id, text, selected_icon, link}`. `layout` → `view` `traditional\|inline` | `iconColor` → `icon_color`. `textColor` → `text_color`. `iconSize` → `icon_size`. `space` → `space_between` (R). `typography` → `icon_typography_*` | key names verified in source at `icon-list.php`; typography prefix `icon_typography` not verified (PoC-12) |
| `divider` | widget / `divider` | Free | – | `style` → `style` (`solid,dashed,dotted,double`). `weight` → `weight` SLIDER. `width` → `width` SLIDER % (R). `color` → `color`. `align` → `align` (mapped like button, not verified). `gap` → `gap` SLIDER | key names verified in source at `divider.php:383,441,587,603` |
| `spacer` | widget / `spacer` | Free | – | `height` → `space` SLIDER (R) | verified in source at `spacer.php:128` |
| `accordion` | widget / `nested-accordion` | Free (Container + Nested Elements) | `items[]` → `items` `{_id, item_title, element_css_id:""}`; each item body is child container *i* with `content_width:"full"`. `faq` → `faq_schema` `yes\|no`. `openFirst` → `default_state` `expanded\|all_collapsed`. `titleTag` → `title_tag` | `allowMultiple` → `max_items_expended` `one\|multiple`. Toggle = `multiple`. `titleColor` → `normal_title_color` / `active_title_color`. `titleTypography` → `title_typography_*`. Item body padding → `content_padding` DIM | verified in source at `nested-accordion.php:66-372,580,693` |
| `testimonial` | widget / `testimonial` | Free | `quote` → `testimonial_content` (inline HTML). `photo` (asset) → `testimonial_image` MEDIA. `name` → `testimonial_name`. `role` → `testimonial_job`. `link` → `link` | `align` → `testimonial_alignment`. `imagePosition` → `testimonial_image_position` `aside\|top` (values not verified). `contentColor` → `content_content_color`. `nameColor` → `name_text_color`. `roleColor` → `job_text_color` | key names verified in source at `testimonial.php:137-239` |
| `counter` | widget / `counter` | Free | `from` → `starting_number`. `to` → `ending_number` (NUMBER). `prefix` → `prefix`. `suffix` → `suffix`. `label` → `title`. `separator` → `thousand_separator` `yes\|""` | `numberColor` → `number_color`. `titleColor` → `title_color`. `typography` → `typography_number_*` (prefix not verified) | key names verified in source at `counter.php:141-223` |
| `video` | widget / `video` | Free | `provider` → `video_type` `youtube\|vimeo\|hosted`. `url` → `youtube_url` / `vimeo_url` / `hosted_url` (MEDIA, asset). `poster` (asset) → `show_image_overlay:"yes"` + `image_overlay`. `privacy` → `yt_privacy:"yes"` (always on). `lazy` → `lazy_load:"yes"` (always on) | `aspect` → `aspect_ratio` (`169`, `43`, `11`; not verified) | key names verified in source at `video.php:153-318` |
| `map` | widget / `google_maps` | Free | `address` → `address` (plain ≤ 200). `zoom` → `zoom` SLIDER (1–20) | `height` → `height` SLIDER (R) | verified in source at `google-maps.php:152-190,285-297` (embeds via `maps.google.com` iframe, no API key) |
| `social-icons` | widget / `social-icons` | Free | `items[]` → `social_icon_list` `{_id, social_icon: ICONS (fa-brands), link: URL}` | `shape` → `shape` `rounded\|square\|circle`. `align` → `align` (mapped). `color` → `icon_color:"custom"` + `icon_primary_color` / `icon_secondary_color`. `size` → `icon_size` (R). `spacing` → `icon_spacing` (R) | verified in source at `social-icons.php:114-340` |
| `form-embed` | widget / `shortcode` | Free | `plugin` + `formId` → `shortcode`, generated as `[contact-form-7 id="<n>"]`, `[wpforms id="<n>"]` or `[fluentform id="<n>"]`. Never free text | – | verified in source at `shortcode.php` (single control `shortcode`) |
| `nav-menu` | widget / `wp-widget-nav_menu` | Free (WP core widget) | `menu` → `wp: {nav_menu: <term_id>, title: ""}` | none (inherits theme CSS) | not verified (PoC-12) |
| `hello-header` | – (kit settings) | Free + Hello | logo/title/tagline display, menu (WP menu id), layout, width | colours and typography: Hello kit keys | see ELEMENTOR_ENGINE_SPEC §3; verified in source at `H:includes/settings/settings-header.php:51-666,753-758` |
| `hello-footer` | – (kit settings) | Free + Hello | logo/title/tagline/menu/copyright display, `copyright` → `hello_footer_copyright_text` | Hello kit keys | verified in source at `H:includes/settings/settings-footer.php:50-207,719-722` |
| `opaque` | any | any | `opaque.settings` kept byte-for-byte; never edited | – | §3.21 |

Not in the MVP:
- the `html` widget: this is the "no whole-page HTML widget" rule, V-050
- image-gallery, tabs, forms built in Elementor (the Pro `form` widget), Pro `nav-menu`
- Atomic (v4) elements

#### 3.20 Hello header/footer component

The `hello-header` content schema is `{logo: "logo"|"title"|"both", showTagline: bool, menuId: <wb navigation menu key>, layout: "default"|"inverted"|"stacked", width: "boxed"|"full", menuLayout: "horizontal"|"dropdown", dropdownBreakpoint: "mobile"|"tablet"|"none"}`. It compiles to `hello_header_*` kit keys. A tree with children under `hello-header` is invalid (V-060).
- The value lists for `layout`, `menuLayout` and `dropdownBreakpoint` are not verified. Read them from `H:includes/settings/settings-header.php:103,633,666` before implementation.
- The design of the header (colours, typography) comes only from the design system. The editor shows a form, not a canvas.

#### 3.21 Opaque nodes

When a page is decompiled, any element we cannot map becomes `{type:"opaque", opaque:{elType, widgetType, settings, elements}}`. Two cases produce it:
- the client added a Pro widget or a third-party widget
- settings use keys outside our mapping

An opaque node:
- keeps its original Elementor id
- can be moved or deleted
- cannot be edited
- is re-emitted verbatim

If the target site lacks the widget, Elementor would drop the node on save (Observed behavior). The bridge therefore refuses with `E_ELEMENT_DROPPED` (BRIDGE_API §6.4).

### 4. Design tokens: `__globals__` versus literals

**Decision: every token-bound colour and typography compiles to a `__globals__` reference to a kit item that we own. Spacing and radius compile to literals.** Reasons, by criterion:

| Criterion | Globals | Literals | Verdict |
|---|---|---|---|
| (a) Draft vs Elementor pixel fidelity | Value resolves to `var(--e-global-color-<id>)` whose value we also push in the kit. The preview renderer does not use Elementor's variable names; it writes the same design-system values as its own custom properties on `.wb-doc` (`--wb-c-<slot>`, `--wb-t-<slug>-<prop>`, ENGINE §6a), so fidelity is equal once the kit is pushed. A dangling id gives an **unstyled** element (F2). V-043 and the bridge's post-kit check prevent that. | Exact by construction. | equal, provided the kit is always pushed with pages (engine rule) |
| (b) Client changes a global later | Change propagates site-wide. This is the expected Elementor behaviour and the reason a hand-over site is maintainable. | Client must edit every widget; brand changes are impractical. | globals win |
| (c) Kit defaults leak when a value is empty | Leak is closed because the compiler always sets the G control (V-041). We also overwrite the **system** items with brand values, so widgets the client adds later are on-brand. | Leak is closed only for nodes we emit. New client widgets still get #6EC1E4. | globals win |

Rules:
- **T1 – Kit ownership.**
  - The four system colours and four system typographies are written with brand values: primary ← heading colour/heading font, secondary ← muted text / lead style, text ← body text / body font, accent ← accent / button style.
  - Every other token becomes a custom item whose `_id` is the first 7 hex characters of `sha256("marsos:" + kind + ":" + role)`. For example, `color:surface` → `7dd9cf2` and `type:h1` → `08d8bd9` (these two values were computed with `shasum`).
  - Items are titled `MarsOS · <role>` so they are recognisable in the kit panel.
  - Custom items created by the client (other ids) are never modified or removed.
- **T2 – No literal next to a global.** When `tokens[path]` is set, the compiler emits only `__globals__[key]` and does not emit `key`. The value that the Elementor editor stores after a client save is not verified. PoC-10 (E-2) records it, and decompile accepts both `""` and absent.
- **T3 – Literal override.** A node may hold a literal colour instead of a token. This raises lint warning W-044 ("off-system colour"). The literal compiles to `key` with no `__globals__` entry.
- **T4 – Responsive typography.**
  - Each global typography item carries `_tablet` and `_mobile` font-size and line-height from the type scale.
  - A node that overrides any typography sub-field, on any device, is compiled **fully unlinked**: `<p>_typography:"custom"` plus every sub-field as a literal.
  - We never mix a linked global with literal sub-fields. Whether Elementor applies a literal `typography_font_size_mobile` next to a linked `__globals__.typography_typography` is not verified.
  - Responsive values inside kit typography items are also not verified.
  - Both are to be confirmed by the proof of concept: PoC-4.
- **T5 – Spacing and radius.** Elementor Free has no spacing globals; v4 "variables" were not checked (not verified). `tokens["style.padding"] = "space.section"` resolves to a literal at compile time, and the reference is kept in the tree so that a design-system change recompiles.
- **T6 – Fonts.** Font family must be in Elementor's font list (F14), or the font is rejected (V-045). Elementor loads Google fonts itself, so we never inject `<link>` tags.

Kit item shapes:
- Colour: `{"_id":"7dd9cf2","title":"MarsOS · surface","color":"#F6F4EF"}`.
- Typography: `{"_id":"08d8bd9","title":"MarsOS · h1","typography_typography":"custom","typography_font_family":"Kanit","typography_font_weight":"700","typography_font_size":{"unit":"px","size":56,"sizes":[]},"typography_font_size_tablet":{…},"typography_font_size_mobile":{…},"typography_line_height":{"unit":"em","size":1.15,"sizes":[]}}`.
- Repeater shapes: verified in source at `global-colors.php:127-133`, `global-typography.php`. The responsive sub-keys inside items are not verified (PoC-4).

### 4.1 Asset references and alt text

- `assets[path] = {assetId, alt?, decorative?}`. `assetId` points to `wb_assets`; bytes live in `wb_asset_blobs`, each ≤ 4 MB (verified in source at `src/lib/website-builder/assets.ts:3`).
- Alt text is **per usage**, stored on the reference, because one photo can mean different things in two places. Elementor reads alt from the attachment when `id` is set (F10). The compiler therefore resolves alt as follows:
  - **Single usage, or all usages share one alt:** the alt is written to the attachment (`_wp_attachment_image_alt`) by the bridge.
  - **Conflicting alts:** the asset is uploaded once per distinct alt. Each copy is keyed by `sha256(bytes) + ":" + sha256(alt)`, which keeps the alt correct without HTML. This is rare and logged.
- `decorative: true` means alt `""`. An image with neither `alt` nor `decorative` fails validation (V-071) on `image`, `image-box` and `testimonial`. `container.backgroundImage` needs no alt.
- At compile time the asset map supplies `{attachmentId, url}` per target connection (from `wb_assets.remoteMap`). The compiled MEDIA value is `{"url":<wp url>,"id":<attachmentId>,"size":"","alt":"","source":"library"}`.

### 5. Text safety

Three text classes:

| Class | Fields | Allowed tags | Allowed attributes |
|---|---|---|---|
| `plain` | button text, counter label/prefix/suffix, alt, map address, nav labels, document title | none: text is entity-escaped by our compiler | – |
| `inline` | heading text, icon-box/image-box title and description, accordion item title, testimonial quote/name/role, Hello copyright | `strong`, `em`, `b`, `i`, `br`, `span`, `a` | `a[href]` (scheme `https:`, `http:`, `mailto:`, `tel:`, relative, `#`); `a[target="_blank"]`, which forces `rel="noopener"` |
| `rich` | text widget `html` | inline set + `p`, `ul`, `ol`, `li`, `blockquote`, `sub`, `sup`, `s`, `u`, `h3`, `h4` | as inline |

Never allowed:
- `style`, `class`, `id`, any `on*` attribute, `data-*`, `script`, `iframe`, `img` (images are image nodes), `form`, `svg`, comments, `h1` or `h2` inside rich text (document outline belongs to heading nodes).
- `javascript:`, `data:` and `vbscript:` URLs.

Where sanitising happens:
1. **App, on write** (patch apply, AI output, DESIGN.md import, decompile). This is a deterministic HTML-parser allow-list.
   - **AI and import input:** non-allowed markup is removed, and the removal is reported in the patch result as warning `W-051`. It is never silently kept.
   - **Editor input:** non-allowed markup is rejected with `E-051`.
2. **Compiler, on compile.** The compiler asserts that every string is already clean and fails with `E-052` if not. This catches stored rows written before the sanitiser existed.
3. **Bridge, on import.** The bridge runs `wp_kses()` with the **same** allow-list (shipped in the plugin as a PHP array) and compares the result with its input. Any difference rejects the package with `E_UNSAFE_HTML`. It never mutates. Elementor's own kses runs only for users without `unfiltered_html` (verified in source at `E:core/base/document.php:812-908`), so we do not rely on it.

### 6. Validation rules

Severity: `E-` blocks save or compile; `W-` is reported and does not block. Each `V-nnn` names a rule; its error code is shown.

| Rule | Code | Check |
|---|---|---|
| V-001 | E-001 | `schemaVersion` is 1, and `kind` is in the allowed enum |
| V-002 | E-002 | Every id matches `/^[0-9a-f]{7}$/` and is unique within the project, including repeater `_id`s |
| V-003 | E-003 | Every `children` entry exists, has `parentId` equal to this node, and appears exactly once in the document |
| V-004 | E-004 | No cycles. Every node is reachable from `roots` (no orphans) |
| V-005 | E-005 | `type` is in the catalogue. `el` equals the catalogue mapping |
| V-010 | E-010 | Depth ≤ 8, children ≤ 40, nodes ≤ 1 200, document ≤ 2 MB |
| V-011 | E-011 | Only `container` and `accordion` have children. For `accordion`, children count equals `content.items.length`, and every child is a container |
| V-012 | E-012 | Roots of `page` and `section-template` are containers. Header/footer on Free has exactly one `hello-*` root |
| V-020 | E-020 | `content`, `style`, `advanced` and `responsive` keys are in the type schema. Enumerated values are in range |
| V-021 | E-021 | String lengths: plain ≤ 300, button text ≤ 80, inline ≤ 2 000, rich ≤ 20 000, URL ≤ 2 048, alt ≤ 250, cssId matches `^[a-z][a-z0-9-]{0,49}$`, each class matches `^[a-z][a-z0-9-]{0,39}$` |
| V-022 | E-022 | Repeater items: 1–50 |
| V-023 | E-023 | Numbers are finite with ≤ 4 decimals. Units are in the per-field allow-list |
| V-031 | E-031 | `responsive` uses only `tablet`, `mobile` and `hidden`, and only for keys marked R |
| V-032 | E-032 | A row container declares a mobile direction |
| V-033 | E-033 | A node is not hidden on all three devices |
| V-034 | W-034 | A tablet or mobile override equals the inherited value (pruned on compile) |
| V-041 | E-041 | Every **G** control of the node has a token or a literal. Empty is invalid |
| V-042 | E-042 | `tokens[path]` and a literal at `path` are not both present |
| V-043 | E-043 | Every token id exists in the project design system and maps to a kit item that will be pushed |
| V-044 | W-044 | Colour literal not in the palette (off-system) |
| V-045 | E-045 | Font family is in Elementor's font list (F14) |
| V-050 | E-050 | No `html` widget, no `__dynamic__`, no `custom_css`, no `_attributes` (Pro), no `custom_attributes` other than `""` in URLs |
| V-051 | E-051 / W-051 | Text matches its class allow-list (§5) |
| V-052 | E-052 | Compiler found unsanitised text |
| V-053 | E-053 | URL scheme in the allow-list. Internal links use a page reference `{pageId}`, resolved to the WP permalink at compile time |
| V-060 | E-060 | `hello-header` / `hello-footer` have no children and use only the Hello schema |
| V-061 | E-061 | `nav-menu` / `hello-*` `menuId` refers to a menu in `navigation.json` |
| V-070 | E-070 | Every `assets[path].assetId` exists, belongs to this organisation, and has a blob ≤ 4 MB |
| V-071 | E-071 | Content images have `alt` (non-empty) or `decorative: true` |
| V-072 | E-072 | Hosted video is MP4 or WebM ≤ 4 MB. Larger video must use a YouTube or Vimeo URL |
| V-080 | E-080 | `form-embed.plugin` is in {contact-form-7, wpforms, fluentform}, and `formId` is a positive integer |
| V-081 | E-081 | Capability gate: a node whose `compat.requires` contains `pro` or `plugin:x` compiles only when `/capabilities` reports it |
| V-090 | E-090 | `opaque` nodes are unchanged (their `h` equals the decompiled value). Only move and remove apply |
| V-091 | W-091 | Heading outline: exactly one `h1` per page, and no skipped levels |

### 7. Patch format (AI and editor)

```ts
interface WbPatch {
  pageId: string;
  baseRevision: number;
  origin: "editor" | "ai" | "import";
  reason?: string;                       // shown in history; ≤ 200 chars
  ops: PatchOp[];                        // 1..200, applied atomically
}
type PatchOp =
  | { op: "insert"; tempId: string; parentId: NodeId | null; index: number; node: NewNode }   // NewNode = WbNode minus id/derived fields; nested inserts reference tempIds
  | { op: "remove"; id: NodeId; expectHash: string }
  | { op: "move"; id: NodeId; parentId: NodeId | null; index: number; expectHash: string }
  | { op: "set"; id: NodeId; path: PropertyPath; value: unknown; expectHash: string }        // path into content/style/advanced/responsive
  | { op: "unset"; id: NodeId; path: PropertyPath; expectHash: string }
  | { op: "setToken"; id: NodeId; path: PropertyPath; tokenId: string | null; expectHash: string }
  | { op: "setAsset"; id: NodeId; path: PropertyPath; ref: AssetRef | null; expectHash: string }
  | { op: "replaceSubtree"; id: NodeId; nodes: NewNode[]; rootTempId: string; expectSubtreeHash: string }
  | { op: "setSettings"; value: Partial<DocumentSettings>; expectTreeHash: string };
```

Rules:
- **P1 – Preconditions.**
  - If `baseRevision` equals the current revision, apply the patch.
  - If not, apply only when **every** `expectHash` / `expectSubtreeHash` / `expectTreeHash` still matches the current value. This is a node-level rebase. Untouched concurrent edits do not conflict.
  - Otherwise return `409 {code:"E-CONFLICT", revision, hashes:{<id>:<h>}}`.
- **P2 – Ids.** New nodes carry `tempId` values. The server assigns 7-hex ids and returns `idMap: {tempId: id}` together with the new `revision` and the `h` of every changed node.
- **P3 – Validation.** All ops are applied to a copy, §6 runs on the touched subtrees and their ancestors, and any `E-` aborts the whole patch with the list of issues.
- **P4 – AI output** is parsed as JSON against this schema. Unknown op names are rejected. Text is sanitised by §5 (W-051), and AI may not set `opaque` or any derived field. AI never produces Elementor JSON; only the compiler does.
- **P5 – History.** Each accepted patch increments `revision`. A `wb_page_versions` row is written when `treeHash` changes and the last version is older than 60 s, or on approval or push (the `immutable` flag). Undo is an inverse patch computed by the server.

### 8. Full example: hero + 3-card feature row

Design-system tokens used:
- colours: `color.primary` #1B2B3A (system primary), `color.text` #3B4652 (system text), `color.accent` #E4572E (system accent), `color.background` #FFFFFF (custom `04efd9a`), `color.surface` #F6F4EF (custom `7dd9cf2`), `color.accentText` #FFFFFF (custom `ed95316`), `color.border` #E2DED6 (custom `84800b3`)
- typography: `type.h1` (custom `08d8bd9`), `type.h3` (custom `5459653`), `type.lead` (system secondary), `type.body` (system text), `type.button` (system accent)
- spacing: `space.section` = 96/64, `space.card` = 32

**Tree** (`h` values omitted; derived fields shown once on the first node only):

```json
{
  "schemaVersion": 1, "pageId": "cm4home0001", "kind": "page", "revision": 7,
  "roots": ["a1c3e50", "c4a8e21"],
  "settings": { "title": "หน้าแรก", "slug": "home", "template": "elementor_header_footer", "hideTitle": true },
  "nodes": {
    "a1c3e50": { "id": "a1c3e50", "type": "container", "el": { "elType": "container" }, "parentId": null,
      "children": ["2b7d4f1", "5e09a3c", "9f2b6d8"],
      "content": { "htmlTag": "section" },
      "style": { "contentWidth": "boxed", "direction": "column", "alignItems": "center",
        "gap": { "row": 24, "column": 24 }, "minHeight": { "value": 70, "unit": "vh" },
        "padding": { "top": 96, "right": 24, "bottom": 96, "left": 24 } },
      "advanced": {},
      "responsive": { "mobile": { "style": { "padding": { "top": 64, "right": 16, "bottom": 64, "left": 16 } } } },
      "tokens": { "style.background": "color.background" }, "assets": {},
      "compat": { "requires": ["container"], "minElementor": "3.25.0" },
      "validation": { "status": "ok", "issues": [] } },
    "2b7d4f1": { "id": "2b7d4f1", "type": "heading", "parentId": "a1c3e50", "children": [],
      "content": { "text": "เว็บไซต์ที่ลูกค้าแก้เองได้", "tag": "h1" }, "style": { "align": "center" },
      "tokens": { "style.color": "color.primary", "style.typography": "type.h1" } },
    "5e09a3c": { "id": "5e09a3c", "type": "text", "parentId": "a1c3e50", "children": [],
      "content": { "html": "<p>ออกแบบ สร้าง และส่งมอบบน Elementor ในขั้นตอนเดียว</p>" }, "style": { "align": "center" },
      "tokens": { "style.color": "color.text", "style.typography": "type.lead" } },
    "9f2b6d8": { "id": "9f2b6d8", "type": "button", "parentId": "a1c3e50", "children": [],
      "content": { "text": "ติดต่อเรา", "link": { "pageId": "cm4contact01" } },
      "style": { "align": "center", "size": "md", "radius": { "top": 8, "right": 8, "bottom": 8, "left": 8 },
        "padding": { "top": 14, "right": 28, "bottom": 14, "left": 28 } },
      "tokens": { "style.background": "color.accent", "style.textColor": "color.accentText", "style.typography": "type.button" } },
    "c4a8e21": { "id": "c4a8e21", "type": "container", "parentId": null,
      "children": ["3d0c1a4", "7f13c55", "0c6e9d2"],
      "content": { "htmlTag": "section" },
      "style": { "contentWidth": "boxed", "direction": "row", "alignItems": "stretch", "gap": { "row": 24, "column": 24 },
        "padding": { "top": 80, "right": 24, "bottom": 80, "left": 24 } },
      "responsive": { "mobile": { "style": { "direction": "column", "padding": { "top": 56, "right": 16, "bottom": 56, "left": 16 } } } } },
    "3d0c1a4": { "id": "3d0c1a4", "type": "container", "parentId": "c4a8e21", "children": ["6a9e2b0"],
      "style": { "contentWidth": "full", "direction": "column", "padding": { "top": 32, "right": 32, "bottom": 32, "left": 32 },
        "radius": { "top": 16, "right": 16, "bottom": 16, "left": 16 }, "border": { "style": "solid", "width": 1 } },
      "tokens": { "style.background": "color.surface", "style.borderColor": "color.border" } },
    "6a9e2b0": { "id": "6a9e2b0", "type": "icon-box", "parentId": "3d0c1a4", "children": [],
      "content": { "icon": { "value": "fas fa-bolt", "library": "fa-solid" }, "title": "เร็ว",
        "description": "หน้าเว็บโหลดไวบนมือถือ", "titleTag": "h3" },
      "style": { "position": "block-start", "textAlign": "start", "iconSize": { "value": 32, "unit": "px" } },
      "tokens": { "style.iconColor": "color.accent", "style.titleColor": "color.primary", "style.titleTypography": "type.h3",
        "style.descriptionColor": "color.text", "style.descriptionTypography": "type.body" } }
  }
}
```

Nodes `7f13c55`/`b28d4e1` and `0c6e9d2`/`f47a3b8` are identical to `3d0c1a4`/`6a9e2b0` except for the texts "แก้เองได้" / "แก้ใน Elementor ได้ทุกส่วน" and "ปลอดภัย" / "ไม่มีโค้ดแปลกปลอมบนเว็บ", and the icons `fas fa-pen` and `fas fa-shield-alt`. They are omitted for length; the compiled JSON below shows them in full.

**Compiled `_elementor_data`.** The link resolves to `https://example.test/contact/` through the connection's page map. Key order follows ENGINE §1 rule D3.

```json
[
 {"id":"a1c3e50","elType":"container","isInner":false,"settings":{
   "__globals__":{"background_color":"globals/colors?id=04efd9a"},
   "background_background":"classic","content_width":"boxed",
   "flex_align_items":"center","flex_direction":"column",
   "flex_gap":{"column":"24","isLinked":true,"row":"24","unit":"px"},
   "html_tag":"section",
   "min_height":{"size":70,"sizes":[],"unit":"vh"},
   "padding":{"bottom":"96","isLinked":false,"left":"24","right":"24","top":"96","unit":"px"},
   "padding_mobile":{"bottom":"64","isLinked":false,"left":"16","right":"16","top":"64","unit":"px"}},
  "elements":[
   {"id":"2b7d4f1","elType":"widget","widgetType":"heading","settings":{
     "__globals__":{"title_color":"globals/colors?id=primary","typography_typography":"globals/typography?id=08d8bd9"},
     "align":"center","header_size":"h1","title":"เว็บไซต์ที่ลูกค้าแก้เองได้"},"elements":[]},
   {"id":"5e09a3c","elType":"widget","widgetType":"text-editor","settings":{
     "__globals__":{"text_color":"globals/colors?id=text","typography_typography":"globals/typography?id=secondary"},
     "align":"center","editor":"<p>ออกแบบ สร้าง และส่งมอบบน Elementor ในขั้นตอนเดียว</p>"},"elements":[]},
   {"id":"9f2b6d8","elType":"widget","widgetType":"button","settings":{
     "__globals__":{"background_color":"globals/colors?id=accent","button_text_color":"globals/colors?id=ed95316","typography_typography":"globals/typography?id=accent"},
     "align":"center","background_background":"classic",
     "border_radius":{"bottom":"8","isLinked":true,"left":"8","right":"8","top":"8","unit":"px"},
     "link":{"custom_attributes":"","is_external":"","nofollow":"","url":"https://example.test/contact/"},
     "size":"md","text":"ติดต่อเรา",
     "text_padding":{"bottom":"14","isLinked":false,"left":"28","right":"28","top":"14","unit":"px"}},"elements":[]}
  ]},
 {"id":"c4a8e21","elType":"container","isInner":false,"settings":{
   "content_width":"boxed","flex_align_items":"stretch","flex_direction":"row","flex_direction_mobile":"column",
   "flex_gap":{"column":"24","isLinked":true,"row":"24","unit":"px"},"html_tag":"section",
   "padding":{"bottom":"80","isLinked":false,"left":"24","right":"24","top":"80","unit":"px"},
   "padding_mobile":{"bottom":"56","isLinked":false,"left":"16","right":"16","top":"56","unit":"px"}},
  "elements":[
   {"id":"3d0c1a4","elType":"container","isInner":true,"settings":{
     "__globals__":{"background_color":"globals/colors?id=7dd9cf2","border_color":"globals/colors?id=84800b3"},
     "background_background":"classic","border_border":"solid",
     "border_radius":{"bottom":"16","isLinked":true,"left":"16","right":"16","top":"16","unit":"px"},
     "border_width":{"bottom":"1","isLinked":true,"left":"1","right":"1","top":"1","unit":"px"},
     "content_width":"full","flex_direction":"column","flex_gap":{"column":"0","isLinked":true,"row":"0","unit":"px"},
     "padding":{"bottom":"32","isLinked":true,"left":"32","right":"32","top":"32","unit":"px"}},
    "elements":[
     {"id":"6a9e2b0","elType":"widget","widgetType":"icon-box","settings":{
       "__globals__":{"description_color":"globals/colors?id=text","description_typography_typography":"globals/typography?id=text","primary_color":"globals/colors?id=accent","title_color":"globals/colors?id=primary","title_typography_typography":"globals/typography?id=5459653"},
       "description_text":"หน้าเว็บโหลดไวบนมือถือ","icon_size":{"size":32,"sizes":[],"unit":"px"},
       "position":"block-start","selected_icon":{"library":"fa-solid","value":"fas fa-bolt"},
       "text_align":"start","title_size":"h3","title_text":"เร็ว"},"elements":[]}]},
   {"id":"7f13c55","elType":"container","isInner":true,"settings":{
     "__globals__":{"background_color":"globals/colors?id=7dd9cf2","border_color":"globals/colors?id=84800b3"},
     "background_background":"classic","border_border":"solid",
     "border_radius":{"bottom":"16","isLinked":true,"left":"16","right":"16","top":"16","unit":"px"},
     "border_width":{"bottom":"1","isLinked":true,"left":"1","right":"1","top":"1","unit":"px"},
     "content_width":"full","flex_direction":"column","flex_gap":{"column":"0","isLinked":true,"row":"0","unit":"px"},
     "padding":{"bottom":"32","isLinked":true,"left":"32","right":"32","top":"32","unit":"px"}},
    "elements":[
     {"id":"b28d4e1","elType":"widget","widgetType":"icon-box","settings":{
       "__globals__":{"description_color":"globals/colors?id=text","description_typography_typography":"globals/typography?id=text","primary_color":"globals/colors?id=accent","title_color":"globals/colors?id=primary","title_typography_typography":"globals/typography?id=5459653"},
       "description_text":"แก้ใน Elementor ได้ทุกส่วน","icon_size":{"size":32,"sizes":[],"unit":"px"},
       "position":"block-start","selected_icon":{"library":"fa-solid","value":"fas fa-pen"},
       "text_align":"start","title_size":"h3","title_text":"แก้เองได้"},"elements":[]}]},
   {"id":"0c6e9d2","elType":"container","isInner":true,"settings":{
     "__globals__":{"background_color":"globals/colors?id=7dd9cf2","border_color":"globals/colors?id=84800b3"},
     "background_background":"classic","border_border":"solid",
     "border_radius":{"bottom":"16","isLinked":true,"left":"16","right":"16","top":"16","unit":"px"},
     "border_width":{"bottom":"1","isLinked":true,"left":"1","right":"1","top":"1","unit":"px"},
     "content_width":"full","flex_direction":"column","flex_gap":{"column":"0","isLinked":true,"row":"0","unit":"px"},
     "padding":{"bottom":"32","isLinked":true,"left":"32","right":"32","top":"32","unit":"px"}},
    "elements":[
     {"id":"f47a3b8","elType":"widget","widgetType":"icon-box","settings":{
       "__globals__":{"description_color":"globals/colors?id=text","description_typography_typography":"globals/typography?id=text","primary_color":"globals/colors?id=accent","title_color":"globals/colors?id=primary","title_typography_typography":"globals/typography?id=5459653"},
       "description_text":"ไม่มีโค้ดแปลกปลอมบนเว็บ","icon_size":{"size":32,"sizes":[],"unit":"px"},
       "position":"block-start","selected_icon":{"library":"fa-solid","value":"fas fa-shield-alt"},
       "text_align":"start","title_size":"h3","title_text":"ปลอดภัย"},"elements":[]}]}
  ]}
]
```

The three cards share a row with no width set. Each card has `--width:100%` and `flex-shrink:1` (F6, `frontend.css:1511`), so the three shrink equally to one third minus the gaps. On mobile the row becomes a column. Equal widths on desktop are not verified; PoC-1 checks them.

The page settings that ship with this document are listed in ELEMENTOR_ENGINE_SPEC §2:
- `_elementor_page_settings` = `{"hide_title":"yes"}`
- `_wp_page_template` = `elementor_header_footer`

## Assumptions

- The Container and Nested Elements experiments are active on target sites. `/capabilities` reports them (BRIDGE_API §5). When they are off, the push is refused; we never fall back to sections and columns.
- `fa-solid` / `fa-brands` icons are available in Free (Font Awesome 5/6 bundled). The exact icon names allowed (for example `fa-shield-alt`, which is FA6) are not verified. PoC-1 checks that each catalogue icon renders, and the editor offers only verified names.
- Clients will mostly edit text and images, not restructure pages.

## Known limitations

- **Header and footer on Free** are limited to Hello's options (logo, title/tagline, menu, layout, width, colours, copyright). A designed header with CTA buttons or a top bar needs Pro. The editor shows this limit; it does not fake it with per-page header sections.
- Hover states other than button and nested-accordion colours are out of the MVP.
- Interaction effects (motion, sticky, entrance animations) are not modelled.
- Spacing tokens are compiled to literals. A client cannot re-theme spacing globally inside Elementor.
- A per-usage alt conflict duplicates the attachment.
- **Contradiction with REA_RESEARCH/FIGMA/INTEROP_SPEC.md:160**, which uses `n_` + 12 base32 characters as the node id. This document overrides it: the interchange must carry the 7-hex id. That spec needs an update.

## MVP priority

| Priority | Scope |
|---|---|
| P0 | envelope + node shape; hash rule; `container`, `heading`, `text`, `image`, `button`, `icon-box`, `spacer`; globals T1–T4; V-001…V-053, V-070/071; patch ops insert/remove/move/set/setToken/setAsset |
| P1 | `icon`, `image-box`, `icon-list`, `divider`, `accordion`, `testimonial`, `social-icons`, `hello-header`/`hello-footer`, `nav-menu`, `form-embed`; `replaceSubtree`; opaque nodes |
| P2 | `counter`, `video`, `map`; Pro header/footer documents |

## Functional acceptance tests

Each test is a Vitest unit test unless marked [WP], which means it runs against the local preview site from the PoC. None has been run yet.

| ID | Given | Expect |
|---|---|---|
| CS-1 | The §8 tree | Compiles to exactly the §8 JSON, byte for byte, twice in a row |
| CS-2 | A node with token and literal at one path | V-042 E-042 |
| CS-3 | A heading with no colour token or literal | V-041 E-041 |
| CS-4 | A row container without mobile direction | E-032 |
| CS-5 | An AI patch with `<p onclick=…>` in heading text | Applied with the attribute removed, W-051 reported |
| CS-6 | An editor patch with the same text | Rejected E-051 |
| CS-7 | Two patches on the same base revision touching different nodes | Both applied (rebase) |
| CS-8 | Same base revision, same node | Second gets 409 E-CONFLICT with current hashes |
| CS-9 | Insert with tempIds, nested | idMap returned; all ids 7-hex, unique in project |
| CS-10 | A node change | Changes its `h`, its ancestors' `sh` and `treeHash`; no sibling `h` changes |
| CS-11 | Image without alt | E-071. With `decorative:true`, compiled alt is `""` |
| CS-12 | Accordion with 3 items and 2 children | E-011 |
| CS-13 [WP] | §8 pushed to the preview site | Heading colour computes to #1B2B3A, not #6EC1E4 |
| CS-14 [WP] | Client changes kit colour `primary` in Elementor | The heading follows (globals propagate) |
| CS-15 [WP] | Kit item `7dd9cf2` deleted by hand | QA flags the card containers as unstyled (F2 detection) |
