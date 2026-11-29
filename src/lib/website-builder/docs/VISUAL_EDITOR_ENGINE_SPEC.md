# MarsOS Visual Editor Engine

Module: Website Builder. Status of this document: design specification written before the build. The editor exists (`src/components/website-builder/editor/`); where a section differs from the code, the code is the truth.

Research basis: Figma editor behaviour as captured in `docs/REA_RESEARCH/FIGMA/` and the Stitch hand-off notes in `docs/REA_RESEARCH/GOOGLE_STITCH/`. Companion documents: `COMPONENT_SCHEMA.md`, `ELEMENTOR_ENGINE_SPEC.md`, `AI_DESIGN_ENGINE_SPEC.md`, `DESIGN_MD_SPEC.md`.

## Status (verbatim from the project status list)

- Built, and covered by the unit and integration tests that passed on 2026-11-29 (local machine only): canonical tree and validator, patch engine, Elementor compiler and kit, site package builder, Bridge client, AI Design Engine routes (company analysis, design direction, variants, copy, SEO, critique, chat edit) with AI Cost logging, full-site generation, the Visual Editor, client preview and approval, Visual QA (`scripts/wb-visual-qa.mjs`, `qa-server.ts`, `qa-logic.ts`, the `qa` API routes and the QA panel on the push screen), the hand-over flow, and the file-based Figma/Stitch hand-off. The Design Library is built and verified locally.
- The Bridge plugin 0.2.0 has the rollback and disconnect routes and Yoast writing. Navigation, header/footer and Pro templates are not built in the plugin. The end-to-end run on three local WordPress Playground sites passed 12 / 12 steps (CHECKLIST.md); nothing was run on a real hosted WordPress.
- Not tested anywhere: other Elementor or theme versions, real Figma or Google Stitch export files, real paid AI calls. No paid AI call has been made. The Figma plugin source exists (`interop/figma/plugin/`) but has never been run inside the real Figma application.

The sections below were written as a plan and have not all been re-checked against the code.

## 1. Observed behavior

No live Figma editor was observed. The capture reached a login wall (evidence ev_83e6fce0, file `REA_RESEARCH/FIGMA/OBSERVED_BEHAVIOR.md`). What the research files record is documented Figma behaviour, in these areas:

- Selection model: a click selects an object, nested objects need a deeper click or a double click, Shift adds to a selection, and the selection shows handles. Source: `FIGMA/EDITOR_SPEC.md`, `FIGMA/OBSERVED_BEHAVIOR.md`.
- Layers panel: a tree that mirrors the object hierarchy, with rename, hide, lock, and drag to reorder or re-parent. Source: `FIGMA/EDITOR_SPEC.md`.
- Properties panel: values shown for the current selection, grouped into sections. Source: `FIGMA/EDITOR_SPEC.md`.
- Auto layout: a frame lays out its children in a direction with a gap and padding. This is the closest Figma concept to an Elementor flex container. Source: `FIGMA/EDITOR_SPEC.md`.
- Three-state editor model (document, selection, viewport) with history as a separate stack. Source: `FIGMA/STATE_MODEL.md`.

Anything about timings, zoom limits, step grouping or autosave in this document is our decision, not a Figma fact. They are marked DECISION below.

## 2. Verified technical facts

From this repository, not from Figma.

- Document shape: flat `nodes` map, 7-hex ids, `roots`, `revision`, `treeHash`. Each node has `content`, `style`, `advanced`, `responsive`, `tokens`, `assets`, `compat`, `validation`, a hash `h`, and an `opaque` area for unknown Elementor data. Source: `COMPONENT_SCHEMA.md` section 1.
- Responsive model: desktop is the base. Tablet overrides apply at 1024 px and below and mobile overrides at 767 px and below, as `responsive.tablet` and `responsive.mobile`. A node can be hidden per device with `responsive.hidden`, which compiles to `hide_<device>`. Rule V-032 requires that a row container has a mobile direction. The Elementor breakpoints are fixed. Source: `COMPONENT_SCHEMA.md` section 2, `ELEMENTOR_ENGINE_SPEC.md`.
- Patch protocol: ops `insert`, `remove`, `move`, `set`, `unset`, `setToken`, `setAsset`, up to 200 per patch, atomic. A patch names `baseRevision`. Each op that targets an existing node carries `expectHash`. Source: `tree/patch-types.ts`.
- Conflict handling: a stale `baseRevision` is accepted only if every `expectHash` still matches. Otherwise HTTP 409 `E-CONFLICT` with the current hashes and the missing ids. Validation errors give HTTP 422 `E-INVALID`. Op-level problems have codes `E-PATCH-SHAPE`, `E-PATCH-OP`, `E-PATCH-TARGET`, `E-PATCH-REVISION`, `E-PATCH-PAGE`, `E-PATCH-ORIGIN`, `E-PATCH-INDEX` and `E-PATCH-ID`.
- Patch result: `idMap` (tempId to new id), `changed`, `removed`, `hashes`, `issues`. Editor patches reject unsafe markup with `E-051`.
- The catalogue file has seven component types (container, heading, text, image, button, icon-box, spacer). The properties panel can only offer fields that exist in the catalogue tables (`tree/catalogue.ts`), and it must be generated from those tables, not written by hand per type.
- Hashes are computed on the server only. The browser sends `expectHash` values that it received from the server.
- Elementor facts that the editor must respect: button and social-icons use `left`/`right` alignment names where the canonical tree uses `start`/`end`; `image-box` `image_size` is a width slider; alt text is read from the attachment; unknown widgets are dropped silently. The compiler handles the mapping, so the editor works only with canonical values.
- A save request body is limited to 4.5 MB on the host. Images must therefore be referenced by `assetId`, and no inline base64 may be sent (project memory: Article Lab body limit).
- The draft renderer is explicitly non-authoritative (`ELEMENTOR_ENGINE_SPEC.md`). The preview renderer (`render/document.ts`, `render/page.ts`) mirrors Elementor's own markup and container CSS; its structure and its local measurements are in `ELEMENTOR_ENGINE_SPEC.md` section 6a.

## 3. Proposed internal implementation

### 3.1 Authority of the canvas

The editor canvas is an approximation. It is drawn from the canonical tree by the draft renderer and by the design tokens. The authoritative preview is real Elementor on the preview WordPress site, reached through the bridge. The editor shows a banner or badge for this and offers an "Open real preview" action. A difference between canvas and real preview is a bug in the draft renderer and never a reason to change the tree.

### 3.2 Layout of the screen

- Left: layers panel (tree of node ids, type icon, label from the node's text if any).
- Centre: canvas, with a device switch.
- Right: properties panel for the selection.
- Top bar: page name, device switch, undo, redo, save state, versions, preview, push.

### 3.3 Canvas and selection

- A click selects the deepest node under the pointer (DECISION). Enter selects the first child, Shift+Enter selects the parent, Tab and Shift+Tab move between siblings, Esc clears the selection.
- Shift-click adds to or removes from the selection. Multi-selection allows move, remove, and setting common style values.
- Zoom 25 to 400 percent (DECISION). Zoom is view state and is never stored in the document.
- A selected node shows a box outline and a type label. Hidden-on-device nodes appear dimmed in that mode, and are shown normally in the others.

### 3.4 Layers panel

- Shows the `roots` order and every node's `children` order.
- Drag moves a node. Drop targets are checked against the catalogue (`children: "none"` types cannot receive drops, the limit of 40 children, depth 8, 1200 nodes). An invalid target shows a no-drop cursor and sends nothing.
- A drop becomes a `move` op with the target `parentId` and `index`. The index is the position after the node leaves its old place, as the engine defines it.
- Rename sets a label field. It is not a canonical property today and is kept in editor metadata (assumption, see section 4).
- Hide-in-editor and lock-in-editor are view state, not document state.

### 3.5 Properties panel (Content, Style, Advanced)

Three tabs map to the three node sections.

- Content: fields of `node.content` from `fieldTable(entry, "content")`. Examples: heading text and tag, button text and link, image asset and size.
- Style: fields of `node.style`. Colour and typography fields offer the project tokens first (a `setToken` op) and a literal second (a `set` op, which clears the token at that path).
- Advanced: fields of `node.advanced` (margin, padding, width, css id, css classes, z-index, position). The catalogue's `advancedOmit` is honoured. Fields marked G need a token or a literal (V-041), so the panel marks an empty G field as an error.
- Each field shows whether it has a responsive override in the current device mode. A field marked R can be changed per device.
- The panel never writes HTML. A `text` field with class `rich` accepts a limited rich-text subset that the text-safety rules allow (`COMPONENT_SCHEMA.md` section 5).

### 3.6 Responsive modes

Three modes with fixed canvas widths: desktop 1440 px, tablet 768 px, mobile 390 px.

- In desktop mode, edits write the base value (`style.*`).
- In tablet or mobile mode, edits to R fields write `responsive.tablet.*` or `responsive.mobile.*`. A "reset to inherited" action is an `unset` on that path.
- Elementor applies tablet overrides at 1024 px and below, and mobile at 767 px and below. The 768 px canvas for "tablet" is a view width inside that range and the 390 px canvas is inside the mobile range. The research files used other widths for the draft iframe (1280/1024/390 in the Figma and Stitch notes, 1440/1024/375 in the engine spec). The widths given here follow the product request and the difference is a known inconsistency to settle in review.
- Hiding a node for a device is `responsive.hidden`.

### 3.7 State model

Three states, kept apart:

1. `DocumentState`: the validated `WbDocument` with its `revision`, plus the pending patch queue. Only this state is saved.
2. `SelectionState` (view): selected ids, focus, hover, and the open properties tab.
3. `ViewportState` (view): device mode, zoom, scroll, panel sizes.

The Figma research record the same three-way split (`FIGMA/STATE_MODEL.md`). The names are ours.

### 3.8 Edit flow and history

- Every edit becomes a `WbPatch` with `origin: "editor"`, built by the client from user intent. The client sends it to the server with `baseRevision` and `expectHash` values.
- The server applies it with the patch engine, and returns `idMap`, `changed`, `removed`, `hashes` and `issues`. The client then updates its copy. The client never invents hashes or ids.
- History is a stack of pairs: `{ patch, inversePatch }`. The inverse is computed on the server when the patch is applied, because only the server has the previous values and hashes (`COMPONENT_SCHEMA.md` open point, "server-computed inverse patch", status: not built).
- Undo sends the inverse patch like any other edit, with the current revision and the current hashes. If it conflicts, undo is refused with an explanation and the stack is kept.
- One undo step per intention (DECISION): a drag is one step, committed on pointer-up. A text session is one step, closed after a 1 second pause. Steps with the same `mergeKey` within 600 ms are merged (for example, moving a slider). The stack holds 200 steps. Selection is restored on undo and redo.
- Redo is cleared by a new edit.

### 3.9 Autosave and versions

- Autosave sends the queued patch after a 1500 ms pause, or at most 10 seconds after the first unsent change (DECISION).
- On network failure the client retries with back-off of 2, 4, 8 and 16 seconds, then every 60 seconds, and shows the unsaved state.
- On 409 the client stops autosave and shows three choices: reload the server version, save my version as a copy, or review the changes. It never overwrites automatically.
- On 422 the client shows the issues by path and keeps the edit on screen so the user can fix it. The node's `validation` area shows the issue code.
- Versions: a checkpoint is made every 30 minutes of activity, before a push, before an import, and when the user presses save. Restoring a version creates a new revision (it does not delete later revisions), as with Lovable's revert behaviour documented in `LOVABLE/AI_WORKFLOW_SPEC.md`.
- The research draft proposed a `PUT /documents/:id` snapshot save. That conflicts with the patch protocol, and this specification uses patches.

### 3.10 AI in the editor

AI edits go through the same patch path with `origin: "ai"`, are shown as a pending change, and are applied only after the user accepts. Selecting a node attaches it as context for the chat, as Lovable documents. Chat itself is specified in `AI_DESIGN_ENGINE_SPEC.md` and is not built.

### 3.11 Figma and Stitch hand-off (file-based, two way)

Neither product is called at runtime. Exchange is by file or clipboard. Sources: `FIGMA/INTEROP_SPEC.md`, `GOOGLE_STITCH/INTEROP_SPEC.md`. Both are documented designs and have not been tested against a live account.

Figma:
- Export builds a `marsos.figma-exchange` v1 file. A Figma development plugin (desktop app) reads it and draws frames. Each Figma node stores the MarsOS id in `sharedPluginData` under the namespace "marsos", with the node hash `h`.
- After editing, the plugin writes a `marsos.figma-edits` v1 file. Import compares each changed node's hash. Untouched nodes are ignored (the hash gate).
- The server does a three-way compare per property (original, MarsOS now, Figma now). Each change is classed ACCEPT, FLAG or REJECT. Accepted changes become one patch with `origin: "import"`, shown in a preview before apply.
- Planned routes: `/api/website-builder/documents/:id/figma/export`, `figma/import/preview`, `figma/import/apply`.
- Default transport is clipboard or file (T1). A plugin fetch (T2) is optional. The Figma REST API (T3) is read-only and rate-limited, so it is not the main path.
- Three sibling frames approximate the three breakpoints.
- Survives: structure, text, colours that map to tokens, font family and size, spacing from auto layout, order of children, images by asset id.
- Does not survive and is rejected on import: absolute position, rotation, vectors, masks, blur, grids, constraints. Lost on a round trip: units other than px, boxed width, HTML tags, links, alt text, css classes, fonts that Figma does not have, hover and interaction states, true responsiveness.
- The final push to WordPress always comes from MarsOS through its own bridge.

Stitch:
- No runtime API. Outbound is a zip: `DESIGN.md`, `brief.md`, preview PNGs, optional static HTML carrying `data-marsos-id` (whether Stitch keeps those attributes is unverified), and `manifest.json`.
- Inbound: a `DESIGN.md` becomes a token patch with a diff shown first. HTML is sanitised and mapped heuristically into a proposed patch that the user must review. Screenshots are reference only. Pasting from Figma into Stitch is not an import path.
- Lost: shadow tokens, responsive rules, Elementor widget types, kit ids, dynamic tags, forms, SEO fields.
- The Stitch ZIP contents named in the research (`code.html`, `DESIGN.md`, `screen.png`) are third-party reports.
- The Stitch notes allow a flagged HTML widget as a fallback. The validator rule V-050 forbids the `html` widget, so that fallback is not allowed here.
- The Figma notes use `n_` style ids. The canonical rule is 7 hex characters, so any `n_` id must be mapped on import.

## 4. Assumptions

- Zoom range, shortcuts, autosave timings, the 200-step stack, the 600 ms merge window and the 30-minute checkpoint are design choices with no research basis.
- A node label field for the layers panel does not exist in the schema. The editor may keep labels in metadata outside the tree until the schema decides.
- The server-computed inverse patch is a plan. It is not in the patch engine today.
- The 390 px mobile and 768 px tablet canvas widths follow the product request.
- Plugin POST fetch from Figma, preservation of `sharedPluginData` on duplicated nodes, and the availability of Thai fonts in Figma are unverified.
- Stitch's preservation of `data-marsos-id` is unverified.
- The browser can hold a document of up to 1200 nodes without lag. This has not been measured.
- Drag and drop is assumed to need a library or a small custom layer. The choice is not made, and no dependency is approved.

## 5. Known limitations

- Only seven component types are in the catalogue. The editor cannot offer lists, accordions, testimonials, counters, forms or navigation until the catalogue has entries.
- The canvas approximates Elementor. The local end-to-end run passed on local Playground sites only (CHECKLIST.md), so the real preview path is unproven on a real hosted site.
- Rich text editing is limited by the text-safety rules.
- Undo across a conflicting edit by another user fails and is explained, not forced.
- There is no multi-user live editing. Revision conflict protection gives safe saving, not live collaboration.
- Figma and Stitch exchange are lossy. Items listed above as lost will need re-work in MarsOS.
- Fonts missing in Figma or Stitch change the look in those tools, not in the final page.

## 6. MVP priority

- P0: canvas draw from the tree, selection, layers panel with reorder, properties panel (Content, Style, Advanced) generated from the catalogue, desktop, tablet and mobile modes, patch send with `baseRevision` and `expectHash`, 409 and 422 handling, undo and redo, autosave.
- P1: versions and restore, multi-select, token picker, AI edit as pending change, "Open real preview".
- P2: Figma export and import, Stitch zip export and DESIGN.md import, HTML import from Stitch, text-session merge tuning.
- Out: live collaboration, free-position layout, vector and mask editing.

## 7. Functional acceptance tests

- VE-1: click a heading in the canvas. It is selected, the layers panel highlights it, the properties panel shows Content, Style and Advanced for a heading.
- VE-2: drag a button above its sibling in the layers panel. One `move` op is sent with the right index. The canvas and Elementor draft order match.
- VE-3: drag a node onto an icon-box (no children allowed). The drop is refused and nothing is sent.
- VE-4: in tablet mode, change heading alignment. The patch writes `responsive.tablet.style.align` and the desktop value is unchanged. Reset sends `unset`.
- VE-5: change a colour to a token, then to a literal. The first is `setToken`, the second is `set`, and the token reference is gone afterwards.
- VE-6: edit the same node in two tabs. The second save receives 409 `E-CONFLICT`. Autosave stops and the three choices are shown. Nothing is overwritten.
- VE-7: set an invalid value (for example a missing alt on an image that is not decorative). The server returns 422 `E-INVALID`. The issue shows at the field and the edit stays.
- VE-8: undo after a drag moves the node back in one step and restores selection. Redo repeats it.
- VE-9: undo after another user changed the same node is refused with an explanation, and the stack is kept.
- VE-10: kill the network during editing. Autosave retries with the back-off, shows unsaved state and sends once after reconnect.
- VE-11: restore a version. A new revision is created, and the old ones remain.
- VE-12: a request body above the host limit is never sent, because images are sent by `assetId`.
- VE-13: the "real preview" action shows the page rendered by Elementor on the preview site, and a known difference from the canvas is listed as a draft-renderer issue.
- VE-14: Figma round trip on a sample page. Text and colour edits come back as an import patch preview. A rotated object is rejected. A hash-unchanged node is ignored.
- VE-15: Stitch DESIGN.md import shows a token diff, and applying it makes one patch with `origin: "import"`.
- VE-16: an imported `n_` id or an `html` fallback widget is never stored.
