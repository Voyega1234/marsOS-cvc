# State model: document, selection, viewport, commands, autosave

Applies to the canonical website component tree. Basis labels are defined in `OBSERVED_BEHAVIOR.md`.

## 1. Observed behavior

DOCUMENTED Figma behavior that shaped this model (no live editor was observed):

- The document is a tree of objects, each with an ID and a property map; the server keeps the last value sent per property per object. Source: https://www.figma.com/blog/how-figmas-multiplayer-technology-works/
- Local changes apply immediately before the server confirms. Same source.
- Offline edits are reapplied on top of a fresh server copy on reconnect. Same source.
- Deleted objects are kept in the undo buffer of the client that deleted them, not on the server. Same source.
- Plugin edits form one undo step unless the plugin calls `commitUndo()`. Source: https://developers.figma.com/docs/plugins/api/properties/figma-commitundo/
- Version history: automatic checkpoint every 30 minutes, named versions, restore with edit access. Source: https://help.figma.com/hc/en-us/articles/360038006754-View-a-file-s-version-history
- Selection, hover and zoom are not part of version history (ASSUMPTION; consistent with how the docs describe history as file content).

## 2. Verified technical facts (with source URLs)

| Fact | URL |
|---|---|
| Object model `Map<ObjectID, Map<Property, Value>>`, last-writer-wins per property | https://www.figma.com/blog/how-figmas-multiplayer-technology-works/ |
| Multiplayer undo rewrites redo history at the time of undo | same |
| `commitUndo()` splits plugin undo steps | https://developers.figma.com/docs/plugins/api/properties/figma-commitundo/ |
| 30-minute checkpoints and named versions | https://help.figma.com/hc/en-us/articles/360038006754-View-a-file-s-version-history |
| `setPluginData` entry limit 100 kB (pluginId + key + value) | https://developers.figma.com/docs/plugins/api/properties/nodes-setplugindata/ |

## 3. Proposed internal implementation

### 3.1 Three separate states

| State | Persisted? | In undo? | Owner service |
|---|---|---|---|
| DocumentState (the tree) | yes, server | yes | DocumentStateManager |
| SelectionState | no | restored by undo/redo only | SelectionEngine |
| ViewportState | optional per-user localStorage | no | CanvasEngine |

```ts
// Document (canonical)
type NodeId = string;                       // stable, never reused (see INTEROP_SPEC id rules)
type Breakpoint = 'desktop' | 'tablet' | 'mobile';

interface WbNode {
  id: NodeId;
  type: string;                             // registry key: 'container' | 'heading' | 'text' | 'image' | 'button' | ...
  name?: string;                            // editor-only label
  props: { base: Record<string, unknown>; tablet?: Record<string, unknown>; mobile?: Record<string, unknown> };
  children: NodeId[];                       // order = flow order
  hidden?: boolean; locked?: boolean;       // editor flags
}

interface WbDocument {
  schemaVersion: number;
  revision: number;                         // server-owned, +1 on every accepted save
  rootId: NodeId;
  nodes: Record<NodeId, WbNode>;            // flat map; parent derived from children
  tokens: Record<string, unknown>;          // design tokens (colors, fonts, spacing)
  updatedAt: string;
}

// Selection (view state)
interface SelectionState { ids: NodeId[]; primary: NodeId | null; hoverId: NodeId | null; editingTextId: NodeId | null; }

// Viewport (view state)
interface ViewportState { breakpoint: Breakpoint; deviceWidth: number; zoom: number; scrollX: number; scrollY: number; }
```

Why a flat map plus `children` arrays: O(1) lookup by id, simple move = remove id from old parent's `children` and insert into the new one, and the same shape serializes cleanly for export (INTEROP_SPEC).

Invariants checked after every command (DocumentStateManager.validate): every id in any `children` exists in `nodes`; every non-root node has exactly one parent; no cycles; `canContain(parent.type, child.type)` from the registry; breakpoint override keys are known; sizing rules (`hug` only where allowed, `fill` only with a container parent).

### 3.2 Command pattern

```ts
interface Command {
  id: string;                               // uuid per execution
  label: string;                            // 'Move Button', 'Set gap'
  do(doc: WbDocument): WbDocument;          // pure: returns new document (structural sharing)
  undo(doc: WbDocument): WbDocument;        // pure inverse, built from a captured before-state
  mergeKey?: string;                        // commands with the same key may coalesce
  selectionBefore: SelectionState;
  selectionAfter: SelectionState;
  touched: NodeId[];                        // for incremental render and autosave
}
```

Concrete commands: `InsertNode`, `RemoveNode` (stores subtree), `MoveNode` (stores old parent + old index), `SetProps` (stores previous values for exactly the keys changed, per breakpoint), `Rename`, `SetHidden`, `SetLocked`, `ReplaceSubtree` (for Figma import), `BatchCommand(children[])` (do in order, undo in reverse order).

Undo captures **before-values at execution time**, not a diff computed later. This avoids the stale-undo problem Figma solves for multiplayer; we do not need that because there is one editor.

### 3.3 Batching rules (what is one undo step)

| Gesture / action | Steps | Rule |
|---|---|---|
| Drag a node to a new place | 1 | Pointer-down starts a transient `drag` session. Nothing is committed during moves (only an overlay indicator). Pointer-up commits one `MoveNode`. Esc or dropping on an invalid target commits nothing. A drop at the same parent and index commits nothing. |
| Scrub / slider / drag-resize on a numeric field | 1 | Live preview applies to a draft; pointer-up commits one `SetProps` with before = value at pointer-down. |
| Typing a number in a field | 1 per commit | Commit on Enter or blur; Esc reverts. Arrow-key stepping within 600 ms of each other for the same field coalesces (same `mergeKey`). |
| Text editing (heading/text/button label) | 1 per session | Session = focus to blur, or Esc. Inside a session, a pause of 1000 ms or a formatting action (bold, link) closes the current step and starts a new one. Undo while the caret is inside the field undoes the last text step, not a document step, until the session ends. |
| Insert from palette | 1 | One `InsertNode`. |
| Insert + immediate default edit by the same gesture | 1 | Wrap in `BatchCommand`. |
| Paste / duplicate | 1 | `BatchCommand` of inserts; new ids generated. |
| Import from Figma / Stitch / AI action | 1 | One `ReplaceSubtree` or `BatchCommand`, labeled with the source ("Import from Figma"). |
| Multi-select property change | 1 | `BatchCommand` of `SetProps`. |
| Switching breakpoint, zoom, selection, expand/collapse | 0 | View state; never creates a step. |
| Autosave, version checkpoint | 0 | Persistence is not an edit. |
| Revision-conflict reload | clears stacks | After replacing the document from the server, undo and redo stacks are cleared. |

Coalescing: when `push(cmd)` sees the top-of-stack command with the same non-empty `mergeKey` created less than the merge window ago, it replaces the top command by `merged = { do: cmd.do, undo: top.undo, label: cmd.label }` (before-state of the first, after-state of the last).

Stack limits: 200 steps; oldest dropped. Redo stack is cleared on any new command.

### 3.4 Selection after undo/redo

`undo()` sets `SelectionState = cmd.selectionBefore`, filtered to ids that still exist; `redo()` sets `selectionAfter`. This is what keeps "undo a move" visually obvious.

### 3.5 Autosave and revision-conflict protection

Client state: `localRevision` (the revision of the last server-confirmed document), `dirty` flag, `saving` flag, `pendingDoc`.

Algorithm:

1. After a committed command (not during drags), mark `dirty` and start or restart a 1500 ms debounce, max wait 10 s.
2. On fire, if `saving`, wait; else `saving = true` and send `PUT /documents/:id` with body `{ baseRevision: localRevision, document }` (snapshot) for the MVP. The body must stay under the host's request limit (this repo already hit a 4.5 MB body cap on another feature; see project memory "Article Lab save ติดเพดาน 4.5MB"). Images are referenced by URL/asset id, never inline base64.
3. Server, in one transaction: `UPDATE ... SET data = $new, revision = revision + 1 WHERE id = $id AND revision = $baseRevision RETURNING revision`. If zero rows: respond `409 { currentRevision, serverUpdatedAt }` (optionally the current document).
4. On `200 { revision }`: `localRevision = revision`; if new commands arrived while saving, `dirty` stays true and another save follows.
5. On `409`: stop autosave, keep the local document intact in memory, show a blocking banner with three actions: "Reload server version (discard my unsaved changes)", "Save mine as copy", "Review differences" (post-MVP). Never auto-overwrite. Never retry blindly with the new revision, because that would silently overwrite another tab's work.
6. Network failure: retry with exponential backoff (2, 4, 8, 16 s, max 60 s) with the same `baseRevision`; show "Offline, changes not saved". Warn on `beforeunload` while `dirty`.
7. Checkpoints (version history): server inserts a row `{ documentId, revision, data, label?, createdAt }` when (a) the last checkpoint is 30 minutes old and the doc changed, (b) before a push to WordPress, (c) before applying an import from Figma, (d) on user "Save version". Restore creates a new revision (never rewinds the counter).
8. Single-writer lock (post-MVP): optional soft lock (`editingSessionId`, heartbeat 30 s) to warn when a second tab opens.

Revision numbers are integers owned by the server; clients never invent them.

## 4. Assumptions

- Documents are small enough (well under 1 MB JSON) for full-snapshot saves in the MVP. If not, switch to operation logs `{ baseRevision, ops[] }` using the same 409 protocol.
- Postgres (as used elsewhere in this app) provides row-level transaction semantics for the conditional update.
- One user edits a document at a time; two tabs of the same user are the realistic conflict.

## 5. Known limitations

- No merge of concurrent edits. A conflict is resolved by choosing one side (MVP), unlike Figma's property-level merge.
- Undo stacks are lost on reload and after conflict reload.
- Text-edit undo inside a contenteditable relies on the browser's own undo; the design isolates it by tracking the session and creating our own step on session close.

## 6. MVP priority

- P0: flat document + invariants, Command with do/undo, MoveNode/SetProps/InsertNode/RemoveNode, drag and scrub batching, debounced autosave with `baseRevision` and 409 handling, selection restore on undo.
- P1: text-session batching, coalescing by `mergeKey`, checkpoints, named versions, offline retry/backoff.
- P2: operation-log saves, soft editing lock, diff-review UI for conflicts.

## 7. Functional acceptance tests

1. Execute `SetProps` then `undo` then `redo`: the document equals the original after undo and the edited one after redo (deep equality).
2. A drag of 50 pointer moves ending in one drop yields exactly one history entry.
3. Scrub of a gap from 8 to 40 through 30 intermediate values yields one history entry whose undo restores 8.
4. Typing "Hello world" with a 1.5 s pause after "Hello" yields two text steps; blur ends the session.
5. After undo, a new command empties the redo stack.
6. Two tabs open revision 5. Tab A saves (server 6). Tab B saves with `baseRevision 5` and receives 409; Tab B's local document is unchanged and nothing on the server changed.
7. The conditional update is atomic: two simultaneous saves with `baseRevision 5` produce exactly one 200 and one 409.
8. Conflict reload clears both stacks and sets `localRevision` to the server's revision.
9. `validate()` rejects a command that would create a cycle or place a container inside a button; the document is unchanged and the history has no new step.
10. Selection, hover, zoom and breakpoint changes never alter `revision` or the history length.
