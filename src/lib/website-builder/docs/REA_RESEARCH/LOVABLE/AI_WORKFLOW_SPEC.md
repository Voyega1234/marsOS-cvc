# Lovable - AI Workflow Spec

Evidence labels: `[REA <id>]` observed with `mcp__rea__capture_browser_scenario`; `[FETCH <url>]` read through WebFetch (text read, not observed); `[DOC <url>]` official docs; `[ASSUMPTION]`. Research date 2026-11-29. Scope: public, logged-out only. The Lovable app is behind login and was never entered.

## 1. Observed behavior

| # | Observation | Evidence |
|---|---|---|
| L1 | Loading the Lovable landing page logged-out in Chromium 158 returned a Cloudflare bot challenge ("Performing security verification"). The page was NOT bypassed and no further browser capture of Lovable was attempted. | `[REA ev_be77ad520c5027dd87c491dd126372dea00c69d17ffdc2783918f12b9dc125ce]` (capture_browser_scenario) |

Everything else in this file is read from official docs, not observed.

Could NOT be observed (behind login or bot check): the chat panel, mode switcher, activity cards, preview toolbar, history panel, version bookmarks, credits meter, publish flow.

## 2. Verified technical facts (with source URLs)

Read from official docs at https://docs.lovable.dev (`[FETCH]`/`[DOC]`). The `/features/history` URL returned 404; the history facts come from the search summary of https://docs.lovable.dev/features/projects/history plus the projects overview, and are marked "summary".

### 2.1 Structure and modes

- Hierarchy: Account, Workspace, Project, Chats. `[DOC https://docs.lovable.dev]`
- Project chat has three modes: Chat (discuss, no changes, offers a "Start building" card), Plan (investigates, never modifies code, produces a plan card with Approve/Skip and "Save & approve"; plan revisions keep undo/redo), Build/Agent (implements and verifies). Option+P cycles modes. `[FETCH docs chat modes]`

### 2.2 Progress and control

- Progress shown as activity cards (file edits, commands, searches, browser tests, subagent research), each opening a Details timeline; a task list on large builds; "Working for" and "Credits used" in the More options menu. `[FETCH docs]`
- Stop button keeps work done so far and still charges for it. Follow-up messages are picked up at the next natural stopping point. "Try to fix" button on errors (10 free). `[FETCH docs]`

### 2.3 Preview and selection

- Live interactive preview with Desktop/Tablet/Mobile toggle, page selector, Refresh (Shift restarts the environment), Open in new tab. Failure messages: "Live preview couldn't start", "lost connection", "stopped responding"; preview can pause ("Still building?" / "Keep building"). Published version is a snapshot. `[FETCH docs]`
- Preview toolbar (replaced "Visual edits"): Select elements (Cmd/Ctrl multi-select or drag box; selection attached to chat as context), Edit text inline (100 free edits, refreshed after 24 h), Draw annotation, Comments. The docs do not explain how toolbar edits map to code. `[FETCH docs]`

### 2.4 History, instructions, prompting

- Every edit is a version; no save button. History panel has History and Bookmarks tabs. Revert is all-or-nothing and restores code only, not database data. "Revert and resend" by editing a past message. `[summary of docs history page]`
- Instructions (formerly "Knowledge"): workspace, project and personal levels, 10,000 characters each, always in context; precedence personal > project > workspace (generally). `[FETCH docs]`
- Prompting guidance: section-based prompts, real content, design direction in project instructions, one change at a time, bookmark working versions. `[FETCH docs]`

## 3. Proposed internal implementation

Map each Lovable idea to the MarsOS design engine (services in `../GOOGLE_STITCH/IMPLEMENTATION_PLAN.md`).

| Lovable pattern | MarsOS equivalent |
|---|---|
| Chat / Plan / Build modes | Three engine modes: Discuss (no tree changes), Plan (produce a change plan, require Approve), Apply (emit patches). Plan mode never mutates the tree; Apply requires an approved plan or an explicit "just do it" |
| Plan card with Approve/Skip | `ChangePlan {steps[], affectedNodeIds[], risks[]}` shown before Apply |
| Activity cards with Details | Stage events log: read context, generate system, validate, patch node X; each expandable to inputs/outputs and token cost |
| Task list for big builds | Page-by-page job list (home, services, contact) with per-page state |
| Stop keeps work | Cancellation keeps completed patches as a version; unfinished stage discarded; cost logged |
| Follow-up picked up at stopping point | Queue message; consume between stages |
| "Try to fix" | One-click repair run using the validator's report |
| Select elements attach as context | Click a node in the preview to attach its `nodeId` and subtree to the refine instruction |
| Inline text edit | Direct text edit writes a text-only patch with no AI call |
| Draw annotation / comments | Comment attached to a node id; later turned into a refine instruction |
| Desktop/Tablet/Mobile toggle | Preview at Elementor breakpoints `[ASSUMPTION: mobile <=767, tablet <=1024]` |
| Version per edit + bookmarks + revert | Immutable version per accepted change; named bookmarks; revert creates a new version rather than deleting history |
| Layered instructions (workspace/project/personal) | Brand/system rules layered: org defaults < client project < session; higher specificity wins; capped at 10k characters each as a context budget |
| Section-based prompting | Layout generator receives per-section briefs rather than one blob |

Cost and control: show running AI cost per run (project convention records cost in baht, fixed 33 THB/USD `[ASSUMPTION from owner memory index]`).

## 4. Assumptions

- A1 The docs describe the live product accurately; UI unobserved.
- A2 Credit counts, free-edit quotas (100, 10) are product pricing and are not copied into MarsOS.
- A3 The mapping of "Visual edits to code" is unknown (docs silent); MarsOS defines its own node-patch contract.
- A4 Lovable generates code (React); MarsOS generates a component tree. Only the interaction model transfers, not the output model.

## 5. Known limitations

- Cloudflare challenge blocked any browser observation; not bypassed (rules).
- History page 404 on one URL; facts partly from a search summary.
- Docs change frequently; labels may differ today.
- No Lovable terms-of-use review was done; do not copy text, prompts or branding.

## 6. MVP priority

| Priority | Item |
|---|---|
| P0 | Plan then Apply separation; activity log; version per accepted change; revert |
| P1 | Click-to-select node context; stop/cancel with partial keep; repair run |
| P2 | Inline text edit; annotations/comments; layered instructions |
| P3 | Bookmarks naming; per-page task list UI |

## 7. Functional acceptance tests

| ID | Test | Pass |
|---|---|---|
| LV-1 | In Plan mode, request a change | tree hash unchanged; plan card returned |
| LV-2 | Approve plan | patches applied; new version created; activity log lists each step |
| LV-3 | Stop mid-run | completed patches kept as version; remaining discarded; cost recorded |
| LV-4 | Select node, instruct "make this larger" | only subtree of node changes |
| LV-5 | Revert to version N | new version equal to N created; history intact |
| LV-6 | Instruction layers conflict | most specific layer wins; conflict surfaced in log |
| LV-7 | Message sent while running | processed at next stage boundary, not mid-stage |
| LV-8 | Inline text edit | no AI call; text-only diff |
