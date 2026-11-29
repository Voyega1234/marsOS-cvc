# Interop specification: MarsOS component tree <-> Figma (and Google Stitch)

Decision driven by this document: an OPTIONAL round trip lets a designer adjust a page in Figma (or generate a start in Google Stitch), then bring the result back into the canonical component tree. The final site is always pushed to WordPress from MarsOS through its own plugin. **No runtime dependency on any Figma or Stitch API**: if Figma is unreachable, the editor, the compile step and the WordPress push work unchanged.

Basis labels (DOCUMENTED, THIRD-PARTY, ASSUMPTION, NOT REACHABLE) are defined in `OBSERVED_BEHAVIOR.md`. Nothing in this file was tested against a live Figma account; every statement is from official documentation fetched on 2026-11-29 unless marked.

## 1. Observed behavior

REA-OBSERVED (Evidence in `OBSERVED_BEHAVIOR.md` section 1.1):
- `https://www.figma.com/files` redirects to `https://www.figma.com/login`: the product cannot be driven logged-out. Evidence `ev_83e6fce065eb197d616ecfd129a2efa621ce08d41dabbb0385a18a8f9f58e96f` (`mcp__rea__capture_browser_scenario`).
- `https://stitch.withgoogle.com/docs` redirects to `https://stitch.google.com/docs`; docs content is inside an iframe and no text was readable. Evidence `ev_436f5f724c19c5cd3d98f487fea2508b30bec95a90a65070479c77f17633dc0e` (`mcp__rea__capture_browser_scenario`).

NOT REACHABLE (needs account): the Figma plugin runtime, any real import/export test, the Stitch editor and its export menu, the Stitch "Copy to Figma" button. These facts below are therefore DOCUMENTED or THIRD-PARTY only.

THIRD-PARTY observation of the Stitch export menu (a blogger who used it): the menu lists AI Studio, Figma, Jules, ZIP, copy code to clipboard, MCP, project overview, Instant Prototype; the ZIP contained `code.html`, `DESIGN.md`, `screen.png`. Source: https://dev.classmethod.jp/en/articles/new-stitch-ai-design/ (author tested only ZIP and AI Studio, not Figma copy).

## 2. Verified technical facts (with source URLs)

### 2a. Figma Plugin API

| Question | Answer | API names | Source |
|---|---|---|---|
| Create frames with auto layout from user-supplied JSON? | **Yes.** Plugins run arbitrary JS, so JSON can be turned into nodes. | `figma.createFrame()` (returns FrameNode, default white fill, 100x100, parented to current page), `layoutMode` = `NONE`/`HORIZONTAL`/`VERTICAL`/`GRID`, `itemSpacing`, `counterAxisSpacing` (needs `layoutWrap = 'WRAP'`), `layoutWrap`, `paddingTop/Right/Bottom/Left`, `primaryAxisAlignItems` (`MIN`,`MAX`,`CENTER`,`SPACE_BETWEEN`,`SPACE_EVENLY`,`SPACE_AROUND`), `counterAxisAlignItems` (`MIN`,`MAX`,`CENTER`,`BASELINE` horizontal only), `counterAxisAlignContent`, `layoutSizingHorizontal` / `layoutSizingVertical` (`FIXED`,`HUG`,`FILL`), `primaryAxisSizingMode`, `counterAxisSizingMode`, `layoutPositioning` (`AUTO`/`ABSOLUTE`), `layoutGrow` (0/1), `layoutAlign` (`STRETCH`/`INHERIT`), `clipsContent`, `minWidth`/`maxWidth`/`minHeight`/`maxHeight` | https://developers.figma.com/docs/plugins/api/properties/figma-createframe/ , https://developers.figma.com/docs/plugins/api/properties/nodes-layoutmode/ , https://developers.figma.com/docs/plugins/api/properties/nodes-layoutsizinghorizontal/ , https://developers.figma.com/docs/plugins/api/properties/nodes-primaryaxisalignitems/ , https://developers.figma.com/docs/plugins/api/properties/nodes-counteraxisalignitems/ , https://developers.figma.com/docs/plugins/api/properties/nodes-layoutwrap/ , https://developers.figma.com/docs/plugins/api/properties/nodes-layoutpositioning/ , https://developers.figma.com/docs/plugins/api/properties/nodes-layoutgrow/ , https://developers.figma.com/docs/plugins/api/properties/nodes-layoutalign/ |
| Sizing rules | HUG only on auto layout frames and text nodes; FILL only on children of auto layout frames; setting elsewhere throws. `layoutSizing*` is a shorthand that sets `layoutGrow`, `layoutAlign`, `primaryAxisSizingMode`, `counterAxisSizingMode` together. A frame cannot both fill and hug the same axis. | | https://developers.figma.com/docs/plugins/api/properties/nodes-layoutsizinghorizontal/ |
| Create text? | **Yes.** `figma.createText()` makes an empty text node; font must be loaded before setting `characters`. | `createText`, `loadFontAsync({family, style})` | https://developers.figma.com/docs/plugins/api/properties/figma-createtext/ , https://developers.figma.com/docs/plugins/api/properties/figma-loadfontasync/ |
| Font limits | `loadFontAsync` only loads fonts already available to plugins in the editor; it does not fetch fonts from the internet. A requested font that is not available cannot be loaded (what happens is on a separate Working-with-Text page not read). Thai text therefore needs a font Figma has. | | same |
| Image fills? | **Yes.** `figma.createImage(bytes: Uint8Array)` (PNG, JPEG, GIF; max 4096 x 4096 px) returns an `Image` with a `.hash`; set `node.fills = [{ type: 'IMAGE', imageHash, scaleMode: 'FILL' }]`. `figma.createImageAsync(url)` loads from a URL. Network/CORS can block image requests; embedding base64 avoids that. WebP and SVG are not in the supported list. | `createImage`, `createImageAsync`, `getSizeAsync()` | https://developers.figma.com/docs/plugins/api/properties/figma-createimage/ , https://developers.figma.com/docs/plugins/working-with-images/ |
| Custom per-node data? | **Yes, two kinds.** `node.setPluginData(key, value)` / `getPluginData(key)` / `getPluginDataKeys()`: private to the plugin ID, string values, entry (pluginId + key + value) max **100 kB**, empty string deletes, "Data will become inaccessible if your plugin ID changes." `node.setSharedPluginData(namespace, key, value)` / `getSharedPluginData`: namespace >= 3 alphanumeric characters, combined size of namespace + key + value max **100 kB**, readable by any plugin. Private data is "stored privately for stability, not security". | | https://developers.figma.com/docs/plugins/api/properties/nodes-setplugindata/ , https://developers.figma.com/docs/plugins/api/properties/nodes-setsharedplugindata/ |
| Export a selected tree back to JSON? | **Yes, two ways.** (1) Walk `figma.currentPage.selection` and read properties into your own JSON (full control). (2) `node.exportAsync({ format: 'JSON_REST_V1' })` returns an object "in the same format as the Figma REST API response" (has a `document` property). | `exportAsync` | https://developers.figma.com/docs/plugins/api/properties/nodes-exportasync/ |
| Send to an external HTTPS endpoint? | **Yes, with limits.** Plugins use the global `fetch()`. `manifest.json` `networkAccess.allowedDomains` must list the domain (or `"*"` with `reasoning`); `devAllowedDomains` for localhost/dev servers; domain not listed => blocked with a CSP error; patterns may start with http, https, ws, wss; `"none"` blocks all. Plugin iframes have a null origin, so the server must reply `Access-Control-Allow-Origin: *`. The docs show only GET examples; a POST is ordinary Fetch API and is **not explicitly documented** => test before relying on it. | `networkAccess`, `fetch` | https://developers.figma.com/docs/plugins/making-network-requests/ , https://developers.figma.com/docs/plugins/manifest/ |
| Required manifest fields worth knowing | `editorType` (`figma`, `figjam`, `dev`, `slides`, `buzz`), `documentAccess: "dynamic-page"` is required for new plugins (use async getters). | | https://developers.figma.com/docs/plugins/manifest/ |
| Private/development plugin without publishing? | **Yes.** Development plugins: Figma desktop app (macOS or Windows) > Plugins > Development > "Import plugin from manifest..."; help page lists access as "All plans". Sharing privately inside a company ("internal/private plugin", skips review) is available on Education (K-12 excluded for generative plugins), **Organization and Enterprise** plans. | | https://help.figma.com/hc/en-us/articles/360042786733-Create-and-manage-plugins , https://help.figma.com/hc/en-us/articles/4404228629655-Create-private-organization-plugins |
| Undo behavior of plugin edits | One user undo reverts everything the plugin did unless the plugin calls `figma.commitUndo()` between steps. | `commitUndo` | https://developers.figma.com/docs/plugins/api/properties/figma-commitundo/ |
| Variables | `figma.variables.createVariableCollection(name)`, `createVariable(name, collection, resolvedType)`, `setBoundVariableForPaint(paint, field, variable)`. Plan restrictions on modes and variables were **not** found in the pages read. | | https://developers.figma.com/docs/plugins/api/figma-variables/ |

### 2b. Figma REST API

| Question | Answer | Source |
|---|---|---|
| What can it read? | Files and nodes: `GET /v1/files/:key` (query `ids`, `depth`, `geometry=paths`, `plugin_data`, `version`; response includes `document`, `components`, `styles`, `version`, `lastModified`), `GET /v1/files/:key/nodes?ids=` (required `ids`), `GET /v1/images/:key` (renders nodes to jpg/png/svg/pdf, scale 0.01-4, render URLs expire after 30 days), `GET /v1/files/:key/images` (image fills by `imageRef`, URLs expire within 14 days). Scope `file_content:read`. Also comments, variables, dev resources, webhooks, versions. | https://developers.figma.com/docs/rest-api/file-endpoints/ , https://developers.figma.com/docs/rest-api/ |
| Auto layout properties in the returned JSON? | Expected (the REST node format mirrors plugin properties, and the plugin's `JSON_REST_V1` export is documented as REST-format), but the field list of the node-type reference was **not fetched** in this session. ASSUMPTION; verify with one real response before coding the REST path. | (not fetched) |
| Can it write nodes? | **No.** The only write endpoint on the file-endpoints page is `POST /v1/files/:file_key/duplicate` (scope `file_duplicate:write`, private OAuth apps on Enterprise only, copies the latest saved checkpoint). Other writes documented: comments, variables, dev resources, webhooks. No endpoint creates or edits nodes. | https://developers.figma.com/docs/rest-api/file-endpoints/ , https://developers.figma.com/docs/rest-api/ |
| Authentication | Personal access token ("as if they were the user who generated the token"), OAuth 2 apps, and plan access tokens (Organization/Enterprise admins; expiry up to 1 year). Scopes apply to tokens (e.g. `file_content:read`). | https://developers.figma.com/docs/rest-api/authentication/ |
| Plan/seat limits | Rate limits depend on seat type, endpoint tier and the plan of the file. Starter plan: Tier 1 (GET file, GET file nodes, GET images) = **20 requests per month for View/Collab seats**, 10 per minute for Dev/Full seats; Tier 2 5 or 25 per minute; Tier 3 10 or 50 per minute. Tokens are tracked per user and per plan. 429 returns `Retry-After`. Pro/Organization/Enterprise have higher limits (numbers not on the page read). | https://developers.figma.com/docs/rest-api/rate-limits/ |

### 2c. Official Figma MCP server (additional official channel)

| Tool | What it does | Limits | Source |
|---|---|---|---|
| `use_figma` | Creates, edits, deletes and inspects content in Design, FigJam, Slides, Specs files; works with existing components, variables and auto layout | Cannot add new images (use `upload_assets`); needs an MCP client; "will eventually be a usage-based paid feature, but is currently available for free during the beta period" | https://developers.figma.com/docs/figma-mcp-server/tools-and-prompts/ , https://www.figma.com/blog/the-figma-canvas-is-now-open-to-agents/ |
| `html_to_figma` (remote) | Converts a **self-contained** HTML document into design layers | HTML up to 50 MB; up to 20 elements per call, each its own frame; plain layers, no library components or variables; external links not loaded | same tools page |
| `generate_figma_design` (remote) | Sends live web UI to Figma | select MCP clients only | same tools page |
| `get_metadata` | Lightweight XML outline | IDs, names, types, positions, sizes only | same |
| `get_design_context` | Design context + code for a layer | defaults to React and Tailwind: generated code, not a structural export | same |
| Code to canvas / Chrome extension | Capture a coded screen as editable layers | "come in as plain Figma layers"; no mapping to library components or styles; imperfect for heavy JS, canvas, virtualized lists; plans: extension Professional+; MCP code-to-canvas Starter+ | https://help.figma.com/hc/en-us/articles/40826832449303-Turn-webpages-into-editable-design-layers |

### 2d. Google Stitch

| Direction | Mechanism | Evidence level and source |
|---|---|---|
| INTO Stitch: prompt text | Describe the UI in natural language; SDK `project.generate(prompt, deviceType?)` with `deviceType` `MOBILE`, `DESKTOP`, `TABLET`, `AGNOSTIC` | Official blog https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-ai-ui-design/ ; SDK repo (README says "not an officially supported Google product") https://github.com/google-labs-code/stitch-sdk |
| INTO: images, code as context | "bring your ideas regardless of the shape they take: images, text or even code" | Official blog (same). Google staff on the forum (Nov 12, 2025): only image files can be used as input; uploading .zip is not supported. https://discuss.ai.google.dev/t/exporting-stitch-to-figma/104903 |
| INTO: DESIGN.md | DESIGN.md is "an agent-friendly markdown file" to "export or import your design rules to or from other design and coding tools". Skill `manage-design-system` uploads a DESIGN.md and applies its themes; SDK `createDesignSystem(...)`, `designSystem.apply(...)` | Official blog; https://github.com/google-labs-code/stitch-skills ; SDK README. The DESIGN.md file format itself is not defined in those pages. |
| INTO: URL | Stitch can "extract a design system from any URL" | Official blog |
| INTO: local HTML/images | Skill `upload-to-stitch` sends local assets, images, mockups and HTML files into a Stitch project via the MCP server | https://github.com/google-labs-code/stitch-skills (README) |
| OUT: ZIP + code | ZIP contained `code.html`, `DESIGN.md`, `screen.png`; menu also had "copy code to clipboard" | THIRD-PARTY observation https://dev.classmethod.jp/en/articles/new-stitch-ai-design/ |
| OUT: Figma | "Copy to Figma" (clipboard). Staff statements: available in Rapid mode (previously "Standard"); not for designs created in other modes; switching an ongoing project to Rapid does not enable it, a fresh Rapid project is required; sometimes missing ("not intended behavior"). Fallback used by the community: download the code and import with a third-party plugin (html.to.design). | Google staff in forum thread https://discuss.ai.google.dev/t/exporting-stitch-to-figma/104903 (Sept to Dec 2025; may be outdated); the Google blog post does not mention Figma |
| OUT: API/SDK/MCP | SDK `screen.getHtml()` returns a download URL for the HTML, `screen.getImage()` a screenshot URL; MCP server exists ("recently released Stitch MCP server and SDK"); auth by `STITCH_API_KEY` or OAuth (`STITCH_ACCESS_TOKEN` + `GOOGLE_CLOUD_PROJECT`). Official setup page is https://stitch.withgoogle.com/docs/mcp/setup but it **could not be read** (iframe/SPA), so MCP tool names are NOT verified here. | Official blog; SDK README https://github.com/google-labs-code/stitch-sdk |
| OUT: AI Studio / Jules / Antigravity | "export your designs to developer tools like AI Studio and Antigravity" | Official blog |

Not found: an official statement of Stitch's HTML/CSS output being Tailwind (only third-party), and no official Stitch-to-Figma file format spec.

### 2c-bis. Mapping table: Figma auto layout <-> CSS flexbox <-> Elementor container concept <-> MarsOS field

Elementor column is limited to what https://elementor.com/help/container-layout-tab-settings/ lists (Content Width, Min Height, Direction, Justify Content, Align Items, Gap, Wrap, Align Content, Overflow, HTML Tag). Where Elementor behavior was not confirmed it is marked (A) = assumption.

| Concept | Figma (Plugin API) | CSS | Elementor container setting | MarsOS field | Round-trips? |
|---|---|---|---|---|---|
| Direction | `layoutMode`: `HORIZONTAL`, `VERTICAL` | `flex-direction: row` / `column` | Direction: Row / Column | `direction` | Yes. Figma `NONE` => rejected (no flow); `GRID` => rejected in MVP. Elementor Row Reverse / Column Reverse have no Figma equivalent (Figma has only `itemReverseZIndex`, a z-order flag) => keep MarsOS value untouched on import. |
| Justify (main axis) | `primaryAxisAlignItems`: `MIN`, `CENTER`, `MAX`, `SPACE_BETWEEN`, `SPACE_AROUND`, `SPACE_EVENLY` | `justify-content: flex-start / center / flex-end / space-between / space-around / space-evenly` | Justify Content: Flex Start, Center, Flex End, Space Between, Space Around, Space Evenly | `justify` | Yes, 1:1. Note Figma SPACE_AROUND doc says end gaps are half the inner gap, same as CSS. |
| Align (cross axis) | `counterAxisAlignItems`: `MIN`, `CENTER`, `MAX`, `BASELINE` (horizontal only) | `align-items: flex-start / center / flex-end / baseline` | Align Items: Flex Start, Center, Flex End, Stretch | `align` | Yes for three values. `BASELINE` has no Elementor option listed => flag. Stretch exists in Elementor but Figma expresses stretch per child (`layoutAlign: 'STRETCH'` / `layoutSizing* = FILL` on the cross axis): map container `align: stretch` to children cross-axis FILL on export; on import, if all children are cross-axis FILL, container `align: stretch` (flag as inferred). |
| Gap | `itemSpacing` (main axis), `counterAxisSpacing` (cross axis, only when `layoutWrap = 'WRAP'`); Auto gap = Between/Evenly/Around via `primaryAxisAlignItems` | `gap` / `column-gap` / `row-gap` | Gap (Elementor article lists "Gap"; separate column/row values are (A)) | `gap`, `rowGap` | Yes for numeric gaps. Figma "Auto" gap is the same as `justify between`; on import it is already captured by `justify`. |
| Padding | `paddingTop`, `paddingRight`, `paddingBottom`, `paddingLeft` | `padding` | Padding (Style tab / Advanced, (A)) | `padding` | Yes, px only. |
| Wrap | `layoutWrap`: `NO_WRAP`, `WRAP` | `flex-wrap: nowrap / wrap` | Wrap | `wrap` | Yes; horizontal and vertical flows only. |
| Align content (wrapped lines) | `counterAxisAlignContent` (needs WRAP) | `align-content` | Align Content (only when Wrap) | `alignContent` | Yes (values AUTO/SPACE_BETWEEN in Figma, (A) mapping to start/between). |
| Width/height fixed | `layoutSizingHorizontal = 'FIXED'` + `width` | `width: Npx` | Width (px, %, vw, depending on Content Width) | `widthMode: fixed`, `width` | Yes px; `%`/`vw` units do not exist in Figma => flag and keep MarsOS value if the Figma px value equals the px resolved at export. |
| Hug | `layoutSizingHorizontal = 'HUG'` (auto layout frames and text only) | `width: auto` / `fit-content`; flex item not growing | (default sizing) | `widthMode: hug` | Yes. |
| Fill | `layoutSizingHorizontal = 'FILL'` (children of auto layout only); = `layoutGrow: 1` on main axis, `layoutAlign: 'STRETCH'` on cross axis | `flex: 1 1 0` (main) / `align-self: stretch` (cross) | Flex item size options (A: Grow / Align Self are not confirmed in the pages read) | `widthMode: fill` | Yes. |
| Min/max size | `minWidth`, `maxWidth`, `minHeight`, `maxHeight` | `min-width` ... | Min Height confirmed; max width (A) | `minWidth` etc. | Yes px. (The `minWidth` property page returned 404; names are from the Figma help article "Min/max width and height", so API property names are ASSUMPTION.) |
| Overflow | `clipsContent: boolean` | `overflow: hidden` / `visible` | Overflow: Default / Hidden / Auto | `overflow` | Hidden and visible only; `auto` (scroll) has no Figma equivalent => unchanged on import. |
| Boxed width | none | inner wrapper `max-width` | Content Width: Boxed / Full Width | `contentWidth` | No Figma concept: stored only in MarsOS and in pluginData; never changed by Figma edits. |
| Absolute position | `layoutPositioning = 'ABSOLUTE'` | `position: absolute` | n/a in MVP | none | **Rejected** on import (flag; node stays out of the flow in Figma, ignored). |
| Order of children | child index in `children` | DOM order | element order | `children[]` | Yes. |
| Background | `fills`: SOLID `{r,g,b}` 0..1 + `opacity` | `background-color` | Style > Background | `background` token or color | Solid only. Gradient/multi-fill: flag, keep MarsOS value. |
| Border radius | `cornerRadius` (and per-corner) | `border-radius` | Border radius | `radius` | Yes. |
| Border | `strokes`, `strokeWeight` (per-side weights exist) | `border` | Border | `border` | Uniform solid inside/center stroke: yes; others flag. |
| Shadow | `effects` DROP_SHADOW | `box-shadow` | Box shadow | `shadow` | Single drop shadow yes; layer blur, background blur, inner shadow: flag (no safe CSS equivalence in MVP). |
| Opacity | `opacity` | `opacity` | Opacity | `opacity` | Yes. |
| Text content | `characters` | text node | Heading/Text Editor widget content | `text` | Yes if uniform style; mixed styles flagged. |
| Text style | `fontName`, `fontSize`, `lineHeight`, `letterSpacing`, `textCase`, `textAlignHorizontal`, `fills` | `font-*`, `line-height`, `letter-spacing`, `text-transform`, `text-align`, `color` | Typography | `font`, `size`, ... | Yes, but font family is limited to fonts Figma can load; export writes the original family to pluginData; import only changes the family if the Figma family differs from what export set. |
| Rotation | `rotation` | `transform: rotate` | not offered | none | **Rejected.** |
| Vector / boolean / mask | `VectorNode`, `BooleanOperationNode`, mask | `<svg>` | Image/SVG widget | none | **Rejected** (or rasterized as PNG via `exportAsync` and imported as an image asset with a flag). |
| Constraints | `constraints` | n/a | n/a | none | Ignored (not part of our model). |
| Components/instances | `ComponentNode`, `InstanceNode` | n/a | Elementor templates/global widgets | registry type | Export never creates Figma components; instances found on import are flattened with a flag. |

Properties that **cannot round-trip** (summary): absolute positioning, rotation, vector shapes, boolean ops and masks, gradients and multi-paint fills, layer/background blur and inner shadows, mixed text styles within one text node (partially: bold/italic/link spans could map to a rich text widget but are not in MVP), percentage and viewport units, Elementor boxed width, reverse directions, `overflow: auto`, baseline alignment, HTML tag, link URLs, alt text, CSS classes/IDs and every Elementor setting we do not model (these ride along in pluginData untouched).

## 3. Proposed internal implementation

### 3.1 Recommended architecture (summary)

```
MarsOS editor (canonical tree, revision N)
   |  Export: marsos.figma-exchange v1 JSON (+ asset files)       [no Figma API call]
   v
User opens Figma desktop, runs the MarsOS plugin (development plugin or private org plugin)
   plugin builds frames, writes sharedPluginData { id, type, hash } on every node
   designer adjusts layout, spacing, text, colors, order
   plugin "Export edits": reads selected frames, writes marsos.figma-edits v1 JSON
   |  Copy to clipboard / download file / (optional) POST to MarsOS import endpoint
   v
MarsOS Import: three-way compare vs the stored export snapshot -> review -> one undoable command
   |
Final push to WordPress: always from MarsOS (its own plugin), never from Figma
```

### 3.2 Direction A: MarsOS -> Figma (canonical tree to Figma nodes)

Official mechanism: **Figma Plugin API** (primary). Alternatives are listed in 3.5.

Exchange payload (`marsos.figma-exchange`, version 1):

```json
{
  "format": "marsos.figma-exchange", "version": 1,
  "docId": "doc_123", "exportId": "exp_9f31", "baseRevision": 42,
  "breakpoints": [{ "name": "desktop", "width": 1440 }, { "name": "tablet", "width": 768 }, { "name": "mobile", "width": 390 }],
  "tokens": { "color.primary": "#0a5cff", "space.4": 16, "font.body": "Noto Sans Thai" },
  "frames": {
    "desktop": { "id": "n_root", "type": "container", "name": "Page", "props": { "direction": "column", "gap": 0, "widthMode": "fill" }, "children": [ { "id": "n_a1", "type": "heading", "props": { "text": "...", "level": 2, "size": 40, "color": "{color.primary}" } } ] },
    "tablet": { "...": "same ids, props resolved for this breakpoint" },
    "mobile": { "...": "same ids" }
  }
}
```

Mapping rules, node by node:

| MarsOS | Figma node created by the plugin |
|---|---|
| `container` | `figma.createFrame()`; **clear the default white fill** (`fills = []`) unless the container has a background; set `layoutMode` (HORIZONTAL/VERTICAL), `itemSpacing`, paddings, alignments, `layoutWrap`, `clipsContent`, then `layoutSizingHorizontal/Vertical`. Order matters: set `layoutMode` before sizing modes, and append the node to its parent before setting `FILL` (FILL is only legal for children of an auto layout frame). |
| `heading`, `text` | `figma.createText()` after `await figma.loadFontAsync(font)`; set `characters`, `fontSize`, `fontName`, `lineHeight`, `letterSpacing`, `textAlignHorizontal`, fills; `textAutoResize` = height for wrapping text with fixed or fill width, width-and-height for hug. `level` (h1..h6) and HTML tag go to pluginData only. |
| `image` | `RectangleNode` (or frame) with `fills = [{ type:'IMAGE', imageHash, scaleMode:'FILL' }]` from `figma.createImage(bytes)` (PNG/JPEG/GIF, at most 4096 px) or `createImageAsync(url)`. SVG and WebP are converted to PNG/JPEG on the MarsOS side before export. Alt text and original asset id go to pluginData. Base64 in the JSON avoids CORS blocks but enlarges the file; for big pages ship a ZIP or load by URL with CORS enabled. |
| `button` | Auto layout `FrameNode` (hug, padding, fill, radius) containing one `TextNode`; href, target, rel in pluginData. |
| Design tokens | A variable collection `MarsOS Tokens` via `figma.variables.createVariableCollection` / `createVariable` (COLOR for colors, FLOAT for spacing/radius), colors bound to fills with `setBoundVariableForPaint`. Text styles for typography (API not fetched; ASSUMPTION `figma.createTextStyle`). If variables are unavailable in the user's plan or API, fall back to raw values and keep the token name in pluginData (`tok`). Tokens are one-way by default: edits to variable values in Figma are reported as "token changed" and require explicit accept. Modes: one mode only (plan limits on modes not verified). |
| Breakpoints | Three sibling top-level frames at 1440, 768 and 390 px wide (the widths in `BREAKPOINT_WIDTH`, `interop/figma/exchange-types.ts`) (Figma Design has no breakpoints; this is a naming convention, modeled after how Figma Sites keeps one primary and secondary breakpoints). Same node ids appear in each. |

Stable component IDs (the heart of the round trip):

- MarsOS node ids are immutable strings of 7 lowercase hex characters (the same id Elementor uses for the element, see `docs/COMPONENT_SCHEMA.md` §1), generated once, never reused after delete, never derived from tree position. The ids in the JSON examples of this file (`n_root`, `n_a1`, `n_b7`) are placeholders written before that decision; a real export carries the 7-hex id unchanged.
- Every Figma node the plugin creates gets: `node.setSharedPluginData('marsos', 'id', '<nodeId>')`, `'type'`, `'bp'` (breakpoint), and `'h'` = hash of the **Figma-side read-back** of its supported properties right after construction (see 3.3). Frame roots also get `'doc'` (docId), `'exp'` (exportId), `'rev'` (baseRevision), `'v'` (format version).
- **Why shared data and not private**: private pluginData "will become inaccessible if your plugin ID changes" (e.g. republish, or moving from development plugin to a private org plugin), and is unreadable by REST/other tools; shared data is keyed by our namespace `marsos`, survives a plugin ID change, can be read by the REST `plugin_data` option (ASSUMPTION about exact REST semantics) and by a second plugin. The cost: any plugin in the file can read it; it holds only ids and hashes, no secrets. Total per entry is far below the 100 kB cap.
- Bulky or non-visual attributes (href, alt, HTML tag, custom CSS class, Elementor settings we do not model) are **not** stored in Figma at all by default; MarsOS keeps them in the export snapshot and re-attaches them by id on import. This keeps the file clean and avoids the "duplicate node copies stale data" problem.
- Duplicates: if a designer duplicates a node, the copy carries the same `marsos id` (ASSUMPTION: plugin data is copied with the node). Import detects two Figma nodes with the same id: the one whose parent matches the exported parent keeps the id; others are treated as NEW nodes (flagged).
- Fallback if pluginData is lost (copy to another file, stripped): the plugin also appends nothing to names by default; import then offers "match by name path + type + index" as a flagged best-effort, never silently.

### 3.3 Direction B: Figma -> MarsOS (which edits map back)

Official mechanism: **Figma Plugin API** in the same MarsOS plugin ("Export edits"), reading nodes under the selected top-level frames. Output `marsos.figma-edits` v1:

```json
{ "format": "marsos.figma-edits", "version": 1, "docId": "doc_123", "exportId": "exp_9f31",
  "nodes": [ { "figmaId": "12:34", "marsosId": "n_a1", "bp": "desktop", "hashAtExport": "ab12", "hashNow": "cd34",
               "parentMarsosId": "n_root", "index": 2, "type": "heading",
               "figma": { "layoutMode": "VERTICAL", "itemSpacing": 24, "fontSize": 44, "characters": "..." },
               "rejects": [ { "code": "ROTATION", "value": 12 } ] } ],
  "added": [ { "figmaId": "12:99", "parentMarsosId": "n_root", "index": 3, "figma": { } } ],
  "removed": [ "n_b7" ] }
```

The plugin computes `hashNow` with the same function used at export. **A node with `hashNow == hashAtExport` is untouched and is ignored entirely**, even if Figma normalized values (rounding, font fallback). This is what keeps lossy mapping (fonts, units, gap rounding) from silently rewriting the site.

Edit classification on import:

| Class | Edits | Action |
|---|---|---|
| ACCEPT (auto-apply after review screen) | direction, justify, align, gap, padding, wrap, sizing mode (fixed/hug/fill) and px sizes, min/max, solid background color, corner radius, single drop shadow, opacity, text characters (uniform style), font size, line height, letter spacing, text align, text color, solid border, child reorder inside the same parent, move to another valid parent (per `ComponentRegistry.canContain`), hide/show (visible flag) | converted through `LayoutEngine.fromFigma` and registry field validators into `SetProps` / `MoveNode` inside one `BatchCommand` |
| FLAG (shown with a warning, off by default) | font family change, color that is not an existing token (offer "create token"), token value change, new node (frame/text/rectangle with image fill => container/text/image), deleted node, instance/component, `BASELINE` alignment, auto layout turned off on a frame (children keep x/y only; we cannot infer flow reliably), mixed text styles, gradient/multi-fill, stroke other than uniform solid, non-px units implied by FILL % ratios | user must tick each; unticked items are dropped |
| REJECT (never applied, listed in the report with a reason code) | `ABSOLUTE_POSITION` (layoutPositioning ABSOLUTE), `ROTATION`, `VECTOR`, `BOOLEAN_OP`, `MASK`, `BLUR`/inner shadow effects, `GRID_LAYOUT`, constraints, text on a path, plugin-unsupported node types, any edit in a locked MarsOS node | none |

New nodes: a Figma frame becomes a `container`, a text becomes `text` (or `heading` if the user marks it by naming `H2:`; otherwise `text`), a rectangle with an image fill becomes `image` (the plugin exports the image bytes with `exportAsync` or reads them via `figma.getImageByHash(hash).getBytesAsync()`), everything else is rejected. New nodes get fresh MarsOS ids on import (never reuse Figma ids), then the plugin-side id write-back happens only on the next export.

### 3.4 Conflicts with edits made in MarsOS meanwhile

MarsOS stores, per export, a **snapshot**: `{ exportId, baseRevision, nodes: { id -> { props(resolved per bp), parentId, index, figmaHash } } }` (kept server-side; never trusted from Figma).

Three-way compare per node and per property, with B = value in the export snapshot, F = value read from Figma now, C = value in the current MarsOS document:

| Case | Result |
|---|---|
| F == B (Figma did not change it) | Ignore; keep C. |
| F != B and C == B (only Figma changed) | Accept F (subject to ACCEPT/FLAG rules). |
| F != B and C != B and F == C | No-op (same change both sides). |
| F != B and C != B and F != C | **Conflict.** Default: keep C. Show F vs C in the review screen with "take Figma" per item. |
| Node removed in Figma, but C != B | Keep node; report. |
| Node removed in Figma, C == B | FLAG (delete requires a tick). |
| Node deleted in MarsOS after export, edited in Figma | Skip edit; report as "orphan edit". |
| Node moved in both | Conflict on parent/index; keep C. |
| Node added in MarsOS after export | Untouched (it is not in Figma). |

Whole-document protection reuses the editor's revision protocol (`STATE_MODEL.md`): the import is prepared against the current revision R; applying it is a normal save with `baseRevision = R`; if someone saved in between the server answers 409 and the preview is recomputed. Before applying, MarsOS writes a checkpoint (named version "Before Figma import <exportId>") so the whole import can be reverted from version history, and the import is a single `BatchCommand` labeled "Import from Figma", so one Ctrl+Z reverts it in the editor.

The bundle's `baseRevision` older than the current revision is **not** an error: it only means more three-way comparisons will be needed.

### 3.5 Transport options and which official mechanism each uses

| # | Direction | Mechanism (official) | Needs | Limits | Verdict |
|---|---|---|---|---|---|
| T1 | A and B | **Figma Plugin API**, JSON by clipboard/file (plugin UI textarea or download) | Figma desktop app; development plugin on any plan, or private plugin on Organization/Enterprise/Education | no network; manual copy; size limited only by browser clipboard/file | **Recommended default.** No dependency on any API at runtime, nothing leaves the user's machine except through the user. |
| T2 | A and B | Plugin API + `fetch` to a MarsOS HTTPS endpoint | `manifest.json` `networkAccess.allowedDomains` (MarsOS domain), CORS `Access-Control-Allow-Origin: *` on those endpoints, token entered by the user in the plugin UI | POST not shown in docs (test); the wildcard CORS means the endpoint must be authenticated by an unguessable one-time token in the URL or header, never by cookies | Optional convenience (one-click push/pull). |
| T3 | B only | **REST API** `GET /v1/files/:key/nodes?ids=...&plugin_data=...` | Figma personal access token or OAuth with `file_content:read`; file key + node ids | Read-only; Tier 1 rate limit (Starter View/Collab seat 20 requests per month); token is a secret to store; response field list for auto layout not verified here | Optional "pull by link" fallback if the designer cannot run the plugin; not required. |
| T4 | A only | Figma MCP `use_figma` | MCP client + agent; beta, later paid; cannot add images | non-deterministic (agent-written), ids not guaranteed | Not recommended for the round trip. |
| T5 | A only | Figma MCP `html_to_figma` / Chrome extension / `generate_figma_design` | remote MCP server or extension; Professional+ for extension | plain layers; no ids; 20 elements per call; no components | Preview-only; one-way. |
| T6 | B only | Dev Mode / MCP `get_metadata`, `get_design_context` | Figma Dev seat / MCP | metadata is ids, names, types, positions, sizes only; design context is generated React/Tailwind code | Not a structural import. |
| T7 | A or B | `.fig` file | none official | No public file-format specification or import API was found in the official docs read | Not used. |

### 3.6 Stitch in the pipeline

Stitch is treated as an **idea source**, not a participant in the canonical round trip:

- Into Stitch: send (a) the page brief as a prompt, (b) the MarsOS design tokens as a DESIGN.md (blog states import is supported), (c) a screenshot of the current page as image input. These are manual or SDK/MCP-driven and optional.
- Out of Stitch: take `code.html` + `DESIGN.md` + `screen.png` from the ZIP (third-party observation), or `screen.getHtml()` via the SDK, or Copy to Figma (flaky, mode-dependent) and then follow the Figma path with **no ids** (everything arrives as new nodes).
- A Stitch HTML file is parsed by a MarsOS "HTML importer" (own code, DOM walk: block elements with `display:flex` => container with mapped properties, headings/paragraphs/images/buttons => widgets; anything with absolute positioning, grid, or unknown tags is flagged). This importer is also the way to handle `html_to_figma`-style content. It is a separate feature from the Figma round trip and is post-MVP.
- Result is always inserted as a **new section** requiring review, never merged by id.

### 3.7 Server side (MarsOS)

- `POST /api/website-builder/documents/:id/figma/export` -> returns exchange JSON + creates snapshot row `{ exportId, docId, baseRevision, snapshot, createdAt }` (retained 90 days, DECISION).
- `POST /api/website-builder/documents/:id/figma/import/preview` body `marsos.figma-edits` -> returns the classified diff (ACCEPT / FLAG / REJECT / CONFLICT lists). No document change.
- `POST /api/website-builder/documents/:id/figma/import/apply` body `{ exportId, selections, baseRevision }` -> takes a checkpoint, applies one batch, returns new revision or 409.
- Plugin source lives in the repo (`figma-plugin/`), built and loaded by the user as a development plugin; no marketplace listing needed.
- No Figma credentials are stored by MarsOS in the recommended path (T1/T2). T3 stores a token per user, encrypted, and is off by default.

### 3.8 Fidelity: what is lost, unavoidable

Unavoidable (platform limits, not implementation choices):
1. Everything with no flow-layout equivalent: absolute position, rotation, vectors, masks, blur effects, grid layouts.
2. Units: Figma works in px; `%`, `vw`, `rem`, clamp() and Elementor's responsive size units collapse to px in Figma and cannot be recovered from Figma edits.
3. Real responsiveness: Figma Design files have no breakpoints; three separate frames approximate it, and Figma will not keep tablet and mobile in sync with desktop (Figma Sites does, but is a different product).
4. Fonts: Figma can load only fonts available to it (`loadFontAsync` does not fetch from the internet); a site font may display as a substitute in Figma, so visual review of type is approximate.
5. Rendering differences: Figma's text layout and line breaking differ slightly from browsers; designers see approximate wraps.
6. Anything semantic: HTML tags, heading levels, links, alt text, classes, SEO fields, Elementor settings MarsOS does not model; they stay in MarsOS and are re-attached by id; they cannot be edited from Figma.
7. Interactions and states: hover, animation, forms, dynamic data.
8. Pure Figma-side additions of unsupported node kinds (illustrations drawn with the pen tool) can only come back as rasterized images.

Avoidable with the design above: id loss (shared pluginData + snapshot), silent overwrites (hash gate + three-way), duplicated nodes, normalization noise.

## 4. Assumptions

- A1. Duplicating or copy-pasting a node inside the same file preserves its plugin data.
- A2. REST `plugin_data` query returns shared plugin data for a given namespace/plugin id (parameter exists in the docs; its exact semantics were not fetched).
- A3. The Figma REST node JSON includes auto layout properties with the same names as the plugin API (documented for `JSON_REST_V1` being REST-format; not verified field by field).
- A4. `fetch` in a plugin supports POST (standard Fetch API; docs show only GET).
- A5. Property names `minWidth`/`maxWidth`/`minHeight`/`maxHeight` exist on frames (help article confirms the UI feature; the API page returned 404).
- A6. Elementor flex item controls (grow, align-self), responsive suffix naming (`_tablet`, `_mobile`) and max width exist as in current Elementor versions (not confirmed in the pages read).
- A7. Figma variables work for a single mode on all plans where plugins run; no plan restriction was found in the pages read.
- A8. The Stitch ZIP structure and Tailwind output (third-party reports) are stable.
- A9. Thai-capable fonts (for example Noto Sans Thai, Sarabun) are available to plugins in Figma; not verified.

## 5. Known limitations

- Nothing was executed in Figma or Stitch. The first implementation step must be a spike (see tests I1 to I6) that confirms A1, A4, A5 and the font behavior before the schema is frozen.
- The development-plugin route requires the Figma desktop app (macOS/Windows) per Figma's help page; Figma in the browser can run published/org plugins only (ASSUMPTION).
- The `use_figma`/agent features are in beta and their pricing will change.
- The Stitch MCP tool names and setup could not be read; Stitch export to Figma is described by staff as mode-dependent.
- Private/internal plugin sharing needs Organization, Enterprise or Education; on lower plans each designer imports the plugin from a manifest file.
- Wildcard CORS for T2 is a security design constraint: do not expose cookie-authenticated endpoints to it.

## 6. MVP priority

- P0 (editor MVP): none of the Figma work. The editor must be complete without it.
- P1: export (A) with T1 transport: plugin builds frames for container/heading/text/image/button, writes shared pluginData, three breakpoint frames, tokens as variables.
- P1: import (B) preview with ACCEPT classes only (layout props, text, order), hash gate, snapshot, three-way compare, single undoable batch, checkpoint.
- P2: FLAG classes, new-node import, token edits, T2 one-click transport, HTML importer for Stitch output, T3 REST pull.
- P3: Figma components for repeated widgets, Elementor reverse directions.

## 7. Functional acceptance tests

Run once a Figma account and the plugin exist (full list with IDs in `TEST_CASES.md` group I):

1. Export a 3-level tree (container > container > heading + image + button). In Figma, frames have `layoutMode`, spacing, paddings equal to the tree; default white fill is gone; text shows with a loaded font; image fill present.
2. Every created node returns its MarsOS id from `getSharedPluginData('marsos','id')`.
3. Change `itemSpacing` of one frame and the text of one heading; "Export edits" lists exactly those two nodes as changed; all others have `hashNow == hashAtExport`.
4. Import preview classifies the gap and text edits as ACCEPT, with before/after values; apply creates one history step; one undo restores both.
5. Edit the same heading's text in MarsOS after export and in Figma differently: preview shows a CONFLICT, default keeps the MarsOS text.
6. Rotate a node and set one frame to ABSOLUTE in Figma: both appear as REJECT with codes `ROTATION` and `ABSOLUTE_POSITION` and nothing changes in MarsOS.
7. Duplicate a node in Figma: the copy is treated as a new node, the original keeps its id.
8. Delete a node in Figma: it appears as FLAG (removal), not applied unless ticked.
9. Revision protection: after preview, save in another tab; apply returns 409 and recomputes.
10. Disconnect from the network and unlink the Figma token: the editor, compile and WordPress push still work (no runtime dependency).
11. Plugin run with `networkAccess.allowedDomains = ["none"]` still works through clipboard/file (T1).
12. Stitch: import a ZIP's `code.html` through the HTML importer: containers/headings/images appear as new nodes in a review section; absolute-positioned elements are flagged.
