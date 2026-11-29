# Test cases: constrained website editor modeled on Figma behavior

Basis labels (REA-OBSERVED, DOCUMENTED, THIRD-PARTY, ASSUMPTION, NOT REACHABLE) are defined in `OBSERVED_BEHAVIOR.md`. Test IDs are referenced from `EDITOR_SPEC.md`, `STATE_MODEL.md`, `IMPLEMENTATION_PLAN.md` and `INTEROP_SPEC.md`.

Test types: U = unit (pure functions, no DOM), I = integration (engines + server), E = end-to-end browser (Playwright, see project memory "Driving the app with Playwright"), R = reference comparison by a human who has a Figma account (cannot be automated and cannot be run by this research).

## 1. Observed behavior

What this research could and could not observe, so tests are not mistaken for verified Figma behavior:

- REA-OBSERVED: `https://www.figma.com/files` redirects to `https://www.figma.com/login` (Evidence `ev_83e6fce065eb197d616ecfd129a2efa621ce08d41dabbb0385a18a8f9f58e96f`, tool `mcp__rea__capture_browser_scenario`). The Figma editor was therefore never opened.
- REA-OBSERVED: `https://stitch.withgoogle.com/docs` redirects to `https://stitch.google.com/docs` and renders its content in an iframe that returned no text (Evidence `ev_436f5f724c19c5cd3d98f487fea2508b30bec95a90a65070479c77f17633dc0e`, same tool).
- NOT REACHABLE (needs account): real selection behavior, drag insertion indicator, undo granularity, zoom limits, property panel, plugin runtime, Stitch editor and exports.
- Consequence: every test in groups A to K asserts **our specified behavior** (`EDITOR_SPEC.md`, `STATE_MODEL.md`), which cites Figma documentation where it borrows a behavior. Group R lists the checks a human must perform in a real Figma file to confirm the borrowed behaviors; until R is run those behaviors stay DOCUMENTED or ASSUMPTION, not observed.

## 2. Verified technical facts (with source URLs)

Facts the tests rely on (all DOCUMENTED, none executed in Figma):

| Fact used by a test | Source |
|---|---|
| Auto layout property names and enums (`layoutMode`, `primaryAxisAlignItems`, `counterAxisAlignItems`, `itemSpacing`, `layoutSizingHorizontal` = FIXED/HUG/FILL; HUG only on auto layout frames and text, FILL only for children of auto layout) | https://developers.figma.com/docs/plugins/api/properties/nodes-layoutsizinghorizontal/ , https://developers.figma.com/docs/plugins/api/properties/nodes-layoutmode/ |
| `createFrame` yields a white-filled 100x100 frame | https://developers.figma.com/docs/plugins/api/properties/figma-createframe/ |
| `loadFontAsync` needed before setting text characters | https://developers.figma.com/docs/plugins/api/properties/figma-loadfontasync/ |
| Plugin edits are one undo step unless `commitUndo()` | https://developers.figma.com/docs/plugins/api/properties/figma-commitundo/ |
| Plugin data entry limit 100 kB; namespace of shared data at least 3 characters | https://developers.figma.com/docs/plugins/api/properties/nodes-setplugindata/ , https://developers.figma.com/docs/plugins/api/properties/nodes-setsharedplugindata/ |
| `createImage` accepts PNG/JPEG/GIF, max 4096 px | https://developers.figma.com/docs/plugins/api/properties/figma-createimage/ |
| Plugin network access needs manifest `networkAccess`; null origin needs `Access-Control-Allow-Origin: *` | https://developers.figma.com/docs/plugins/making-network-requests/ |
| REST API cannot create nodes; rate limits per tier and seat | https://developers.figma.com/docs/rest-api/file-endpoints/ , https://developers.figma.com/docs/rest-api/rate-limits/ |
| Version history checkpoints every 30 minutes | https://help.figma.com/hc/en-us/articles/360038006754-View-a-file-s-version-history |
| Multiplayer model: last-writer-wins per property; undo rewrites redo history | https://www.figma.com/blog/how-figmas-multiplayer-technology-works/ |
| Elementor container settings (Direction, Justify Content, Align Items, Gap, Wrap, Align Content, Overflow, Content Width, Min Height) | https://elementor.com/help/container-layout-tab-settings/ |

## 3. Proposed internal implementation

### 3.1 How tests are organized

- U tests run on pure modules (`LayoutEngine`, `CommandHistory`, `DocumentStateManager.validate`, `ComponentRegistry`, mapping functions) with Vitest/Jest-style runner already used by the repo, or `tsx` scripts if none (run from project root; see memory "Driving the app with Playwright").
- I tests run the server endpoints against the local portable Postgres only (never the production DB; memory "env-local-points-at-production": use `.env.development.local`).
- E tests drive `localhost:12123` with Playwright.
- A shared fixture `fixtures/page-basic.json`: root column container > header row (logo image, nav row of 3 buttons) > hero column (heading, text, button) > footer row (2 text). Used by most tests.

### 3.2 Test groups

**Group A: Canvas and viewport** (`CanvasEngine`)

| ID | Type | Steps | Expected |
|---|---|---|---|
| A1 | U | Set breakpoint desktop/tablet/mobile | `deviceWidth` = 1280/1024/390 (our DECISION values); document untouched |
| A2 | U | Zoom in repeatedly from 100% | clamps at 400% |
| A3 | U | Zoom out repeatedly | clamps at 25% |
| A4 | U | `screenToDoc` then `docToScreen` at zoom 0.5, 1, 2 with scroll offsets | round trip within 0.5 px |
| A5 | E | Ctrl/Cmd + wheel over canvas | zoom changes around the pointer; page scroll does not move |
| A6 | E | Press fit-to-width shortcut | zoom = viewport width / device width, clamped |
| A7 | E | Change zoom and breakpoint, then check history length and `revision` | unchanged (view state only) |
| A8 | E | Reload page | zoom restored from localStorage if present; page renders without it if storage throws |

**Group B: Selection** (`SelectionEngine`)

| ID | Type | Steps | Expected |
|---|---|---|---|
| B1 | E | Hover a widget | hover outline appears on the deepest widget under the pointer; no state change in document |
| B2 | E | Click a nested button | selects the button itself (deepest-widget rule, DECISION) with bounding box and size label |
| B3 | E | Press Esc | selection moves to parent container; Esc again clears |
| B4 | E | Press Enter on a selected container | selects first child; Shift+Enter selects parent; Tab/Shift+Tab move between siblings |
| B5 | E | Shift+click a second node | both selected; primary = last clicked |
| B6 | E | Click empty canvas | selection cleared |
| B7 | U | Select a locked node | click selects it in the layer tree only; canvas drag disabled |
| B8 | U | Select a node then undo its insertion | selection = `selectionBefore`, filtered to existing ids |
| B9 | E | Double-click heading | enters text editing; `editingTextId` set; Esc exits |
| B10 | E | Hidden node | not hoverable on canvas; still selectable in layer tree |

**Group C: Layer tree** (`LayerTreeEngine`)

| ID | Type | Steps | Expected |
|---|---|---|---|
| C1 | U | Build tree view from fixture | order equals `children` order, depth equals nesting |
| C2 | E | Select on canvas | matching layer row highlights and scrolls into view; ancestors auto-expand |
| C3 | E | Click layer row | canvas selection follows |
| C4 | E | Toggle hide/lock | `SetHidden`/`SetLocked` command, one history step each |
| C5 | E | Rename via double-click | `Rename` command; empty name restores default |
| C6 | E | Drag a layer row onto another container | `MoveNode`, one step; invalid targets show no-drop cursor |
| C7 | E | Expand/collapse | no history step |

**Group D: Drag and drop with insertion indicator** (`DragDropEngine`)

| ID | Type | Steps | Expected |
|---|---|---|---|
| D1 | U | Hit-test pointer over a row container with 3 children, left half of child 2 | drop target = (container, index 1) |
| D2 | U | Same over a column container, lower half of child 2 | drop target = (container, index 2) |
| D3 | U | Pointer over an empty container | target = (container, 0) with an "empty" indicator |
| D4 | U | Pointer near a container edge | resolves to the closest valid container; indicator is a line along the cross axis for the container's direction |
| D5 | U | Drag a container onto its own descendant | rejected, no indicator |
| D6 | U | Drag a container into a button (`canContain` false) | rejected |
| D7 | U | Drop at same parent and same index | no command |
| D8 | E | Drag 50 pointer moves then drop | exactly one history step; document untouched during drag |
| D9 | E | Press Esc during drag | nothing changes; no history step |
| D10 | E | Drag from palette (insert) | one `InsertNode`; new node selected |
| D11 | E | Auto-scroll when pointer near canvas edge | canvas scrolls; drop target recomputed |
| D12 | U | Wrapping row container (`wrap = true`) with 2 lines | index resolved by reading order (line first, then x) |
| D13 | E | Wrapped tablet frame, drop into a second line | correct index and visual indicator |

**Group E: Properties panel and layout** (`PropertiesEngine`, `LayoutEngine`)

| ID | Type | Steps | Expected |
|---|---|---|---|
| E1 | U | Select container; read field definitions | direction, justify, align, gap, padding, wrap, sizing, min/max, overflow present; widget-only fields absent |
| E2 | U | Select mixed types | only common fields shown; mixed values display "Mixed" |
| E3 | U | Set `widthMode = hug` on a widget without hug support | rejected with message; document unchanged |
| E4 | U | Set `fill` on a child whose parent is not a container | rejected |
| E5 | U | Layout table (see 3.3): for each row, `LayoutEngine.toCss(props)` | exact CSS strings listed in the table |
| E6 | E | Scrub gap through 30 values | live preview; one `SetProps` on pointer-up |
| E7 | E | Type invalid value (letters, negative gap) | field reverts; no step |
| E8 | E | Esc during typing | reverts |
| E9 | E | Edit while breakpoint = tablet | writes to `props.tablet`; desktop unchanged; reset-to-inherited control appears |
| E10 | E | Reset override | removes key from `props.tablet` |
| E11 | U | Token reference `{color.primary}` | resolves from `tokens`; deleting the token flags the node |

### 3.3 Layout mapping unit table (E5, I1)

| MarsOS props | Expected CSS | Expected Figma (plugin API) |
|---|---|---|
| direction row, justify start, align start, gap 16 | `display:flex; flex-direction:row; justify-content:flex-start; align-items:flex-start; gap:16px` | `layoutMode HORIZONTAL; primaryAxisAlignItems MIN; counterAxisAlignItems MIN; itemSpacing 16` |
| direction column, justify center, align center | `flex-direction:column; justify-content:center; align-items:center` | `VERTICAL; CENTER; CENTER` |
| justify space-between | `justify-content:space-between` | `primaryAxisAlignItems SPACE_BETWEEN` |
| justify space-evenly | `justify-content:space-evenly` | `SPACE_EVENLY` |
| wrap on, gap 16, rowGap 8 | `flex-wrap:wrap; column-gap:16px; row-gap:8px` | `layoutWrap WRAP; itemSpacing 16; counterAxisSpacing 8` |
| child widthMode fill in row parent | `flex:1 1 0` (main axis) | `layoutSizingHorizontal FILL` |
| child heightMode fill in row parent | `align-self:stretch` (cross axis) | `layoutSizingVertical FILL` |
| widthMode hug | `width:auto` (not growing) | `HUG` |
| widthMode fixed 320 | `width:320px` | `FIXED` + `width 320` |
| overflow hidden | `overflow:hidden` | `clipsContent true` |
| align baseline | `align-items:baseline` | `counterAxisAlignItems BASELINE` (horizontal only); flagged for Elementor |

**Group F: Responsive** (`ResponsiveEngine`)

| ID | Type | Steps | Expected |
|---|---|---|---|
| F1 | U | Resolve props for mobile with no overrides | equals desktop (base) |
| F2 | U | tablet override gap 8, mobile none | mobile resolves to tablet's 8, per inheritance order desktop > tablet > mobile |
| F3 | U | Override key unknown | `validate` rejects |
| F4 | E | Switch breakpoint | canvas width changes; layer tree unchanged; no history step |
| F5 | E | Edit direction on mobile only | desktop canvas still row; mobile column |
| F6 | U | Compile to Elementor fixture | responsive overrides emitted for tablet/mobile only for keys that differ (exact key suffixes ASSUMPTION; compare against a real Elementor export during implementation) |

**Group G: Undo/redo and batching** (`CommandHistory`)

| ID | Type | Steps | Expected |
|---|---|---|---|
| G1 | U | `SetProps` do, undo, redo | deep equality with original / edited |
| G2 | U | `RemoveNode` of subtree then undo | subtree restored at the same parent and index with same ids |
| G3 | U | `MoveNode` undo | back at old parent and index |
| G4 | U | `BatchCommand` of 3 sets, undo | reverse order restore |
| G5 | U | Two `SetProps` same `mergeKey` within window | merged to one step; undo restores first before-value |
| G6 | U | Same `mergeKey` outside window | two steps |
| G7 | U | New command after undo | redo stack emptied |
| G8 | U | 201 commands | stack length 200, oldest dropped |
| G9 | E | Drag 50 moves + drop | 1 step (also D8) |
| G10 | E | Type "Hello" pause 1.5 s "world" in heading, blur | 2 text steps |
| G11 | E | Arrow-key stepping gap 8->12 in 4 presses within 600 ms each | 1 step |
| G12 | E | Multi-select 3 nodes, change gap | 1 step; undo restores all 3 |
| G13 | E | Ctrl+Z while caret in text field | undoes last text step, not a document step, until session ends |
| G14 | U | Undo selection | selection = `selectionBefore` filtered to existing ids |
| G15 | U | Command that fails `validate` | document unchanged; no step |
| G16 | E | Switch breakpoint, zoom, selection | history length unchanged |
| G17 | I | After 409 reload | both stacks cleared |

**Group H: Document state and autosave** (`DocumentStateManager`)

| ID | Type | Steps | Expected |
|---|---|---|---|
| H1 | U | `validate` on cycle, orphan, missing child, unknown type | each rejected with code |
| H2 | I | PUT with `baseRevision = current` | 200, revision +1 |
| H3 | I | PUT with stale `baseRevision` | 409 with `currentRevision`; DB row unchanged |
| H4 | I | Two simultaneous PUTs with same `baseRevision` | exactly one 200 and one 409 |
| H5 | E | Edit then wait 1.5 s | one save request; further edit within window restarts timer; max wait 10 s |
| H6 | E | Edit continuously for 25 s | saves occur at least every 10 s |
| H7 | E | Open two tabs, save in A, edit in B | B shows blocking banner, local document intact, no overwrite |
| H8 | E | Simulate offline | "Offline, changes not saved", retry backoff 2/4/8/16 s up to 60 s, same `baseRevision` |
| H9 | E | Close tab while dirty | `beforeunload` warning |
| H10 | I | Request body over limit (4.5 MB host cap in this repo's deployment) | client refuses to inline base64 images; images referenced by URL/asset id |
| H11 | I | Checkpoint rules | created at 30 min if changed, before WordPress push, before Figma import, on "Save version"; restore creates a new revision |
| H12 | I | Restore version then check revision | counter increased, not rewound |

**Group I: Figma interop** (see `INTEROP_SPEC.md`)

| ID | Type | Steps | Expected |
|---|---|---|---|
| I1 | U | Map fixture to exchange JSON | all node ids preserved; layout fields per table 3.3; container default white fill removed |
| I2 | U | Export twice | deterministic output (same ids, same hashes) |
| I3 | U | Hash function: same inputs produce same hash; irrelevant normalization (float rounding at 3 decimals) does not change it | stable |
| I4 | U | Edits JSON with changed `itemSpacing` and `characters` | classified ACCEPT with before/after |
| I5 | U | Edit JSON with rotation, ABSOLUTE positioning, vector node | REJECT with codes `ROTATION`, `ABSOLUTE_POSITION`, `VECTOR`; nothing applied |
| I6 | U | New Figma frame without `marsos id` | FLAG as new container, off by default |
| I7 | U | Deleted node | FLAG, not applied unless ticked |
| I8 | U | Three-way: F==B, C changed | keep C |
| I9 | U | Three-way: F changed, C==B | accept F |
| I10 | U | Three-way: both changed differently | CONFLICT, default keep C |
| I11 | U | Three-way: both changed to same value | no-op |
| I12 | U | Two Figma nodes with same id | one keeps id (parent match), other treated as new, flagged |
| I13 | I | Apply import | one `BatchCommand`, checkpoint "Before Figma import <exportId>" created first |
| I14 | I | Apply with stale base revision | 409, preview recomputed |
| I15 | U | Font family changed in Figma | FLAG |
| I16 | U | `align: baseline` in Figma | FLAG (no Elementor equivalent) |
| I17 | E | Disable network / no Figma token | editor, compile, WordPress push unaffected |
| I18 | U | Token value changed in Figma variable | FLAG "token changed" |
| I19 | U | Snapshot older than 90 days | import refused with clear message |
| I20 | U | Export image of WebP/SVG | converted to PNG/JPEG before export; 4096 px max enforced |

**Group J: Stitch**

| ID | Type | Steps | Expected |
|---|---|---|---|
| J1 | U | HTML importer on a sample `code.html` (flex div, h1, p, img, button, one absolutely positioned div) | containers/widgets created; absolute div flagged |
| J2 | U | Import never reuses existing ids | all new ids |
| J3 | I | Result is a single reviewable section | inserted only after user confirms; one history step |
| J4 | U | DESIGN.md export from tokens | file generated from `tokens`; format version recorded; (format spec not published in pages read, so structure is our own and labeled) |

**Group K: Compile and push boundary**

| ID | Type | Steps | Expected |
|---|---|---|---|
| K1 | U | Compile fixture to Elementor JSON | containers map per `INTEROP_SPEC.md` 2c-bis; unknown props ignored with warnings |
| K2 | I | WordPress push with Figma integration disabled | succeeds; push code never imports Figma modules (static import check) |
| K3 | U | Codebase grep | no `figma.com` API URL called from server runtime except optional T3 module behind a flag |

**Group R: Reference comparison (human with a Figma account, NOT RUN)**

| ID | What to check in a real Figma file | Confirms |
|---|---|---|
| R1 | Click a nested layer inside a frame: does selection land on the top-level frame, the nested frame, or the leaf? Enter, Shift+Enter, Tab behavior | selection model assumption |
| R2 | Drag a child inside an auto layout frame: indicator shape, insertion index near edges, Esc cancel, undo count after one drag | drag and undo assumptions |
| R3 | Scrub a numeric field then undo: number of steps | batching assumption |
| R4 | Type text, pause, type more, press Ctrl+Z: granularity | text session assumption |
| R5 | Zoom limits (minimum and maximum) | A2 and A3 values |
| R6 | Set min/max width on an auto layout frame; check API names `minWidth` etc. in a plugin console | assumption A5 in INTEROP_SPEC |
| R7 | Plugin: set shared plugin data on a node, duplicate it, read data on the copy | assumption A1 |
| R8 | Plugin: `fetch` POST to a test endpoint with `allowedDomains` and ACAO `*` | assumption A4 |
| R9 | Plugin: `loadFontAsync` for Noto Sans Thai and Sarabun | assumption A9 |
| R10 | Plugin: `JSON_REST_V1` export field names for auto layout | assumption A3 |
| R11 | Stitch: create a project in each mode and check the export menu for Copy to Figma | forum-reported mode dependence |

## 4. Assumptions

- Test runner and Playwright environment follow existing repo practice; no new dependency is chosen here.
- Timing values (1500 ms, 10 s, 600 ms, 1000 ms) are DECISIONS from `STATE_MODEL.md`, not Figma facts; tests assert them as configurable constants.
- Device widths 1280/1024/390 are our choice.
- Group R results may change Group A to G expectations; update the spec first, then the tests.

## 5. Known limitations

- No test in this file was executed; no implementation exists yet.
- Group R cannot be automated and requires a Figma account (a development plugin can run on any plan via the desktop app; see INTEROP_SPEC.md 2a).
- Elementor responsive key names (F6, K1) are not verified from the pages read.
- Visual fidelity (text wrapping differences between Figma and browsers) is not machine-testable.

## 6. MVP priority

- P0: groups A (A1 to A4, A7), B (B2 to B6, B8), C (C1 to C4), D (D1 to D9), E (E1 to E9), G (G1 to G9, G14 to G16), H (H1 to H5, H7), K1.
- P1: A5, A6, B7, B9, B10, C5 to C7, D10 to D13, E10, E11, F, G10 to G13, G17, H6, H8 to H12, K2, K3.
- P2: Group I (after plugin spike R6 to R10), Group J.
- Group R: run before freezing the interop schema.

## 7. Functional acceptance tests

Release gate for the editor MVP (all must pass):

1. All P0 tests pass in CI.
2. Fixture `page-basic.json` can be built from scratch in the browser using only palette, drag, and properties, then autosaved, reloaded, and compiled with no console errors.
3. One drag = one undo step; one undo restores selection and layout; ten drags + ten undos return the exact initial document (deep equality).
4. Two-tab conflict shows the banner and loses no data on either side.
5. Disabling all Figma/Stitch code paths changes none of the above results.

Release gate for interop (after the spike): I1 to I20 and J1 to J4 pass; R6 to R10 recorded; the INTEROP_SPEC assumptions A1, A3, A4, A5, A9 changed from ASSUMPTION to verified or the design adjusted.
