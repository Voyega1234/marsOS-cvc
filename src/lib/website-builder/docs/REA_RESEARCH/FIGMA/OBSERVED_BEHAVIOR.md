# Figma editor behavior: what was observed, what was read, what was not reachable

Research date: 2026-11-29. Scope: only behavior that maps to a constrained website editor (component tree of nested flex containers and widgets that compiles to Elementor). Figma is a research target, never a runtime dependency.

## How to read the "basis" labels in this file

| Label | Meaning |
|---|---|
| REA-OBSERVED | A page was loaded in a browser through an `mcp__rea__*` tool and the result is recorded as REA Evidence with an ID. |
| DOCUMENTED | Read from an official Figma help article or developer doc through WebFetch/WebSearch. Nothing was observed in a running editor. It is the vendor's statement, not our observation. |
| THIRD-PARTY | Read from a blog, forum or GitHub repo that is not the vendor's official doc. Weakest source. |
| ASSUMPTION | Prior knowledge or inference. Not verified in this session. |
| NOT REACHABLE | Sits behind login or in a part of the product we are not allowed to use. Not observed, not guessed. |

Important honesty note: **no Figma editor session was observed.** The Figma editor requires an account, and the rules of this task forbid logging in. Every "editor behavior" below is DOCUMENTED, not REA-OBSERVED. The only REA-OBSERVED facts are the two page loads listed in section 1.1.

---

## 1. Observed behavior

### 1.1 REA-OBSERVED (the complete list)

| # | What was done | Result | REA Evidence ID (tool) |
|---|---|---|---|
| O1 | `mcp__rea__capture_browser_scenario`, headless Chrome (Chromium 158.0.8127.88), `goto https://www.figma.com/files`, waited 3 s, captured final URL. | The request was redirected to `https://www.figma.com/login?is_not_gen_0=true`. The file browser and editor are not reachable without an account. | `ev_83e6fce065eb197d616ecfd129a2efa621ce08d41dabbb0385a18a8f9f58e96f` |
| O2 | `mcp__rea__capture_browser_scenario`, same browser, `goto https://stitch.withgoogle.com/docs`, captured URL + accessibility tree. | Redirected to `https://stitch.google.com/docs`. The accessibility tree contains only `document > main > iframe`. The docs content is inside an iframe and no readable text was captured, so REA could not read the Stitch docs. WebFetch of the same URL also returned only the title "Stitch - Design with AI." | `ev_436f5f724c19c5cd3d98f487fea2508b30bec95a90a65070479c77f17633dc0e` |

REA tools used: only `mcp__rea__capture_browser_scenario`. `inspect_web_page`, `capture_web_screenshot` need an existing CDP target (loopback) and were not needed.

### 1.2 NOT REACHABLE (behind login), not guessed

These could not be observed and are therefore specified from documentation only:

- Real hover outline thickness, colors and timing; selection handle visuals.
- Exact drag-insertion indicator rendering in auto layout (docs say "blue indicator").
- Exact undo granularity of drags and text edits in the editor.
- Exact autosave latency, offline banner behavior.
- Zoom limits (min/max percentages).
- Properties panel exact layout and ordering.
- Figma Sites editor (breakpoint UI). Documentation only.
- Stitch editor UI, export menu, "Copy to Figma" button. Documentation, forum and third-party blogs only.

### 1.3 DOCUMENTED editor behavior (what the vendor says it does)

Canvas and viewport
- Zoom to fit = Shift+1, zoom to selection = Shift+2, zoom in/out = Shift+plus / Shift+minus; Cmd/Ctrl + scroll wheel zooms; trackpad pinch zooms; a custom percentage can be typed. [DOCUMENTED] https://help.figma.com/hc/en-us/articles/360041065034-Adjust-your-zoom-and-view-options (via search summary; the page itself was not fetched in full)
- Zoom min/max percentages: not stated in the sources read. [ASSUMPTION]

Selection
- Click selects the object; if it is inside a group or frame, the parent is selected by default. [DOCUMENTED] https://help.figma.com/hc/en-us/articles/360040449873-Select-layers-and-objects
- Double-click or Enter selects one level of nesting down. Cmd (Mac) / Ctrl (Windows) + click deep-selects a nested child. [DOCUMENTED] same source.
- Shift+Enter selects the parent; Tab / Shift+Tab move to next / previous sibling. [DOCUMENTED] https://help.figma.com/hc/en-us/articles/360041539473-Frames-in-Figma-Design and the selection article above.
- Marquee on empty canvas selects objects in the area; Cmd/Ctrl while marquee includes nested layers. [DOCUMENTED] selection article.
- Hovering a layer in the Layers panel draws a blue box on the canvas; can be turned off in Preferences. [DOCUMENTED] https://help.figma.com/hc/en-us/articles/360039831974-View-layers-and-objects-in-the-Layers-panel

Layer tree
- Children are nested inside their parent frame/group; a "Collapse layers" button collapses everything. [DOCUMENTED] layers article above.
- Rename, reorder-by-drag and drag-into-frame are not described in the layers article. Reordering with arrow keys or drag is described in the auto layout article. [DOCUMENTED, partial]
- Top-level frames sit directly on the canvas and cannot be nested; they are shown bold in the Layers panel. [DOCUMENTED] Frames article.

Auto layout interaction
- To add an object to an auto layout frame: drag it over the frame and use the blue indicator to choose the drop position. Objects too big for the parent cannot be added unless the modifier key is used. [DOCUMENTED] https://help.figma.com/hc/en-us/articles/31289464393751-Use-the-horizontal-and-vertical-flows-in-auto-layout
- To reorder a child: select it (deep-select with Cmd/Ctrl if nested), then use arrow keys or drag. Children inside an instance cannot be reordered. [DOCUMENTED] same.
- Dragging an object out of the frame removes it from the flow. [DOCUMENTED] same.
- Alignment: nine positions when gap is a number; gap can be Auto = Between (CSS `space-between`), Evenly, Around. [DOCUMENTED] same.
- Padding: uniform, per side, or CSS-style shorthand. A frame cannot shrink below its padding. [DOCUMENTED] same.
- Resizing per axis: Hug contents (auto layout frames and text only), Fill container (children of auto layout frames only), Fixed. Typing a size or resizing manually sets Fixed. If any child is Fill, a Hug parent becomes Fixed on that axis. [DOCUMENTED] https://help.figma.com/hc/en-us/articles/360040451373-Explore-auto-layout-properties
- Min/max width and height can be combined with Hug/Fill/Fixed. [DOCUMENTED] same.
- Wrap: horizontal and vertical flows only; items move to a new row/column when out of space. [DOCUMENTED] same.
- "Ignore auto layout" (absolute position): the object stays in the frame but out of the flow; constraints apply, other auto layout settings do not. [DOCUMENTED] same.
- Grid flow also exists (rows/columns, spans). [DOCUMENTED] same.

Responsive
- Figma Design files have **constraints** (how children respond when a parent frame is resized) but no breakpoints. [DOCUMENTED] Frames article; breakpoints concept absent from Figma Design docs read.
- **Figma Sites** (a separate product surface) has breakpoints: one primary breakpoint (usually desktop), optional secondary ones (tablet, mobile). Edits to the primary propagate to secondary breakpoints; edits in a secondary breakpoint apply to that breakpoint only. Min/max widths and Fill container control behavior between breakpoints. [DOCUMENTED] https://help.figma.com/hc/en-us/articles/33257143505175-Tips-for-creating-a-responsive-webpage-in-Figma-Sites

Undo and history
- Plugin changes are not added to undo history by default; one undo reverts everything the plugin did; `figma.commitUndo()` marks points the undo can stop at. [DOCUMENTED] https://developers.figma.com/docs/plugins/api/properties/figma-commitundo/
- Multiplayer undo: an undo modifies the redo history at the time of the undo and vice versa; principle "undo a lot, copy, redo back to present, document must not change". [DOCUMENTED] https://www.figma.com/blog/how-figmas-multiplayer-technology-works/
- Local property changes apply immediately without waiting for the server. [DOCUMENTED] same blog.

Document state and versions
- Document = tree of objects (root, pages, contents), each with an ID and properties (`Map<ObjectID, Map<Property, Value>>`); the server keeps the last value sent for each property of each object. [DOCUMENTED] multiplayer blog.
- Version history: checkpoints are added automatically, a new one every 30 minutes; named versions via Save to Version History (Cmd+Opt+S); Starter/drafts have 30 days of history; edit access is required to name, delete, restore. [DOCUMENTED] https://help.figma.com/hc/en-us/articles/360038006754-View-a-file-s-version-history (via search summary)

### 1.4 Interop surfaces observed in documentation (not in a running editor)

See `INTEROP_SPEC.md` for the full list with URLs. In short: Plugin API (read/write nodes), REST API (read-only for nodes), official Figma MCP server (`use_figma`, `html_to_figma`, `generate_figma_design`), Stitch MCP/SDK, Stitch ZIP export.

---

## 2. Verified technical facts (with source URLs)

"Verified" here means: stated in an official vendor document that was fetched in this session. It does not mean tested in a running system.

| Fact | Source |
|---|---|
| `layoutMode` accepts `NONE`, `HORIZONTAL`, `VERTICAL`, `GRID`; related props only apply for HORIZONTAL/VERTICAL: `primaryAxisSizingMode`, `counterAxisSizingMode`, `layoutWrap`, `primaryAxisAlignItems`, `counterAxisAlignItems`, `counterAxisAlignContent`, `paddingTop/Bottom/Left/Right`, `itemSpacing`, `counterAxisSpacing`, `itemReverseZIndex`, `strokesIncludedInLayout`. | https://developers.figma.com/docs/plugins/api/properties/nodes-layoutmode/ |
| `layoutSizingHorizontal/Vertical` accept `FIXED`, `HUG`, `FILL`; HUG only on auto layout frames and text; FILL only on children of auto layout frames. | https://developers.figma.com/docs/plugins/api/properties/nodes-layoutsizinghorizontal/ |
| `primaryAxisAlignItems`: `MIN`, `MAX`, `CENTER`, `SPACE_BETWEEN`, `SPACE_EVENLY`, `SPACE_AROUND`. | https://developers.figma.com/docs/plugins/api/properties/nodes-primaryaxisalignitems/ |
| `counterAxisAlignItems`: `MIN`, `MAX`, `CENTER`, `BASELINE` (BASELINE only on horizontal frames). | https://developers.figma.com/docs/plugins/api/properties/nodes-counteraxisalignitems/ |
| `layoutWrap`: `NO_WRAP` (default) / `WRAP`; `counterAxisSpacing` and `counterAxisAlignContent` require WRAP. | https://developers.figma.com/docs/plugins/api/properties/nodes-layoutwrap/ |
| `layoutPositioning`: `AUTO` (default) / `ABSOLUTE` (leaves the flow, constraints still apply). | https://developers.figma.com/docs/plugins/api/properties/nodes-layoutpositioning/ |
| `layoutGrow` 0 or 1 on children of auto layout. | https://developers.figma.com/docs/plugins/api/properties/nodes-layoutgrow/ |
| `clipsContent` controls whether children show outside the frame bounds. | https://developers.figma.com/docs/plugins/api/node-properties/ |
| `commitUndo()` semantics. | https://developers.figma.com/docs/plugins/api/properties/figma-commitundo/ |
| Elementor container Layout tab: Content Width (Boxed default / Full Width), Min Height, Direction (Row, Column, Row Reverse, Column Reverse), Justify Content (Flex Start, Center, Flex End, Space Between, Space Around, Space Evenly), Align Items (Flex Start, Center, Flex End, Stretch), Gap, Wrap, Align Content (only with Wrap), Overflow (Default, Hidden, Auto), HTML Tag. | https://elementor.com/help/container-layout-tab-settings/ (read from character offset 100000 of the page) |

---

## 3. Proposed internal implementation

This file only records evidence. The design that consumes it is in `EDITOR_SPEC.md`, `STATE_MODEL.md` and `IMPLEMENTATION_PLAN.md`. Rule used throughout: Figma behavior is copied only where the documentation gives it; where the documentation is silent, the spec says "decision" and is justified by the website-editor constraint, not by claiming Figma does it.

## 4. Assumptions

- A1. Zoom range in Figma is wide (prior knowledge: roughly 2% to 25600%). Not verified. The spec uses its own range.
- A2. Figma's editor undo groups one drag gesture and one text-editing session into one step. Not verified (doc only covers plugin undo).
- A3. Hover outline is a thin blue outline. Not verified in this session.
- A4. Autosave is continuous. The version-history article says the current version is kept up to date and checkpoints are added every 30 minutes, which supports continuous save but does not state a latency.

## 5. Known limitations of this research

- No logged-in editor session. All UI behavior is read, not seen.
- Several help pages returned partial text through the summarizing fetcher (the fetcher returns a model-written summary, not the raw page). Where a summary said "page does not cover X" it is recorded as unknown, not as "Figma does not do X".
- Stitch docs (stitch.google.com/docs) render inside an iframe and could not be read through REA or WebFetch; Stitch facts come from the official Google blog post, official GitHub repos (`google-labs-code/*`, "not an officially supported Google product" per the SDK README), a Google AI Developers Forum thread with staff replies, and third-party posts.
- Product names and plan rules change; dates: forum statements are Sept to Dec 2025, Figma agent/`use_figma` beta is current at 2026-11-29 per the Figma blog (date of blog not captured).

## 6. MVP priority

This file has no code. Priority for follow-up research: P1 close the "undo granularity" unknown by testing our own editor (not Figma); P2 have a human with a Figma account confirm the five NOT REACHABLE visuals if pixel parity ever matters (it should not).

## 7. Functional acceptance tests

For this evidence file:

1. Every claim in section 1.3 has a URL; a reviewer can open each URL and find the statement. Pass if no claim lacks a URL.
2. Section 1.1 lists exactly the REA captures performed; each Evidence ID is 64 hex characters prefixed `ev_`.
3. No statement in section 1.3 is labeled as seen in a live editor.
4. A reviewer who does have a Figma account can run the checks in `TEST_CASES.md` group G (reference comparison) and either confirm or correct each DOCUMENTED row.
