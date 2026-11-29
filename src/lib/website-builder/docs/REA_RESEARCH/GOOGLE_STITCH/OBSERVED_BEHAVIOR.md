# Google Stitch - Observed Behavior

Research date: 2026-11-29. Scope: public, logged-out behavior only. No login, no auth bypass, no scraping.

Evidence labels used in every file of this research set:

- `[REA <evidence_id>]` = observed with an REA tool (`mcp__rea__capture_browser_scenario`, Chromium 158.0.8127.88, headless, logged-out, no storage).
- `[FETCH <url>]` = page text read through the WebFetch text extractor (read, not observed in a browser).
- `[DOC <url>]` = official Google / vendor documentation, blog or open repository.
- `[3P <url>]` = third-party article. Lower trust. Never used alone for a "verified" claim.
- `[ASSUMPTION]` = written from prior knowledge or inference. Not verified.

## 1. Observed behavior

What REA actually saw, and nothing more.

| # | Observation | Evidence |
|---|---|---|
| O1 | `https://stitch.withgoogle.com/` answers HTTP 302 to `https://stitch.google.com/`. `https://stitch.withgoogle.com/docs/mcp/setup` redirects to `https://stitch.google.com/docs/mcp/setup`. | `[FETCH https://stitch.withgoogle.com/]` (redirect reported by the fetch tool) |
| O2 | Loading `https://stitch.google.com/` logged-out in Chromium: the document loads and the accessibility tree is only `document > main > iframe`. No headline, buttons, mode names or links are exposed to the tree. The marketing text is therefore NOT observable with REA. | `[REA ev_f7f45b8458e3fd8f6556f7f11cd9329ff3e3f2e7c1a7c561910ba34869e83ee6]` (capture_browser_scenario, accessibility at end) |
| O3 | Network on that load (330 events): `GET https://stitch.google.com/`, `GET /_/Nemo/manifest.json`, `/_/Nemo/data/batchexecute` (Google internal RPC), two `.mp4` files from `storage.googleapis.com/gweb-gemini-cdn/...`, a companion app host `app-companion-430619.appspot.com` (about 240 events), fonts, `apis.google.com`, Google Tag Manager and Google Analytics. Request/response bodies were not captured. | same evidence id as O2 (events: network) |
| O4 | `https://stitch.google.com/docs/mcp/setup` logged-out: accessibility tree again only `document > main > iframe` after 5 s. Docs body is not readable by REA or by WebFetch (both returned only the page title "Stitch via MCP - Stitch Docs"). | `[REA ev_2eda828e1e0dbd92eb0841d138c681c0f9a1b96d648668862f25874ffc62934e]`, `[FETCH https://stitch.google.com/docs/mcp/setup]` |
| O5 | `https://stitch.google.com/docs` and `/` returned only the title "Stitch - Design with AI" to the fetch tool. | `[FETCH https://stitch.google.com/docs]` |

### Cannot be observed (behind login or rendered inside an opaque iframe)

The following were NOT observed and are not claimed as observed anywhere in this research set. They exist only as documented or reported behavior:

- The prompt box, mode/model picker, canvas, agent panel, "Agent manager", project list.
- Image / screenshot / wireframe upload UI.
- Variations UI, targeted edit UI, "Play" preview, version history UI.
- Export menu (Figma, code, AI Studio, Antigravity, Netlify) and its exact labels.
- Design System panel, "Import from Website", DESIGN.md import/export buttons.
- Quotas, rate limits, pricing.

Reason: the product requires a Google account sign-in and the logged-out page is an opaque iframe shell. Per the rules, no login was attempted and nothing was bypassed.

## 2. Verified technical facts (with source URLs)

Only facts read in official or first-party sources. Full list is in `FEATURE_SPEC.md` section 2; the facts that matter for "what was seen" are:

- Stitch is a Google Labs product. First announced 2025-05-20 as an experiment turning prompts and images into UI and frontend code. `[DOC https://developers.googleblog.com/stitch-a-new-way-to-design-uis/]`
- 2025-12-10: Gemini 3 and "Prototypes" (stitch screens together on a canvas). `[DOC https://blog.google/technology/google-labs/stitch-gemini-3/]`
- 2026-03-18: "vibe design" update: infinite canvas, design agent, Agent manager, voice, DESIGN.md, extract design system from any URL, MCP server + SDK + skills, export to AI Studio and Antigravity. `[DOC https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-ai-ui-design/]`
- 2026-04-21: DESIGN.md draft spec open-sourced at `https://github.com/google-labs-code/design.md` (Apache-2.0). `[DOC https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-design-md/]`
- 2026-05-19 (Google I/O): Stitch streams work to the canvas; steerable "Stitch Agent"; shareable link via Google AI Studio; export to Antigravity; publish via Netlify. `[DOC https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-updates/]`
- Programmatic access: `@google/stitch-sdk` (Apache-2.0, "not an officially supported Google product"), MCP endpoint `https://stitch.googleapis.com/mcp`. `[DOC https://github.com/google-labs-code/stitch-sdk]`
- Figma path: paste to Figma, powered by code.to.design (divRIOTS). `[3P https://divriots.com/blog/divriots-powers-google-stitch-export-feature]` (vendor of the converter; Google's May 2025 post also lists "Paste to Figma").

## 3. Proposed internal implementation

Nothing is built from observation O1-O5, because they carry no product behavior. Consequence for the design: every Stitch-derived requirement in this set is built from official documentation, not from watching the UI. The team should record a manual, logged-in walkthrough as a follow-up (see section 5) before treating any UI-label as final.

## 4. Assumptions

- A1 `[ASSUMPTION]` The in-app behavior matches what the May 2026 and March 2026 posts describe. Product UIs change weekly.
- A2 `[ASSUMPTION]` `app-companion-430619.appspot.com` is a Google-hosted companion service of the Stitch client. Its purpose was not inspected.

## 5. Known limitations

- Logged-out Stitch pages are an opaque iframe. REA's accessibility capture cannot see inside it. A DOM or network-body capture of the iframe was not attempted because it would not reveal the logged-in product, and body capture was left off by default.
- The docs site (`/docs/...`) is client-rendered and returned no text through two independent readers. Content of the official MCP setup page is therefore not quoted anywhere; MCP facts come from the SDK repository README.
- REA scenario tool does not accept a scenario-level timeout; scenarios ended normally.
- Follow-up recommended (needs the owner, not done here): a logged-in manual walkthrough with screen recording, capturing export menu labels, mode names and quota text.

## 6. MVP priority

P0 for the team: do NOT spend time trying to observe Stitch further logged-out. Use the official documents as the contract. P2: manual logged-in walkthrough by the owner to confirm UI labels.

## 7. Functional acceptance tests

| ID | Test | Pass condition |
|---|---|---|
| OB-1 | Re-run the REA scenario against `https://stitch.google.com/` | Accessibility tree is still iframe-only, OR newly exposes text; if text appears, update section 1 with the new evidence id |
| OB-2 | Check that no file in this research set labels a claim `[REA ...]` unless it appears in section 1 of this file or in the Refero evidence list | grep finds no violations |
| OB-3 | Check that every claim in section 1 "Cannot be observed" is absent from any "Observed behavior" section across the set | no violations |
