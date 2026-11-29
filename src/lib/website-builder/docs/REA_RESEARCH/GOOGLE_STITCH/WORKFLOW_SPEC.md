# Google Stitch - Workflow Spec (user interactions, states, contracts)

Evidence labels: see `OBSERVED_BEHAVIOR.md`. Research date 2026-11-29. The tree schema in section 3 is a proposal for MarsOS, marked `[ASSUMPTION]` because the real engine schema was not inspected.

## 1. Observed behavior

None. The logged-in Stitch workflow sits behind Google sign-in and an opaque iframe (`[REA ev_f7f45b8458e3fd8f6556f7f11cd9329ff3e3f2e7c1a7c561910ba34869e83ee6]`, `[REA ev_2eda828e1e0dbd92eb0841d138c681c0f9a1b96d648668862f25874ffc62934e]`). The workflow below is reconstructed from official posts and the SDK, and each step is labelled with its source.

## 2. Verified technical facts (with source URLs)

Documented Stitch workflow (reconstruction, source per step):

| Step | User action | System response | Source |
|---|---|---|---|
| S1 | Opens a project; states goal, feeling or inspiration, or adds image/text/code to the canvas | Design agent reads canvas context | https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-ai-ui-design/ |
| S2 | Sends a prompt (text, voice, image) | Screen generation, streamed to canvas live | stitch-updates post https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-updates/ |
| S3 | Optionally steers while streaming | Agent adjusts mid-generation | same |
| S4 | Requests variants (count, creative range, aspects) | N variant screens | SDK README https://github.com/google-labs-code/stitch-sdk |
| S5 | Edits a screen by prompt or element | Updated screen | SDK `Screen.edit`; 2026-03 post |
| S6 | Applies/extracts design system; imports DESIGN.md | Theme applied to selected screens | SDK `DesignSystem.apply`; design-md post |
| S7 | Clicks "Play" | Interactive prototype | 2026-03 post |
| S8 | Exports (DESIGN.md, code, Figma paste, AI Studio, Antigravity, Netlify) | Artifact in target | stitch-updates post; see `FEATURE_SPEC.md` 2.6 |
| Error | Service may answer `CLARIFICATION_REQUIRED` or `RATE_LIMITED` | Question or retry hint | SDK README error table |

Observed Stitch state transitions are not documented anywhere official. What the SDK implies: a call is request/response with a 300000 ms default timeout, so generation is a long-running call with success or typed error. `[DOC stitch-sdk README]`

## 3. Proposed internal implementation

### 3.1 Session states (MarsOS design engine)

```
EMPTY -> CONTEXT_READY -> BRIEF_DRAFT -> BRIEF_APPROVED -> DIRECTIONS_READY
 -> DIRECTION_CHOSEN -> SYSTEM_READY -> LAYOUT_DRAFT -> CRITIQUED -> REFINING
 -> VALIDATED -> ACCEPTED -> PUSH_READY
any state --error--> FAILED(retryable|needs_input)
```

| From | Event | To | Guard |
|---|---|---|---|
| EMPTY | add business info / references | CONTEXT_READY | at least one of: business text, URL, reference image, DESIGN.md |
| CONTEXT_READY | generate brief | BRIEF_DRAFT | none |
| BRIEF_DRAFT | brief asks questions | BRIEF_DRAFT (needs_input) | mirrors Stitch `CLARIFICATION_REQUIRED` |
| BRIEF_DRAFT | user approves | BRIEF_APPROVED | user action |
| BRIEF_APPROVED | generate directions | DIRECTIONS_READY | 1-5 directions |
| DIRECTIONS_READY | choose | DIRECTION_CHOSEN | exactly one |
| DIRECTION_CHOSEN | generate design system | SYSTEM_READY | lint passes (no errors) |
| SYSTEM_READY | generate layout | LAYOUT_DRAFT | tree schema-valid |
| LAYOUT_DRAFT | critique | CRITIQUED | report stored |
| CRITIQUED / any | refine(target node ids, instruction) | REFINING then VALIDATED | patch applies, version snapshot taken |
| VALIDATED | accept | ACCEPTED | validator zero errors |
| ACCEPTED | export to plugin push | PUSH_READY | MarsOS plugin only |

### 3.2 Input/output contracts `[ASSUMPTION]`

```
DesignContext   { projectId, business{name,industry,audience,offer}, language, references[{kind:'image'|'url'|'designmd',ref}], constraints{brandLock?,colors?,fonts?} }
DesignBrief     { goals[], audience, tone[], pages[{slug,purpose}], mustHave[], avoid[], openQuestions[] }
DesignDirection { id, name, rationale, moodWords[], paletteHint, typeHint, layoutPrinciples[] }
VariantRequest  { baseId, count:1..5, creativeRange:'REFINE'|'EXPLORE'|'REIMAGINE', aspects:Array<'LAYOUT'|'COLOR_SCHEME'|'IMAGES'|'TEXT_FONT'|'TEXT_CONTENT'> }
DesignSystem    { tokens{colors,typography,rounded,spacing,motion,components}, prose{sections}, designMd:string, lintReport }
WebsiteNode     { id, kind:'container'|'widget', widgetType?, settings{}, children[], meta{role?,notes?} }
PageTree        { pageSlug, root:WebsiteNode, tokensRef, version }
CritiqueReport  { findings[{nodeId?,rule,severity,message,suggestion}], score? }
RefinePatch     { targetNodeIds[], instruction, ops[{op:'set'|'insert'|'remove'|'move',path,value?}] }
ValidationReport{ errors[], warnings[], info[] }   // never throws
```

### 3.3 Rules

- Every AI stage returns JSON validated by `StructuredDesignValidator` before state change; on invalid output, one repair retry, then FAILED(retryable).
- Every accepted change snapshots a version (immutable); refine and variants never mutate a snapshot.
- Stitch is never called at runtime. External hand-off follows `INTEROP_SPEC.md`.
- Progress events per stage (`queued`, `running`, `streaming_partial`, `done`, `failed`) so UI can stream like Stitch/Lovable.

## 4. Assumptions

- A1 Reconstruction S1-S8 matches the live product; unverified by observation.
- A2 Variants and refine are separate calls on top of an immutable base `[ASSUMPTION]`.
- A3 MarsOS tree is Elementor-compatible (containers + widgets) as stated by coordinator; field names above are placeholders.
- A4 A 300 s timeout is too long for a serverless route; stages should be queue/job based `[ASSUMPTION]`.

## 5. Known limitations

- No observed state machine from Stitch; only the SDK error/timeout contract is verified.
- Streaming mid-steer behaviour in Stitch is described in one blog line only.
- Contracts in 3.2 are proposals; field names must be reconciled with the real engine schema.

## 6. MVP priority

| Priority | Item |
|---|---|
| P0 | States EMPTY..LAYOUT_DRAFT..VALIDATED..ACCEPTED, validator gate, version snapshots |
| P1 | Variants, targeted refine, critique |
| P2 | Needs-input clarification loop, progress streaming |
| P3 | Flow/prototype states |

## 7. Functional acceptance tests

| ID | Test | Pass |
|---|---|---|
| WF-1 | Try illegal transition (generate layout from EMPTY) | rejected with typed error |
| WF-2 | AI returns malformed tree | one repair retry, then FAILED(retryable); previous version intact |
| WF-3 | Refine with target node ids | only those nodes (and descendants) differ in diff |
| WF-4 | Variant request with count 6 or unknown aspect | VALIDATION error |
| WF-5 | Accept with validator error present | blocked |
| WF-6 | Brief contains openQuestions | state stays needs_input until answered or skipped |
