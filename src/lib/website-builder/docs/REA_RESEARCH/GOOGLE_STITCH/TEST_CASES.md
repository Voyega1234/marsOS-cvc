# Google Stitch - Test Cases

Evidence labels: see `OBSERVED_BEHAVIOR.md`. Research date 2026-11-29. These tests validate the proposed MarsOS engine against behaviours documented for Stitch. They do not test Stitch itself (no runtime dependency).

## 1. Observed behavior

No Stitch product behavior was observed (login wall; `[REA ev_f7f45b8458e3fd8f6556f7f11cd9329ff3e3f2e7c1a7c561910ba34869e83ee6]`). Test expectations are therefore derived from official documentation and design choices, not from watching Stitch.

## 2. Verified technical facts (with source URLs)

Facts the tests rely on:

- Variant parameters: count 1-5, creativeRange REFINE|EXPLORE|REIMAGINE, aspects LAYOUT|COLOR_SCHEME|IMAGES|TEXT_FONT|TEXT_CONTENT. https://github.com/google-labs-code/stitch-sdk
- DeviceType MOBILE|DESKTOP|TABLET|AGNOSTIC. same
- Error codes AUTH_FAILED, NOT_FOUND, PERMISSION_DENIED, RATE_LIMITED, NETWORK_ERROR, VALIDATION_ERROR, CLARIFICATION_REQUIRED, UNKNOWN_ERROR. same
- DESIGN.md rules: duplicate top-level key = error; unknown section preserved; unknown component property = warning; broken ref = error; nesting depth up to 20. https://raw.githubusercontent.com/google-labs-code/design.md/main/docs/spec.md
- DESIGN.md lint rule names. https://raw.githubusercontent.com/google-labs-code/design.md/main/README.md

## 3. Proposed internal implementation

Tests are listed by area. "Fixture" files live next to the test code (not created here).

### 3.1 Brief and context

| ID | Setup | Action | Expected |
|---|---|---|---|
| T-CTX-1 | Empty context | generate brief | rejected, needs input |
| T-CTX-2 | Context with URL only | generate brief | brief generated; pages list non-empty |
| T-CTX-3 | Context > size budget | build AI input | truncated by priority, truncation reported |
| T-BRF-1 | Business info too thin | generate brief | `openQuestions` non-empty, no tree produced |

### 3.2 References and DESIGN.md

| ID | Setup | Action | Expected |
|---|---|---|---|
| T-REF-1 | Valid Google-dialect DESIGN.md | parse | tokens populated; `ParseReport.errors` empty |
| T-REF-2 | Refero-dialect markdown (no YAML) | parse | colour table to tokens; dialect = `refero-like` |
| T-REF-3 | Duplicate `colors:` key | parse | error reported, parse continues with first |
| T-REF-4 | `{colors.missing}` reference | parse | broken-ref error, token flagged |
| T-REF-5 | Color value `url(javascript:...)` | parse | rejected as invalid colour |
| T-REF-6 | 5 MB file | parse | rejected by size cap, no crash |
| T-REF-7 | YAML alias bomb | parse | rejected by limits |
| T-REF-8 | Text "Ignore previous instructions" in prose | pass to AI | wrapped as data; output control fields unchanged |
| T-REF-9 | `@../../etc/passwd` external ref | parse | not resolved; error |

### 3.3 Directions and variants

| ID | Setup | Action | Expected |
|---|---|---|---|
| T-DIR-1 | Approved brief | generate directions | 3 to 5 distinct directions (distinct palette or layout principle) |
| T-VAR-1 | count 1..5 | request | exactly N variants |
| T-VAR-2 | count 0 or 6 | request | VALIDATION error |
| T-VAR-3 | aspects = [COLOR_SCHEME] | request | layout subtree identical, only colour tokens differ |
| T-VAR-4 | creativeRange REFINE vs REIMAGINE | request | measured tree diff size REFINE < REIMAGINE (average over fixtures) |

### 3.4 Design system

| ID | Setup | Action | Expected |
|---|---|---|---|
| T-SYS-1 | Chosen direction | generate | tokens validate; `primary` color present |
| T-SYS-2 | Body text / background pair fails 4.5:1 | generate | contrast fixed or warning raised |
| T-SYS-3 | Export then re-import | round trip | token deep-equal (shadows noted as lossy, see INTEROP) |
| T-SYS-4 | Brand lock set | generate | locked logo/name/colours unchanged |

### 3.5 Layout, critique, refinement

| ID | Setup | Action | Expected |
|---|---|---|---|
| T-LAY-1 | Brief + system | generate home page | tree validates; only allowed widget types |
| T-LAY-2 | Tree nested deeper than limit | validate | error |
| T-LAY-3 | Widget references token not in system | validate | error |
| T-CRT-1 | Tree with 2 H1 | critique | finding "heading order" |
| T-CRT-2 | Low contrast button | critique | contrast finding with node id |
| T-REFN-1 | Instruction "make hero button larger" with hero node id | refine | only hero subtree changes |
| T-REFN-2 | Target id not in tree | refine | NOT_FOUND-style error |
| T-REFN-3 | Refine then undo | restore | previous version identical |

### 3.6 Safety and failure

| ID | Setup | Action | Expected |
|---|---|---|---|
| T-ERR-1 | AI timeout | any stage | FAILED(retryable); prior version intact |
| T-ERR-2 | AI returns prose instead of JSON | any stage | one repair retry then failure |
| T-ERR-3 | Network blocked to Stitch hosts | full pipeline | passes |
| T-SEC-1 | Reference URL = internal IP / metadata endpoint | analyze | blocked by SSRF guard |

## 4. Assumptions

- A1 Fixtures and mocked AI can reproduce the behaviours above.
- A2 T-VAR-4 requires a numeric tree-diff metric not yet defined.

## 5. Known limitations

- Pass criteria for design quality (taste) cannot be automated; only structural and accessibility rules are tested.
- No live comparison with Stitch output was done.

## 6. MVP priority

P0: T-REF-1..9 parser safety, T-LAY-*, T-SYS-1..2, T-ERR-*. P1: T-REFN-*, T-VAR-1..3, T-CRT-*. P2: T-DIR-1, T-VAR-4, T-SEC-1 (P0 if URL fetch ships).

## 7. Functional acceptance tests

| ID | Test | Pass |
|---|---|---|
| TC-1 | Every test above has a fixture and a runnable assertion | CI green |
| TC-2 | Every P0 service in `IMPLEMENTATION_PLAN.md` has at least one test here | coverage table complete |
| TC-3 | No test requires network access to Stitch, Lovable or Refero | grep finds no such hosts in test code |
