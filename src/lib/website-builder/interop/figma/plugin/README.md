# MarsOS Website Bridge for Figma

A development plugin for the optional Figma round trip of the MarsOS Website Builder. It works only with files: it reads a MarsOS export file and writes a MarsOS edits file. `networkAccess.allowedDomains` is `["none"]`, so the plugin cannot call Figma, MarsOS or any other server, and nothing leaves your machine unless you move the files yourself.

## NOT TESTED IN FIGMA

**This plugin has NOT yet been run inside the real Figma application.** Nobody had a Figma account while it was written. What is tested: the pure logic in `src/core.js` (planning the nodes, reading a snapshot back into an edits file) runs in Node against the real MarsOS import code (`core.test.ts`). What is not tested: everything in `src/main.js` and `ui.html`, that is every call to the `figma` API (frames, auto layout, fonts, variables, plugin data, text styles, undo) and the file download from the plugin window. Expect to fix small API details on the first real run. The first run should check at least: the frames look right, `getSharedPluginData("marsos", "id")` returns the MarsOS id, an edit made in Figma shows up in the edits file, and duplicated nodes keep their plugin data (assumption A1 in `INTEROP_SPEC.md`).

## Install (development plugin)

You need the Figma desktop app (macOS or Windows).

1. Download the plugin from MarsOS (Website Builder > the Figma hand-off, or `/api/website-builder/downloads/figma-plugin`) and unzip it. The folder holds `manifest.json`, `code.js`, `ui.html` and this file.
2. In Figma: Plugins > Development > Import plugin from manifest... and choose `manifest.json`.
3. Run it from Plugins > Development > MarsOS Website Bridge for Figma.

`code.js` is generated: `src/core.js` followed by `src/main.js`. After changing either file run `npx tsx scripts/wb-pack-bundles.ts`.

## The round trip

1. In MarsOS export the page for Figma. You get a `marsos.figma-exchange` JSON file.
2. In Figma run the plugin, choose that file and press **Import into Figma**. The plugin creates three frames next to each other (desktop 1440, tablet 768, mobile 390) with the same nodes in each:
   - containers are frames with auto layout (direction, gap, padding, alignment, wrap, sizing), text and headings are text nodes, buttons are a frame with one text, images are grey rectangles (the export file has no image bytes), unknown component types are empty placeholder frames;
   - design tokens become a variable collection `MarsOS Tokens` (colours and spacing) and text styles; colours that came from a token are bound to the variable. If variables are not available the raw values are used and a note is shown;
   - every node carries shared plugin data in the namespace `marsos`: `id` (the MarsOS node id), `type`, `bp`, `h` (hash of the exported props) and `par` (exported parent id), plus the exported props in `p`. Page frames also carry `doc`, `exp`, `rev`, `v` and `ids`.
3. Design in Figma: change text, colours, gap, padding, sizing, alignment, reorder or move nodes between containers, delete nodes. Keep the three frames on the same Figma page.
4. Press **Export edits**. The plugin reads the frames, compares them with what it created and downloads `marsos-figma-edits-<exportId>.json`. Nodes whose values did not change keep the same hash and are ignored by MarsOS.
5. In MarsOS import that file: it shows a review screen (accept, flag, conflict, reject) before anything is written to the page. Then push to WordPress from MarsOS as usual; Figma never talks to WordPress.

## What cannot come back

These are listed in the edits file as rejects (and in the plugin status area), never silently dropped: rotation, opacity other than 1, drop shadows and other effects, blurs, absolute positioning, masks, gradient and multiple fills, strokes that are not a uniform solid colour, mixed text styles inside one text node, auto layout switched off or switched to grid, baseline alignment, space-around / space-evenly justification, components and instances. Vectors, boolean shapes and other unsupported node kinds added in Figma are reported in the status area only.

## Behaviour worth knowing

- Fonts: the plugin loads the exported font and weight. If it is not available it tries the same family in Regular, then Noto Sans Thai, then Inter, and tells you which one was used. The exported family is kept for MarsOS, so a substituted font is not sent back as a font edit.
- A new frame / text / rectangle with an image fill becomes a new container / text / image proposal in MarsOS (always flagged for review). A text node named `H2:` ... `H6:` is proposed as a heading. New nodes and moves are read from the desktop frame only.
- A node deleted from the desktop frame is reported as removed (flagged for review in MarsOS).
- Container `align: stretch` is expressed as children that fill the cross axis; it comes back as stretch only while the children still do.
- Duplicated nodes: the copy whose parent is the exported parent keeps the MarsOS id, the others are treated as new nodes.
