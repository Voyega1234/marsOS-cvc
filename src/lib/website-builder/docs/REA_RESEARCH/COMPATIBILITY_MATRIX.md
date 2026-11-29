# Compatibility Matrix

Module: Website Builder. Purpose: show, for each canonical component and each supporting feature, what works on the target stack, what needs Elementor Pro, how it behaves on tablet and mobile, and whether it can be edited in Elementor itself after hand-over.

## Target stack

| Item | Version | How it was checked |
|---|---|---|
| Elementor Free | 4.4.2 | Source read (`E:` paths in `COMPONENT_SCHEMA.md`). Not run on a real site except one example page from the bridge P0. |
| Hello Elementor theme | 3.5.2 | Source read (`H:` paths in `ELEMENTOR_ENGINE_SPEC.md`). |
| Yoast SEO | 28.9 | Source read (`WPSEO_Meta`, REST registration). |
| WordPress | 7.1.5 | This is the requested target. The research files did not verify WordPress itself, and no WordPress core source was available. Treat every WordPress core statement as "not verified". |

Elementor Pro is not in the target stack. Pro statements come from public documentation, since no Pro source was studied, and are marked "docs only".

## How to read the matrix

- "Free?" means the feature works on Elementor Free 4.4.2 per the source reading. "Pro?" means it needs Elementor Pro.
- "Responsive" is the canonical model: desktop base, tablet at 1024 px and below (`_tablet`), mobile at 767 px and below (`_mobile`), plus hide per device. "R" in `COMPONENT_SCHEMA.md` marks the fields that may differ per device.
- "Native edit" means a person can open the pushed page in the Elementor editor and change it with the normal controls. For the P0 widgets this follows from the compiler writing only standard controls of standard widgets. It has not been confirmed in the Elementor editor on a real site, because the Proof of Concept has not passed.
- Status facts: the tree, validator, patch engine, compiler and kit are built with unit tests. The Bridge P0 pushed one example page. That was the state when this research was written. Since then Yoast writing and the rollback and disconnect routes were built and tested on local Playground sites; navigation and header/footer are still not applied by the Bridge. The current verified state is in CHECKLIST.md section 7: everything was measured on local WordPress Playground sites only, never on a real hosted WordPress site.
- Tier: `catalogue.ts` holds seven types, all tier P0. The other types are designed in `COMPONENT_SCHEMA.md` section 3.1 and are not in `catalogue.ts` yet, so they have no tier in code. The tiers shown for them are proposals from `FEATURE_MAPPING.md`.

## 1. Canonical components

| Canonical type | Tier | Elementor widget | Free? | Pro? | Responsive | Native edit after hand-over | Notes |
|---|---|---|---|---|---|---|---|
| `container` | P0 (in catalogue.ts) | `container` (flex container) | Yes (Container is active) | No | Direction, justify, align, gap, wrap, padding, min height: R. Row needs a mobile direction (V-032) | Yes, expected | `htmlTag` limited to div, section, header, footer, main, article, aside, nav. Depth 8, 40 children, 1200 nodes per document. `position` accepts only empty (no absolute or fixed). |
| `heading` | P0 | `heading` | Yes | No | align and typography: R | Yes, expected | `tag` h1 to h6, p, div, span. Colour and typography are G controls, so a token or literal is required (V-041). Inline markup limited. |
| `text` | P0 | `text-editor` | Yes | No | align and typography: R | Yes, expected | Rich HTML is cleaned to a safe subset. `linkColor` is literal. |
| `image` | P0 | `image` | Yes | No | align, width, fit: R | Yes, expected | Needs an asset. Alt text is read from the attachment by Elementor, and V-071 requires alt or decorative. `align` rejects `justify`. |
| `button` | P0 | `button` | Yes | No | align and typography: R | Yes, expected | The compiler maps start and end to left and right. Icon must be from the bundled Font Awesome 5.15.3 set. |
| `icon-box` | P0 | `icon-box` | Yes | No | position, icon size, spacing: R | Yes, expected | Icon from the bundled set. Title tag defaults to h3. |
| `spacer` | P0 | `spacer` | Yes | No | height: R | Yes, expected | Default height 20 px. |
| `icon` | Not in catalogue.ts | `icon` | Yes | No | align, size: R | Expected | Designed only. |
| `image-box` | Not in catalogue.ts | `image-box` | Yes | No | position: R | Expected | `image_size` is a width slider in Elementor. Designed only. |
| `icon-list` | Not in catalogue.ts | `icon-list` | Yes | No | See `COMPONENT_SCHEMA.md` 3.1 | Expected | Repeater items. Designed only. |
| `divider` | Not in catalogue.ts | `divider` | Yes | No | width: R | Expected | Alignment mapping not verified. Designed only. |
| `accordion` | Not in catalogue.ts | `nested-accordion` (Container and Nested Elements) | Yes | No | See `COMPONENT_SCHEMA.md` 3.1 | Expected | Each item body is a child container. FAQ schema is a switch. Legacy `accordion` also exists in Elementor, and the research prefers it as the safer choice. The two documents differ and must be settled. |
| `testimonial` | Not in catalogue.ts | `testimonial` | Yes | No | Alignment mapped | Expected | Designed only. |
| `counter` | Not in catalogue.ts | `counter` | Yes | No | See schema | Expected | Designed only. |
| `video` | Not in catalogue.ts | `video` | Yes | No | See schema | Expected | YouTube, Vimeo or hosted. Designed only. |
| `map` | Not in catalogue.ts | `google_maps` | Yes (iframe, no key) | No | height: R | Expected | Designed only. |
| `social-icons` | Not in catalogue.ts | `social-icons` | Yes | No | align mapped to left/right | Expected | Uses the Font Awesome brands set. Designed only. |
| `form-embed` | Not in catalogue.ts | `shortcode` | Yes | No | None | Expected | Generates a shortcode for Contact Form 7, WPForms or Fluent Forms. The form plugin must be installed. Free has no form widget. |
| `nav-menu` | Not in catalogue.ts | `wp-widget-nav_menu` (WordPress core widget) | Not verified | No | Inherits theme CSS | Not verified | Marked "not verified (PoC-12)". See the navigation row below. |
| `hello-header`, `hello-footer` | Not in catalogue.ts | None. Kit settings of Hello | Yes, with Hello | No | Hello keys | Through the kit and Hello options | See the header and footer row below. |
| `opaque` | Not a type to author | Any existing widget | Any | Any | Kept as is | Yes (it is the client's own) | Stored byte for byte, never edited (V-090). |

## 2. Features that are not components

| Feature | Free? | Pro? | Responsive | Native edit after hand-over | Notes |
|---|---|---|---|---|---|
| Kit globals: system colours | Yes. System colours primary, secondary, text, accent are overwritten with brand values | No | Not applicable | Yes, in Site Settings, expected | Delta is built (`compileKit`). Merged by `Kit::save` in the bridge. A real merge has not passed the Proof of Concept. A dangling global gives no CSS (F2). |
| Kit globals: custom colours | Yes | No | Not applicable | Yes, expected | Ids are the first 7 hex characters of sha256 of "marsos:kind:role". Title is "MarsOS - role". Items of the client with other ids are never touched. |
| Kit globals: system and custom typography | Yes | No | Tablet and mobile sizes are written in the item | Yes, expected | A typography override on a node compiles unlinked. Thai fonts are in the Elementor font list. |
| Spacing and radius tokens | Yes | No | Per node | Yes, but as plain values | Compiled to literal values on the node. No kit global exists, so changing the kit does not change them. |
| Header and footer | Limited. Hello theme keys `hello_header_*` and `hello_footer_*` only | Theme Builder (docs only) gives a full header and footer | Hello keys | Hello options only on Free | Without Elementor Pro, header and footer are limited to what Hello offers: logo, title, tagline, menu, layout, width, copyright. Built as a compile step (`compileKit` leaves Hello keys to a later step: "Hello header/footer keys are P1"). Not built in the bridge. |
| Navigation menus | Partly | Pro nav-menu widget (docs only) | Theme CSS | WordPress Menus screen | Free 4.4.2 has no nav-menu widget. Plan: `navigation.json` becomes a WordPress menu, assigned to Hello menu-1 or menu-2. Not built. The core-widget route is not verified. |
| Forms | Through a form plugin and the shortcode widget | Pro form widget (docs only) | None | Plugin's editor | Free has no form widget. |
| Yoast SEO title and description | Yes (Yoast is separate) | No | Not applicable | In the Yoast panel | Write through `WPSEO_Meta::set_value`. Yoast's REST registers only three keys, and only for posts, so the REST path is not enough for pages. Not built. |
| Icons | Free ships Font Awesome 5.15.3 (solid 1002, regular 152, brands 462 names) | No | Not applicable | Yes | Names from newer Font Awesome sets draw nothing in Free. The validator rejects them (`isBundledIcon`). |
| Header/footer template choice per page | Yes | No | Not applicable | Yes | `elementor_header_footer` or `elementor_canvas` page template. Page meta writes are built in the compiler. |
| Page CSS regeneration | Yes | No | Not applicable | Not applicable | `Document::save` in the bridge. Unproven on a real site. |
| Unknown widgets in pushed data | Dropped silently by Elementor | Same | Not applicable | Not applicable | The validator must refuse unknown types before a push (E_ELEMENT_DROPPED). |
| `html` widget, dynamic tags, custom CSS | Technically present | Dynamic tags need Pro | Not applicable | Not applicable | Forbidden by V-050. No fallback to the `html` widget. |

## 3. What a Figma or Stitch round trip preserves

Both exchanges are file based and documented only. They have not been tested against a live Figma or Stitch account. The final push to WordPress is always from MarsOS.

| Property | Figma round trip | Stitch round trip |
|---|---|---|
| Node ids | Kept in `sharedPluginData` "marsos" with the hash. Unverified for duplicated nodes. | Static HTML may carry `data-marsos-id`. Survival unverified. |
| Structure and order | Kept. | Heuristic from HTML, reviewed by a person. |
| Text content | Kept. | Kept by HTML mapping. |
| Colours that map to tokens | Kept. | Kept through DESIGN.md. |
| Font family and size | Kept if Figma has the font. Thai fonts unverified. | Kept through DESIGN.md. |
| Spacing, direction, gap | Kept from auto layout. | Partly, from HTML and CSS. |
| Tablet and mobile | Approximated with three sibling frames. No true responsive rules. | Lost. |
| Absolute position, rotation, vectors, masks, blur, grid, constraints | Rejected on import. | Not applicable. |
| Units other than px, boxed width | Lost. | Lost. |
| HTML tags, links, alt text, css classes | Lost. | Partly, from HTML. Needs review. |
| Hover and interaction | Lost. | Lost. |
| Shadow tokens | Not tracked. | Lost. |
| Elementor widget types and kit ids | Rebuilt from the tree, not from Figma. | Lost. |
| Dynamic tags, forms, SEO fields | Not carried. | Lost. |
| Images | By asset id. | Screenshots are reference only. |

## 4. Open items that block a "yes" in this matrix

- The Proof of Concept items PoC-1 to PoC-14 were run only on local Playground sites (CHECKLIST.md). Nobody has opened a pushed page in the Elementor editor on a real site and recorded the result, so every "expected" cell in the Native edit column stays expected.
- `is_external` value, the way the Elementor editor stores linked globals, the body background keys of the kit, the core nav-menu widget key, and Pro Theme Builder conditions are listed as "not verified" in the specs.
- The research and the schema disagree on accordion (legacy against nested). One must be chosen before the catalogue gets an entry.
- WordPress 7.1.5 is not checked. A first real test should record the actual WordPress, Elementor, Hello and Yoast versions.
- Pro rows (Theme Builder, nav-menu widget, form widget) come from public documentation only. Do not promise them to a client without testing on a licensed site.

## 5. Alignment vocabulary per widget

The canonical tree stores `start`, `center`, `end` and `justify`. The compiler maps them to the value each Elementor widget accepts. Source: `COMPONENT_SCHEMA.md` section 3, all read in source and not run.

| Widget | Elementor values | Mapping | Matters for |
|---|---|---|---|
| heading, text-editor | start, center, end, justify | identity | Native edit shows the same choice |
| image, icon, testimonial | start, center, end | identity, and `justify` is rejected for image | A `justify` value from Figma or Stitch must be refused |
| icon-box, image-box | start, center, end, justify | identity | none |
| button | left, center, right, justify | start to left, end to right | Reverse mapping when decompiling a page |
| social-icons | left, center, right | start to left, end to right | Same |
| container justify and align | flex-start, center, flex-end and others | start to flex-start, end to flex-end | Row and column directions |

## 6. Breakpoints and device behaviour

- Elementor breakpoints used by the compiler are fixed: tablet at 1024 px and below, mobile at 767 px and below. Custom or extra breakpoints a client has enabled are not written by the kit delta (`viewport_*` and `active_breakpoints` are never written).
- Per-device values go to the `_tablet` and `_mobile` variants of each setting. Hide on a device compiles to `hide_<device>` with the value `hidden-<device>`.
- A row container must give a mobile direction (V-032). Without it a row would stay a row on a phone.
- The editor canvas modes (desktop 1440, tablet 768, mobile 390) are view widths. They do not change what is compiled.
- A real device check of the pushed page is part of Visual QA, which is not built.

## 7. Checks to run on a real test site

These are the checks that would turn "expected" and "not verified" cells into facts. None has been run for this document.

1. Record the real versions of WordPress, Elementor, Hello and Yoast on the preview site and compare them with the target table.
2. Push the seven P0 types on one page. Open the page in the Elementor editor. For each type, change one control by hand and save. Record any control that is missing or locked.
3. Push a kit delta. Open Site Settings. Confirm the four system colours and the four system typography items. Confirm that a client-added custom colour is still there.
4. Push a page whose heading uses a token, and confirm the CSS uses the kit global. Then remove the global and confirm the failure is reported (F2).
5. Push a page with a mobile hide and a tablet override. Check at 1024, 767 and 390 px.
6. Push an icon from a newer Font Awesome set directly to the bridge and confirm it draws nothing. Confirm the validator rejects it first.
7. Push a page with a widget type that does not exist and confirm Elementor drops it silently. Confirm the validator catches it first.
8. Write a Yoast title and description through `WPSEO_Meta::set_value` for a page, then read them back in the Yoast panel and in the page source.
9. Set Hello header and footer keys, and check the result on the front end.
10. Create a WordPress menu from `navigation.json` and assign it to Hello menu-1.
11. Check that the shortcode widget renders a Contact Form 7 form.
12. Run a rollback and a disconnect route (not built) and confirm that the client's own content is untouched.

## 8. Limits that apply to every row

- Per document: depth 8, 40 children per node, 1200 nodes, 2 MB, 200 KB of opaque data.
- Per node: at most 5 CSS classes, and an `opaque` node is never edited.
- Per patch: 1 to 200 ops, applied atomically.
- Minimum Elementor version written into every node: 3.25.0, and the target 4.4.2 is above it.
- Text safety: plain text is escaped, inline and rich text keep a short allowed tag list, links accept only https, http, mailto, tel, relative paths and anchors.
- Arbitrary CSS, scripts, `html` widgets and dynamic tags are never produced.
