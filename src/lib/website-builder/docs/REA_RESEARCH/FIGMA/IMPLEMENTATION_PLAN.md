# Implementation plan: editor services

Ten services for the in-browser website editor inside the existing Next.js app. TypeScript, framework-agnostic core in `src/lib/website-builder/` (no React imports in engines), React components consume them through a thin store. Types come from `STATE_MODEL.md` (`WbDocument`, `WbNode`, `Command`, `SelectionState`, `ViewportState`). Basis labels are defined in `OBSERVED_BEHAVIOR.md`.

## 1. Observed behavior

What the services reproduce (DOCUMENTED Figma behavior, not seen in a live editor):

- Zoom/fit, click/deep selection, hover highlight, layer tree, drag with insertion indicator in auto layout, per-axis hug/fill/fixed sizing, wrap, min/max, breakpoints with inheritance (Figma Sites), undo grouping, autosave with checkpoints.
- Sources: https://help.figma.com/hc/en-us/articles/360040449873-Select-layers-and-objects , https://help.figma.com/hc/en-us/articles/31289464393751-Use-the-horizontal-and-vertical-flows-in-auto-layout , https://help.figma.com/hc/en-us/articles/360040451373-Explore-auto-layout-properties , https://help.figma.com/hc/en-us/articles/33257143505175-Tips-for-creating-a-responsive-webpage-in-Figma-Sites
- Behavior specified in `EDITOR_SPEC.md`; state and commands in `STATE_MODEL.md`.

## 2. Verified technical facts (with source URLs)

- Layout field semantics the LayoutEngine must honor: https://developers.figma.com/docs/plugins/api/properties/nodes-layoutsizinghorizontal/ (HUG only on auto layout frames and text; FILL only for children of auto layout frames).
- Elementor container settings the compile step targets: https://elementor.com/help/container-layout-tab-settings/ (Direction, Justify Content, Align Items, Gap, Wrap, Align Content, Overflow, Content Width, Min Height).
- Undo grouping: https://developers.figma.com/docs/plugins/api/properties/figma-commitundo/
- Vercel request body limit (project knowledge, not Figma): large payloads must not carry base64 images (see project memory "Article Lab save ติดเพดาน 4.5MB").

## 3. Proposed internal implementation

### 3.0 Dependency direction

```
DocumentStateManager  <-  CommandHistory  <-  (SelectionEngine, PropertiesEngine, DragDropEngine, LayerTreeEngine)
ComponentRegistry  ->  LayoutEngine, ResponsiveEngine, PropertiesEngine, DragDropEngine, DocumentStateManager.validate
CanvasEngine  reads  DocumentStateManager + LayoutEngine (computed style) + SelectionEngine (overlays)
```

Rule: only CommandHistory mutates the document, and only through `Command.do/undo`. Engines never write to `WbDocument` directly. This keeps undo, autosave and invariants in one place.

### 3.1 CanvasEngine

Responsibility: render the tree at the active breakpoint inside a sandboxed iframe, map pointer positions to node ids, own zoom/pan, draw overlays.

| | |
|---|---|
| Inputs | `WbDocument`, `ViewportState`, `SelectionState` (selected + hover), tokens, `ResolvedStyle` per node from LayoutEngine/ResponsiveEngine, pointer events from the host element |
| Outputs | rendered DOM with `data-node-id`; `hitTest(clientX, clientY): NodeId \| null`; `nodeRect(id): Rect` (document space); overlay draw list; events `viewportChanged` |
| Public API | `mount(el)`, `render(doc, bp)`, `setZoom(z, anchor?)`, `fit(mode: 'width'|'selection')`, `panBy(dx, dy)`, `screenToDoc(p)`, `docToScreen(p)`, `hitTest(p)`, `scrollIntoView(id)` |
| Notes | Re-render incrementally using `Command.touched`. Overlays live outside the iframe so zoom does not scale line widths. Iframe `sandbox` blocks scripts from widgets in the editor. |
| Edge cases | Zoom clamp 0.25 to 4; fit-width never above 1; images not yet loaded reserve their aspect ratio; hidden nodes (`hidden`) render as an outlined placeholder in the editor only. |

### 3.2 SelectionEngine

| | |
|---|---|
| Inputs | `hitTest` result from CanvasEngine, keyboard events, layer-row clicks, `WbDocument` (tree shape) |
| Outputs | `SelectionState`; events `selectionChanged`; breadcrumb path (root to primary) |
| API | `selectAt(point, modifiers)`, `select(ids)`, `selectParent()`, `selectFirstChild()`, `selectNextSibling()`, `selectPrevSibling()`, `hover(id)`, `clear()`, `restore(sel)` (called by CommandHistory on undo/redo) |
| Rules | Click = deepest node under pointer (DECISION). Shift+click toggles among siblings only. Enter / Shift+Enter / Tab / Shift+Tab per `EDITOR_SPEC.md`. Selection is dropped to the nearest existing ancestor when a node is deleted. Locked nodes are not selectable on canvas but are in the tree. |

### 3.3 LayerTreeEngine

| | |
|---|---|
| Inputs | `WbDocument`, `SelectionState`, expand state (view), registry (icons, names) |
| Outputs | flat visible row list `[{ id, depth, name, type, hidden, locked, hasChildren, expanded, selected }]`; drop-target resolution for drags |
| API | `rows()`, `toggle(id)`, `expandTo(id)`, `collapseAll()`, `rename(id, name)` -> command, `setHidden/setLocked` -> command, `resolveDrop(dragId, pointerY, rowRects): DropTarget` |
| `DropTarget` | `{ parentId, index, kind: 'before' \| 'after' \| 'inside', valid: boolean, reason?: string }` |
| Rule | Dropping a node into its own descendant is invalid. `valid` consults `ComponentRegistry.canContain`. |

### 3.4 ComponentRegistry

| | |
|---|---|
| Inputs | static definitions (code), optionally user presets |
| Outputs | `ComponentDef` lookups |
| `ComponentDef` | `{ type, label, icon, isContainer, defaults(): props, allowedParents: string[] \| '*', allowedChildren: string[] \| '*', fields: FieldDef[], sizing: { hugAllowed: boolean, fillAllowed: boolean }, compile: (node, ctx) => ElementorElement, fromFigma?: (figmaNode) => Partial<WbNode> }` |
| API | `get(type)`, `list(category)`, `canContain(parentType, childType)`, `createNode(type, overrides): WbNode` |
| MVP types | `container`, `heading`, `text`, `image`, `button` (matches the brief); later `icon`, `divider`, `spacer`, `video`, `form`, `html`. |
| Rule | The registry is the single source of truth for what may nest where; both DragDropEngine and the Figma importer use it. |

### 3.5 PropertiesEngine

| | |
|---|---|
| Inputs | `SelectionState`, `WbDocument`, `ComponentRegistry` field defs, active breakpoint |
| Outputs | `PanelModel`: sections and fields with `{ key, kind, value, inherited: boolean, overriddenAt?: Breakpoint, error? }` |
| API | `modelFor(selection, bp)`, `preview(key, value)` (draft only), `commit(key, value)` -> `SetProps` command (or `BatchCommand` for multi-select), `resetOverride(key, bp)` |
| Rules | Fields come from the registry per type; unit and range validation (gap >= 0, padding >= 0, width mode legality from LayoutEngine); previews do not enter history; commit follows the batching table in `STATE_MODEL.md`. |

### 3.6 LayoutEngine

Responsibility: pure functions for the flex model and its compile targets.

| | |
|---|---|
| Inputs | node `props` (resolved for a breakpoint), parent type/props |
| Outputs | `css(node, bp): CSSProperties`; `elementorSettings(node, bp): Record<string, unknown>`; `legalSizing(node, parent): { widthModes, heightModes }`; `normalize(node, parent): Fix[]` (e.g. convert Hug to Fixed with a note) |
| API | `resolve(node, bp)`, `toCss`, `toElementor`, `fromFigma(layoutProps): Partial<props> & Reject[]` (INTEROP_SPEC table), `toFigma(props): FigmaLayoutProps` |
| Rule | One mapping table in code, used by canvas CSS, Elementor compile, Figma export and Figma import, so the four never drift. Unit tests assert the table row by row. |

### 3.7 DragDropEngine

| | |
|---|---|
| Inputs | pointer events, `hitTest`, node rects, `ComponentRegistry.canContain`, `LayoutEngine` (container direction) |
| Outputs | transient `DragSession { source: NodeId \| ComponentType, target: DropTarget \| null }`; at pointer-up one command (`MoveNode` or `InsertNode`) via CommandHistory; overlay data for the insertion line |
| API | `begin(source, point)`, `update(point)`, `end(commit: boolean)`, `cancel()` |
| Algorithm | Find the deepest container under the pointer whose `canContain(source.type)` is true; among its children compute the insertion index by comparing the pointer with child midpoints along the container's main axis (x for `row`, y for `column`; for wrap use row-major order); an empty container yields index 0 with a placeholder. A 4 px threshold before a drag starts. Auto-scroll near the edge. Esc cancels. Dropping at the same parent and effective index yields no command. |

### 3.8 ResponsiveEngine

| | |
|---|---|
| Inputs | node `props` (`base`, `tablet`, `mobile`), active breakpoint |
| Outputs | resolved props; list of which keys are inherited vs overridden |
| API | `resolve(node, bp)`, `setProp(node, bp, key, value)` -> new props, `clear(node, bp, key)`, `breakpointWidths()` |
| Rule | Resolution order for `mobile`: mobile -> tablet -> base. For `tablet`: tablet -> base. Compile to Elementor emits base settings plus `_tablet` / `_mobile` suffixed overrides (naming of Elementor responsive keys is an ASSUMPTION to be checked against a real Elementor export during compile implementation). |

### 3.9 CommandHistory

| | |
|---|---|
| Inputs | `Command` objects, the current `WbDocument` from DocumentStateManager |
| Outputs | new document via `DocumentStateManager.apply`; `canUndo`, `canRedo`, `undoLabel`, `redoLabel`; events `historyChanged` |
| API | `execute(cmd)`, `undo()`, `redo()`, `beginGroup(label)`, `endGroup()`, `clear()`, `isDirtySinceSave()` |
| Rules | As in `STATE_MODEL.md` section 3.3: merge window, 200-step limit, redo cleared on new command, selection restore, groups become one `BatchCommand`. |

### 3.10 DocumentStateManager

| | |
|---|---|
| Inputs | initial document from the server, commands applied through CommandHistory, save responses |
| Outputs | current `WbDocument`; `status: 'clean' \| 'dirty' \| 'saving' \| 'conflict' \| 'offline'`; `localRevision` |
| API | `load(id)`, `apply(next)`, `validate(doc)`, `save()`, `onConflict(handler)`, `reloadFromServer()`, `snapshot()`, `exportForFigma()` / `importFromFigma(payload)` (delegate to the interop module) |
| Rules | Debounced autosave with `baseRevision`, 409 handling, backoff, `beforeunload` guard, checkpoints before WordPress push and before Figma import (see `STATE_MODEL.md` 3.5). |

### 3.11 Server endpoints (minimum)

- `GET /api/website-builder/documents/:id` -> `{ document, revision }`
- `PUT /api/website-builder/documents/:id` body `{ baseRevision, document }` -> `200 { revision }` or `409 { currentRevision }`
- `POST /api/website-builder/documents/:id/versions` (checkpoint / named version)
- `GET .../versions`, `POST .../versions/:vid/restore`
- Interop endpoints are specified in `INTEROP_SPEC.md`.

### 3.12 Build order

1. Types, registry (5 widgets), invariants, `DocumentStateManager` with an in-memory store.
2. `CommandHistory` + commands + unit tests.
3. `LayoutEngine` mapping table + tests; `CanvasEngine` render.
4. `SelectionEngine`, `LayerTreeEngine`.
5. `PropertiesEngine`, `ResponsiveEngine`.
6. `DragDropEngine`.
7. Autosave endpoints and conflict UI.
8. Elementor compile (`ComponentRegistry.compile`).
9. Interop export/import (`INTEROP_SPEC.md`), then Figma plugin.

## 4. Assumptions

- Next.js App Router with client-side editor route; engines run in the browser; compile to Elementor runs on the server (same code, no DOM).
- The existing app already has auth/roles; the editor reuses them.
- Elementor responsive setting key naming is not verified here.
- Performance target: trees up to about 2000 nodes edit at 60 fps for drags (not measured).

## 5. Known limitations

- No collaborative editing; no per-property merge.
- Canvas is a real DOM render, so it shows browser layout, which is the point (WYSIWYG for flex) but it also means pixel differences against Elementor's own CSS are possible; a visual comparison test against the compiled Elementor page is needed.
- Text editing uses contenteditable with all its quirks; limit rich text to a small set (bold, italic, link, line break) in MVP.

## 6. MVP priority

- P0: DocumentStateManager, CommandHistory, ComponentRegistry (5 widgets), LayoutEngine, CanvasEngine, SelectionEngine, LayerTreeEngine, DragDropEngine (within one document, vertical and horizontal containers), PropertiesEngine, autosave with 409.
- P1: ResponsiveEngine overrides UI, keyboard reorder, checkpoints, Elementor compile of every P0 field, Figma export.
- P2: Figma import with three-way merge, grid, reverse directions, soft lock.

## 7. Functional acceptance tests

Per service (full list in `TEST_CASES.md`):
1. CanvasEngine: `hitTest` returns the deepest node; zoom 0.5 then `screenToDoc` returns the original document coordinates.
2. SelectionEngine: Shift+Enter then Enter returns to the first child; deleting the selected node selects its parent.
3. LayerTreeEngine: dropping a container onto its own child is invalid with a reason.
4. ComponentRegistry: `canContain('button','container')` is false; `createNode('heading')` returns valid defaults.
5. PropertiesEngine: editing gap at `tablet` marks the field overridden and leaves desktop unchanged.
6. LayoutEngine: each row of the mapping table yields the expected CSS and Elementor settings; `hug` on an image is rejected.
7. DragDropEngine: in a `row` container with three children, pointer at 60% of child 2's width yields index 2.
8. ResponsiveEngine: mobile resolves through tablet to base.
9. CommandHistory: group of 3 commands undoes in one step.
10. DocumentStateManager: simulated 409 sets status `conflict` and leaves local data untouched.
