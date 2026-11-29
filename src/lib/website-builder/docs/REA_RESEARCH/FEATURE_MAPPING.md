# Feature Mapping

Module: Website Builder. Purpose: list each feature observed or documented in the research, say which MarsOS engine or component covers it, give an MVP priority, and give the status.

## How to read this file

- "Basis" says how the feature is known. `source` means the code of the product was read (Elementor, Hello, Yoast). `captured` means a page was captured and read (Refero). `documented` means only public documentation or third-party descriptions were read, because the product UI was behind a login wall (Stitch, Figma) or a Cloudflare challenge (Lovable). No product was used live.
- Priority: P0 = needed for the first usable version. P1 = next. P2 = later. Out = not planned.
- Status values come only from the project status list and are not upgraded:
  - built: canonical tree and validator, patch engine, Elementor compiler and kit, site package builder, Bridge client (all with passing unit tests), and the Design Library (gallery, detail, apply style with new font and colour; verified locally).
  - designed: written in a spec file, no code. This includes everything marked "not built" in the status list.
  - not started: no spec beyond this row.
- The Bridge plugin P0 pushed one example page into real Elementor on a local site. That was the state when this research was written. A "built" row for compiler or bridge client means "unit tested", and not "proven on a real site". The current verified state is in CHECKLIST.md section 7: everything was measured on local WordPress Playground sites only, never on a real hosted WordPress site.
- We do not copy any product's source code, private prompts, branding or restricted assets. Product APIs are not used at runtime.
- Engine names: AI = `AI_DESIGN_ENGINE_SPEC.md`, VE = `VISUAL_EDITOR_ENGINE_SPEC.md`, DM = `DESIGN_MD_SPEC.md`, CS = `COMPONENT_SCHEMA.md`, EE = `ELEMENTOR_ENGINE_SPEC.md`.

## 1. Google Stitch

Research: `GOOGLE_STITCH/OBSERVED_BEHAVIOR.md`, `WORKFLOW_SPEC.md`, `FEATURE_SPEC.md`, `INTEROP_SPEC.md`. Basis: documented.

| Feature | MarsOS engine or component | Priority | Status |
|---|---|---|---|
| Generate a screen from a text prompt | AI: design_variant, page_generation | P1 | designed |
| Several variants of one screen (count 1 to 5) | AI: up to 3 variants A/B/C, `wb_design_variants` | P1 | designed |
| Creative range (REFINE, EXPLORE, REIMAGINE) | AI: "more like this" request, variant controls | P2 | designed |
| Aspects that may change (layout, colour scheme, images, font, text) | AI: variant controls, restricted patch scope | P2 | designed |
| Edit a screen with a text instruction | AI: ai_edit through patch path | P1 | designed |
| Clarification question before generating | AI: FAILED(needs_input) state | P1 | designed |
| Project DESIGN.md export | DM: project DESIGN.md from design system | P1 | designed |
| Project DESIGN.md import | DM: Google dialect reader plus token diff | P1 | designed |
| Design system derived from a reference | AI: reference_analysis, design_md_analysis | P1 | designed |
| Long jobs (300 s SDK timeout) | AI: background jobs with progress, cancel, retry | P0 | designed |
| Export code (HTML) | Not used. Product emits canonical tree, not HTML | Out | not started |
| Export screenshots | VE hand-off: preview PNGs in outbound zip | P2 | designed |
| Paste to Figma | Not an import path (INTEROP_SPEC) | Out | not started |
| Zip for hand-off (DESIGN.md, brief, PNG, HTML, manifest) | VE hand-off: outbound zip builder | P2 | designed |
| HTML back into the project | VE hand-off: sanitise, heuristic map, proposed patch | P2 | designed |
| Runtime SDK or API call | Not used. No import of the Stitch SDK | Out | not started |

## 2. Figma

Research: `FIGMA/OBSERVED_BEHAVIOR.md`, `EDITOR_SPEC.md`, `STATE_MODEL.md`, `INTEROP_SPEC.md`. Basis: documented.

| Feature | MarsOS engine or component | Priority | Status |
|---|---|---|---|
| Canvas with zoom and pan | VE: canvas, ViewportState | P0 | designed |
| Click to select, deeper click for nested | VE: selection (deepest node) | P0 | designed |
| Keyboard navigation of selection | VE: Enter, Shift+Enter, Tab, Esc | P1 | designed |
| Multi-select with Shift | VE: multi-select | P1 | designed |
| Layers panel as tree | VE: layers panel | P0 | designed |
| Drag to reorder or re-parent | VE: layers drag, `move` op | P0 | designed |
| Rename layer | VE: label in editor metadata | P2 | designed |
| Hide layer and lock layer | VE: view state only | P2 | designed |
| Properties panel | VE: Content, Style, Advanced tabs from catalogue | P0 | designed |
| Auto layout (direction, gap, padding) | CS: container fields direction, gap, padding | P0 | built |
| Constraints and absolute position | Rejected. V-rules forbid absolute position | Out | not started |
| Frames per breakpoint | VE: desktop 1440, tablet 768, mobile 390 | P0 | designed |
| Responsive overrides | CS: `responsive.tablet`, `responsive.mobile`, `hidden` | P0 | built |
| Styles and variables | CS tokens, DM design system | P0 | built |
| Undo and redo | VE: history of patch and inverse patch | P0 | designed |
| Version history | VE: versions, checkpoints | P1 | designed |
| Autosave | VE: autosave with debounce | P0 | designed |
| Multiplayer editing | Not planned. Conflict protection only | Out | not started |
| Comments | Client preview and approval (separate feature) | P2 | designed |
| Export for development | EE: compiler and Elementor push | P0 | built |
| Plugin that exchanges data | VE hand-off: `marsos.figma-exchange` v1 and `marsos.figma-edits` v1 | P2 | designed |
| REST API read | VE hand-off: T3, read-only, optional | P2 | designed |
| Vectors, masks, blur, rotation | Rejected on import | Out | not started |

## 3. Elementor

Research: `ELEMENTOR/WIDGET_MAPPING.md`, `RESPONSIVE_SPEC.md`, `IMPORT_EXPORT_SPEC.md`, plus `ELEMENTOR_ENGINE_SPEC.md`. Basis: source (Free 4.4.2, Hello 3.5.2). Pro behaviour is public-documentation only. Compatibility detail is in `COMPATIBILITY_MATRIX.md`.

| Feature | MarsOS engine or component | Priority | Status |
|---|---|---|---|
| Flex container | CS: `container` type, EE compiler | P0 | built |
| Heading widget | CS: `heading` type | P0 | built |
| Text editor widget | CS: `text` type | P0 | built |
| Image widget | CS: `image` type, asset ref | P0 | built |
| Button widget | CS: `button` type | P0 | built |
| Icon box widget | CS: `icon-box` type | P0 | built |
| Spacer widget | CS: `spacer` type | P0 | built |
| Divider, icon, image box, icon list | CS section 3.1 (not in catalogue file) | P1 | designed |
| Accordion and nested accordion | CS section 3.1 | P1 | designed |
| Testimonial, counter, video, maps, social icons | CS section 3.1 | P2 | designed |
| Shortcode widget (forms from a form plugin) | CS section 3.1, EE | P1 | designed |
| Navigation menu widget | Pro only. Free has none | P2 | designed |
| Form widget | Pro only. Use shortcode widget | P2 | designed |
| Global colours and typography (kit) | EE: `compileKit`, DM mapping | P0 | built |
| Kit merge on a real site | Bridge: `Kit::save` | P0 | designed |
| Per-device settings (`_tablet`, `_mobile`) | EE: responsive compile | P0 | built |
| Hide on device (`hide_<device>`) | EE: `responsive.hidden` | P0 | built |
| Page settings, template (header/footer, canvas) | EE: page meta writes | P0 | built |
| Page save and CSS regeneration | Bridge: `Document::save` | P0 | designed |
| Header and footer without Pro | EE: Hello kit keys `hello_header_*`, `hello_footer_*` | P1 | designed |
| Theme Builder header and footer | Pro only | P2 | designed |
| Menus | EE: navigation.json to WP menu, Hello menu-1 and menu-2 | P1 | designed |
| Silent drop of unknown widgets | Validator refuses unknown types first | P0 | built |
| Bundled icon library (Font Awesome 5.15.3) | CS: `isBundledIcon`, validator | P0 | built |
| Custom CSS and HTML widget | Forbidden by V-050 | Out | not started |
| Dynamic tags | Forbidden by V-050 | Out | not started |
| Template import and export JSON | Site package builder | P0 | built |
| Draft preview | EE: draft renderer (non-authoritative) | P0 | built |
| Authoritative preview | Real Elementor on preview WP site | P0 | designed |
| Decompile existing page | EE: decompile, `opaque` area, V-090 | P1 | designed |
| Rollback and disconnect | Bridge routes (not built) | P1 | designed |

## 4. Lovable

Research: `LOVABLE/AI_WORKFLOW_SPEC.md`. Basis: documented (Cloudflare challenge blocked observation).

| Feature | MarsOS engine or component | Priority | Status |
|---|---|---|---|
| Chat, Plan and Build modes | AI: brief approval then generation stages | P1 | designed |
| Plan card with Approve and Skip | AI: BRIEF_DRAFT to BRIEF_APPROVED | P0 | designed |
| Activity cards during a run | AI: progress events per stage and page | P1 | designed |
| Stop keeps work and still charges | AI: cancel keeps accepted pages, cost stays logged | P0 | designed |
| Queued messages at stage boundaries | AI: message queue | P2 | designed |
| "Try to fix" on a failed step | AI: retry of failed tasks, repair call | P0 | designed |
| Select an element to attach context | VE and AI: selection as chat context | P2 | designed |
| Inline text edit with no AI call | VE: Content tab edit, patch with origin editor | P0 | designed |
| A version per edit | VE: revision per patch, checkpoints | P1 | designed |
| Revert creates a new version | VE: restore creates a new revision | P1 | designed |
| Layered instructions (up to 10,000 characters) | AI: company knowledge and project instructions | P2 | designed |
| Generated code project (React) | Not used. Output is canonical tree only | Out | not started |
| Hosting and publish | Not used. Push goes to the client's WordPress | Out | not started |
| Visual edits in the live app | VE: canvas edits | P0 | designed |

## 5. Refero DESIGN.md

Research: `DESIGN_MD_SPEC.md`, capture evidence ev_bb87549e, ev_7d6d823c, ev_e45f8be6. Basis: captured. Module-level handling is in `../DESIGN_MD_SPEC.md`.

| Feature | MarsOS engine or component | Priority | Status |
|---|---|---|---|
| One DESIGN.md per style, with style id | `wb_design_library`: source "refero", externalId | P0 | built |
| Style name, website URL, Refero URL | Library columns name, website URL, referenceUrl | P0 | built |
| Theme (light, dark, mixed) | Parser and `theme` column | P0 | built |
| Colour table (name, value, token, role) | `parseDesignMd` colours, `sanitizeCssColor` | P0 | built |
| Font families with weights and roles | `parseDesignMd` fonts, `sanitizeFontFamily` | P0 | built |
| Type scale table | `parseDesignMd` typeScale | P0 | built |
| Spacing and radius tables | `parseDesignMd` spacing, radius | P0 | built |
| Density and layout gaps | `parseDesignMd` density, gaps | P1 | built |
| Preview colours for gallery cards | `buildPreview` | P0 | built |
| Gallery and detail pages | Design Library UI | P0 | built |
| Apply style with a new font and colour | `applyDesignToProject`, `sanitizeOverrides` | P0 | built |
| Project design system | `wb_design_systems` | P0 | built |
| Tokens to Elementor kit | `compileKit` | P0 | built |
| Original Markdown kept intact | `contentSha256` plus stored text | P0 | built |
| Local-only batch import of the ZIP | `scripts/wb-import-design-md.ts` | P0 | built |
| Not redistributed, not in git, not a corpus | DM section 3.2, rule | P0 | built |
| Google YAML dialect | Second reader in DM (not built) | P1 | designed |
| Generate the project's own DESIGN.md with AI | AI: design_generation | P1 | designed |
| Shadow and gradient tokens | DM: later token kinds | P2 | designed |

## 6. Counts and gaps

- Rows marked built are limited to the tree, validator, patch engine, compiler and kit, site package builder, bridge client and Design Library. All have unit tests, except that the library UI was verified by hand, locally.
- Every AI Design Engine, Visual Editor, hand-over, Figma and Stitch hand-off, client approval and Visual QA row is designed only.
- The rows for Elementor Pro features are based on public documentation, because no Pro source was studied.
- Rows without research support (for example the 3-variant limit and the editor timings) are in the Assumptions section of the relevant spec, not here.
- Contradictions between research files, to settle in review: Figma `n_` ids against the 7-hex id rule; Stitch's "flagged HTML widget" fallback against V-050; draft widths 1280/1024/390 against the 1440/768/390 of the editor spec; legacy `accordion` against `nested-accordion` in `COMPONENT_SCHEMA.md`; a snapshot `PUT /documents/:id` in the research against the patch protocol.
