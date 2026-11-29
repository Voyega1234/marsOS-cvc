# Editor specification: constrained website editor (Figma behavior as reference)

Canonical document: a **website component tree** (nested flex containers plus widgets such as heading, text, image, button) that compiles to native Elementor documents. Basis labels (DOCUMENTED, ASSUMPTION, DECISION) are defined in `OBSERVED_BEHAVIOR.md`.

## Explicit exclusions (not in scope, now or in the MVP)

- Infinite canvas. The document is one page rendered at a chosen viewport width, not a free canvas of many frames.
- Vector drawing (pen tool, boolean ops, shapes beyond a rectangle container with radius). Images are raster/SVG assets used as image widgets.
- Absolute positioning and free x/y placement. Every node is placed by flex flow. (An Elementor "absolute" feature, if ever needed, is a later widget setting, never drag-to-place.)
- Rotation and arbitrary transforms.
- Multiplayer cursors, live presence and CRDT/OT merge. Single editor per document; conflicts are handled by revision numbers (see `STATE_MODEL.md`).
- Prototyping, variables modes, component variants authoring (components are registry entries, not user-drawn).

---

## 1. Observed behavior

Everything below is DOCUMENTED Figma behavior (no live editor was observed; see `OBSERVED_BEHAVIOR.md` section 1.2). Each row says what Figma does and what we decided.

| Area | Figma (documented) | Decision for our editor |
|---|---|---|
| Zoom | Shift+1 fit, Shift+2 zoom to selection, Shift+/- step, Cmd/Ctrl+wheel and pinch, typed percentage. | Support fit-width, 100%, step zoom, Cmd/Ctrl+wheel and pinch, typed percentage. Zoom range 25% to 400% (DECISION; Figma range not verified). |
| Pan | Space-drag, scroll, trackpad (ASSUMPTION for space-drag). | Scroll pans vertically (it is a page). Space+drag or middle-drag pans when zoomed. |
| Click select | Click selects the top-level object inside a group/frame (parent). | DECISION: click selects the deepest widget under the pointer. Containers are selected via layer tree, breadcrumb, Esc / Shift+Enter, or clicking a container's own padding/empty area. Reason: widgets are the leaves users want to edit; containers are mostly invisible. Optional later setting "Figma-style top-level first". |
| Deep select | Double-click or Enter descends one level; Cmd/Ctrl+click deep-selects. | Keep the keys: Enter = select first child, Shift+Enter = select parent, Tab / Shift+Tab = next / previous sibling, Esc = select parent (DECISION). Cmd/Ctrl+click on a widget selects its nearest container ancestor chain step by step. Double-click on text/heading/button enters text editing. |
| Selection box | Bounding box with handles. | Outline plus a small label (node name, type). Resize handles only on width/height of nodes whose sizing is Fixed or has min/max; no free-resize handles for Hug/Fill nodes (dragging a handle converts the axis to Fixed, as Figma does). |
| Hover | Blue box on canvas when hovering a layer in the Layers panel; hover over canvas objects also highlights (ASSUMPTION). | Hover outline on the deepest node under the pointer, and the same outline when hovering a layer row. Never changes the selection. |
| Layer tree | Nested hierarchy, collapse-all button, rename, hide/lock. | Tree with expand/collapse, collapse all, rename (double-click or F2), hide (editor-only and "display none" are different; see PropertiesEngine), lock. Reorder by drag with insertion line, nest by dropping onto a container. |
| Moving in auto layout | Drag over an auto layout frame; blue indicator shows drop position; arrow keys reorder; objects too big cannot be added unless modifier key held. | Same: indicator line between siblings along the container's main axis; dropping into an empty container shows a filled placeholder; arrow keys (Alt+Arrow) reorder among siblings; a drop that violates a registry rule (e.g. a container inside a button) is refused with the cursor changing to "not allowed". |
| Inserting components | Plugins/assets panel; drag from panel. | Insert panel with registry entries; click inserts after the selection (or as last child of a selected container); drag inserts at the indicator. |
| Properties panel | Right sidebar, sections per property group. | Right panel: Content, Layout, Size, Style, Responsive, Advanced. Sections shown depend on node type from the registry. |
| Auto layout model | direction, gap, padding, 9-point alignment, hug/fill/fixed per axis, min/max, wrap, ignore-auto-layout. | Same model minus ignore-auto-layout (no absolute). See section 3.4 for exact fields and CSS/Elementor mapping. |
| Responsive | Constraints in Design files; breakpoints only in Figma Sites (primary + secondary breakpoints, inheritance from primary). | Three breakpoints (desktop base, tablet, mobile) with Figma-Sites-style inheritance: a value set at desktop applies everywhere until overridden at a smaller breakpoint. No constraints. |
| Undo/redo | Plugin undo is one step unless `commitUndo()`; multiplayer undo rewrites redo history. | Single-user command stack; one undo step per user intention (see section 3.8). |
| Autosave / versions | Continuous save; checkpoints every 30 min; named versions; restore. | Debounced autosave with revision number; automatic checkpoint at most every 30 minutes plus on publish/push; named versions. |

---

## 2. Verified technical facts (with source URLs)

- Auto layout property set and semantics: https://developers.figma.com/docs/plugins/api/properties/nodes-layoutmode/ , https://developers.figma.com/docs/plugins/api/properties/nodes-layoutsizinghorizontal/ , https://developers.figma.com/docs/plugins/api/properties/nodes-primaryaxisalignitems/ , https://developers.figma.com/docs/plugins/api/properties/nodes-counteraxisalignitems/ , https://developers.figma.com/docs/plugins/api/properties/nodes-layoutwrap/
- UI behavior of selection, deep select, hover: https://help.figma.com/hc/en-us/articles/360040449873-Select-layers-and-objects
- UI behavior of auto layout (drop indicator, reorder, resize modes, min/max, wrap, ignore auto layout): https://help.figma.com/hc/en-us/articles/31289464393751-Use-the-horizontal-and-vertical-flows-in-auto-layout and https://help.figma.com/hc/en-us/articles/360040451373-Explore-auto-layout-properties
- Frames, clip content, constraints, nested frames, Enter / Shift+Enter / Tab: https://help.figma.com/hc/en-us/articles/360041539473-Frames-in-Figma-Design
- Breakpoints and inheritance (Figma Sites): https://help.figma.com/hc/en-us/articles/33257143505175-Tips-for-creating-a-responsive-webpage-in-Figma-Sites
- Undo grouping for plugins: https://developers.figma.com/docs/plugins/api/properties/figma-commitundo/
- Document model and local-first apply: https://www.figma.com/blog/how-figmas-multiplayer-technology-works/
- Version history checkpoints: https://help.figma.com/hc/en-us/articles/360038006754-View-a-file-s-version-history
- Elementor container settings (target of the layout model): https://elementor.com/help/container-layout-tab-settings/

---

## 3. Proposed internal implementation

### 3.1 Canvas and viewport

- The canvas is an iframe-isolated render of the compiled tree at a chosen device width (Desktop 1280 default, Tablet 1024 default, Mobile 390 default; DECISION, align to Elementor breakpoints later).
- Zoom is a CSS transform on the iframe wrapper; pointer coordinates are converted to document space using the current zoom and scroll. Zoom does not change the document.
- Fit-width computes `zoom = clamp(viewportWidth / deviceWidth, 0.25, 1)`.
- Rendering of selection/hover overlays happens in a separate overlay layer above the iframe so they are not part of the page and are not zoomed in line width (1px stays 1px).

### 3.2 Selection

- Hit-testing: from the pointer, take the deepest node whose box contains the point, using node boxes reported by the render (each rendered element carries `data-node-id`). Containers with no visible chrome only win if no child contains the point.
- Selection set: normally a single node id. Shift+click toggles a node in the set but only among siblings of the same parent (DECISION: multi-select across parents is not needed for MVP).
- Parent/child commands: `selectParent`, `selectFirstChild`, `selectNextSibling`, `selectPrevSibling`.
- Selection is view state, not document state; it is never part of an undo step except as a recorded "selection before/after" so undo restores the selection (see STATE_MODEL).

### 3.3 Layer tree

- Derived from the document, not stored. Row = node id, name, type icon, visibility, lock, expand state. Expand state is view state.
- Drag: row drag shows an insertion line (before/after sibling) or a "drop into" highlight (container). Valid targets come from the registry (`canContain(parentType, childType)`).
- Rename edits `node.name` only (never the Elementor widget content).

### 3.4 Layout model (fields and exact mapping)

Container node fields (all per breakpoint where marked `bp`):

| Field | Values | CSS | Elementor concept | Figma API name |
|---|---|---|---|---|
| `direction` (bp) | `row`, `column` (reverse is not offered in MVP) | `flex-direction` | Direction | `layoutMode` HORIZONTAL / VERTICAL |
| `justify` (bp) | `start`, `center`, `end`, `between`, `around`, `evenly` | `justify-content` | Justify Content | `primaryAxisAlignItems` MIN / CENTER / MAX / SPACE_BETWEEN / SPACE_AROUND / SPACE_EVENLY |
| `align` (bp) | `start`, `center`, `end`, `stretch`, `baseline` (row only) | `align-items` | Align Items | `counterAxisAlignItems` MIN / CENTER / MAX / BASELINE (stretch comes from child sizing FILL on the cross axis) |
| `gap` (bp) | number px (row gap and column gap separate when `wrap`) | `gap` / `column-gap` / `row-gap` | Gap | `itemSpacing`, `counterAxisSpacing` |
| `padding` (bp) | top, right, bottom, left px | `padding` | Padding | `paddingTop` etc. |
| `wrap` (bp) | boolean | `flex-wrap` | Wrap | `layoutWrap` |
| `alignContent` (bp) | same values as `justify` | `align-content` | Align Content (only when Wrap) | `counterAxisAlignContent` |
| `contentWidth` | `boxed`, `full` | `max-width` on inner wrapper | Content Width | none (Figma has no boxed concept) |
| `overflow` | `visible`, `hidden`, `auto` | `overflow` | Overflow | `clipsContent` (boolean only) |

Child sizing fields (any node inside a container):

| Field | Values | CSS | Figma |
|---|---|---|---|
| `widthMode` / `heightMode` (bp) | `fixed`, `hug`, `fill` | `width: Npx`, `width: auto`/`fit-content`, `flex: 1 1 0` on the main axis or `align-self: stretch` on the cross axis | `layoutSizingHorizontal/Vertical` FIXED, HUG, FILL |
| `width`, `height` (bp) | px or % | width/height | `width`, `height` |
| `minWidth`, `maxWidth`, `minHeight`, `maxHeight` (bp) | px/% or unset | same | `minWidth` etc. |

Rules enforced by LayoutEngine (taken from Figma docs): `hug` only on containers and text-like widgets; `fill` only for children of a container; a container that is `hug` on an axis and has a `fill` child on that axis becomes `fixed` on that axis (or the editor refuses with a message; DECISION: auto-convert with a toast, as Figma does).

### 3.5 Responsive

- Breakpoints: `desktop` (base), `tablet`, `mobile`. A property resolves as: value at the active breakpoint, else the next larger breakpoint, else the base. This mirrors Figma Sites inheritance (primary carries to secondary; secondary edits stay local).
- Stored as `props: { base: {...}, tablet?: {...}, mobile?: {...} }` per node. Editing at a smaller breakpoint only writes that breakpoint's override. A "reset to inherited" action deletes the override.

### 3.6 Component insertion

- ComponentRegistry defines for every widget: type, default props, allowed parents, allowed children, editable fields, Elementor compile target. Insertion = `InsertNode` command with a fresh stable node id (see INTEROP_SPEC for id rules).

### 3.7 Properties panel

- Sections come from the registry. Each field edit is a `SetProps` command; slider/scrub drags and typed numbers are batched (see 3.8).

### 3.8 Undo / redo / history

Rules (also formalized in `STATE_MODEL.md`):

1. One user intention = one undo step.
2. A pointer drag (move node, scrub a number, resize) = one step, committed on pointer-up; Esc during drag cancels with no step.
3. Typing in a text field: one step per editing session (focus to blur or Enter), plus a break after 1 second of pause or any non-typing action; undo while editing text first undoes the session.
4. Programmatic multi-edits (import, paste, apply preset) = one step via `BatchCommand`.
5. Undo restores the selection that existed before the step; redo restores the selection after.
6. A new command after undo clears the redo stack (single-user; Figma's multiplayer redo-rewrite is out of scope).
7. Undo never crosses a "revision conflict reload" boundary: stacks are cleared when the document is replaced from the server.

### 3.9 Document state and autosave

- Document has `revision: number` and `updatedAt`. Autosave sends `{ baseRevision, ops }` or the full snapshot to the server; the server accepts only if `baseRevision === stored revision`, then increments. See `STATE_MODEL.md`.

---

## 4. Assumptions

- Users are non-designers building marketing/SEO pages; click-selects-deepest is more productive than Figma's top-level-first.
- Three breakpoints are enough for Elementor parity; Elementor has more optional breakpoints.
- Elementor "Gap" has separate row/column values and Flex item "grow/shrink/align self" exist (Elementor docs read only confirmed Gap, Wrap, Align Content, Overflow, Content Width, Min Height; item-level grow/shrink/align-self were not confirmed in the pages read).
- `baseline` alignment may not exist in Elementor's Align Items (the page lists Flex Start, Center, Flex End, Stretch only), so it is not offered in the MVP.

## 5. Known limitations

- No live Figma editor was observed; hover/drag visuals are our own design.
- Figma's top-level-first click model is deliberately not copied.
- No reverse direction (row-reverse / column-reverse) in MVP even though Elementor supports it; Figma has no equivalent except reversed z-order (`itemReverseZIndex`).
- No grid layout in MVP (Figma has `GRID`; Elementor has grid containers per its menu; not verified here).

## 6. MVP priority

- P0: canvas with zoom/fit, click/Enter/Shift+Enter/Tab selection, hover outline, layer tree with reorder/nest drag, container layout fields (direction, justify, align, gap, padding, wrap, sizing modes), insert widget, undo/redo with the batching rules, autosave with revision check.
- P1: breakpoints (tablet/mobile overrides), min/max, rename/lock/hide, keyboard reorder, named versions, 30-minute checkpoints.
- P2: Figma-style top-level selection setting, grid, reverse directions, align-content.

## 7. Functional acceptance tests

Full cases in `TEST_CASES.md`. Gate summary:
1. Clicking a heading inside a nested container selects the heading; Shift+Enter selects its container; Tab moves to the next sibling.
2. Dragging a button between two containers shows an insertion line and, on drop, the button is a child of the new parent at the indicated index; one Ctrl+Z restores the old parent and index.
3. Setting `direction=column`, `gap=24` on a container updates the canvas and compiles to Elementor settings with the same values.
4. A mobile override of `direction` does not change desktop.
5. Two quick edits in different tabs: the second save is rejected with a revision conflict and nothing is overwritten.
