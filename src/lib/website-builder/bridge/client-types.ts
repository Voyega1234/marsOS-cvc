/**
 * Types of the MarsOS Website Bridge client. Spec: docs/BRIDGE_API.md §2-§5.
 * Nothing here is secret: credentials live only inside the client closure.
 */
import type { Manifest, PackagePart } from "../elementor/site-types";

/** Same shape as the global `fetch`; production passes the module's protected fetch, tests a fake. */
export type FetchLike = (url: string, init?: BridgeRequestInit) => Promise<Response>;

/** `RequestInit` plus the per-request time limit the client wants (ms). An adapter may use it; a plain fetch ignores it. */
export type BridgeRequestInit = RequestInit & { timeoutMs?: number };

export interface BridgeClientOptions {
  /** Site address without `/wp-json`, e.g. "https://client.example". */
  baseUrl: string;
  username: string;
  /** WordPress Application Password. Only ever put into the Authorization header. */
  appPassword: string;
  fetchImpl: FetchLike;
  /** Default: setTimeout. Tests inject a fake. */
  sleep?: (ms: number) => Promise<void>;
  /** Default: Date.now. */
  now?: () => number;
  /** Idempotency-Key factory. Default: crypto.randomUUID. */
  newKey?: () => string;
  /** Retries after the first attempt for network errors and 5xx. Default 2. */
  maxRetries?: number;
  /** Retries after the first attempt for 429. Default 3. With 0 a 429 is thrown at once as BridgeError E_RATE_LIMIT (with `retryAfterMs`), without sleeping. */
  maxRateLimitRetries?: number;
  /** Own request pacing, requests per rolling minute. Default 50 (plugin allows 60). */
  maxRequestsPerMinute?: number;
  /** Per-request timeout. Default 20 s; `step` always gets at least 30 s. */
  timeoutMs?: number;
}

export type JobState =
  | "receiving"
  | "validating"
  | "snapshotting"
  | "applying"
  | "verifying"
  | "done"
  | "failed"
  | "rolled_back"
  | "cancelled";

export const TERMINAL_STATES: readonly string[] = ["done", "failed", "rolled_back", "cancelled"];

export interface BridgeErrorInfo {
  code: string;
  message: string;
  details?: unknown;
}

/** `POST /import` `begin` answer (201). `expect` = manifest file paths the bridge waits for. */
export interface ImportBeginResult {
  jobId: string;
  state: string;
  maxPartBytes: number;
  expect: string[];
}

export interface ImportBeginInput {
  manifest: Manifest;
  mode: ImportMode;
  /** Import over client edits (E_DRIFT). Default false. */
  force?: boolean;
}

/** `POST /import` `part` answer (200): paths received so far and still missing. */
export interface ImportPartResult {
  received: string[];
  missing: string[];
}

/** `POST /import` `commit` answer (202). A repeated commit answers the current state. */
export interface ImportCommitResult {
  state: string;
}

/** `POST /import` `step` answer (200) after ONE step call (the plugin works up to its step budget). */
export interface ImportStepResult {
  state: string;
  progress: { done: number; total: number };
  /** "" when the bridge names no unit. */
  unit: string;
  elapsedMs: number;
  error: BridgeErrorInfo | null;
  /** state is one of TERMINAL_STATES. */
  terminal: boolean;
}

export type { PackagePart };

export interface BridgeStatus {
  bridgeVersion: string;
  api: number;
  site?: { url: string; name: string };
  connection?: { pinned: boolean; pinUserId?: number; pinnedAt?: string };
  activeJob?: unknown;
  lastImport?: { jobId: string; state: string; packageHash?: string; finishedAt?: string } | null;
  /** Managed pages that exist. `state` and `modifiedAt` need bridge 0.2.0; `drift` is `state === "changed"`. */
  pages?: Array<{ wpId: number; marsosPageId: string; status: string; state?: PageDriftState; pushedSha256?: string | null; currentSha256?: string | null; drift: boolean; modifiedAt?: string }>;
  /** Managed pages that were deleted (or trashed) in WordPress. Bridge 0.2.0. */
  deletedPages?: Array<{ wpId: number; marsosPageId: string; status: string | null; state: "deleted" }>;
  driftSummary?: { changed: number; deleted: number; unchanged: number; unknown: number };
  kit?: { id: number | null; pushedSha256?: string | null; currentSha256?: string | null; state?: PageDriftState; drift: boolean };
  [key: string]: unknown;
}

/** `unknown` = the page has no import baseline yet (nothing to compare against). */
export type PageDriftState = "unchanged" | "changed" | "unknown";

/** `GET /status` read as a drift report (BRIDGE_API §3.1). */
export interface DriftReport {
  pages: Array<{ wpId: number; marsosPageId: string; status: string; state: PageDriftState | "deleted"; modifiedAt?: string }>;
  summary: { changed: number; deleted: number; unchanged: number; unknown: number };
  kit: { state: PageDriftState } | null;
  /** True when anything was edited or deleted in WordPress after the last import. */
  anyDrift: boolean;
}

export interface BridgeReportPage {
  marsosPageId: string;
  wpId: number;
  action: string;
  url: string;
  readBackSha256?: string;
  elementIds?: number;
  css?: string;
  [key: string]: unknown;
}

export interface BridgeReport {
  pages?: BridgeReportPage[];
  kit?: { id: number; changedKeys?: string[] } | null;
  menus?: unknown[];
  seo?: { written: number; skipped: number };
  unpublished?: number[];
  mediaTouched?: number[];
  warnings?: Array<{ code: string; message: string }>;
  [key: string]: unknown;
}

/** `GET /import/{job_id}`, BRIDGE_API §3.5. */
export interface BridgeJob {
  jobId: string;
  kind: string;
  mode?: string;
  state: string;
  progress?: { done: number; total: number; unit?: string } | null;
  packageHash?: string;
  startedAt?: string;
  updatedAt?: string;
  log?: string[];
  error: BridgeErrorInfo | null;
  report: BridgeReport | null;
  [key: string]: unknown;
}

export interface ValidateResponse {
  ok: boolean;
  errors: Array<{ code: string; path?: string; message?: string }>;
  warnings: Array<{ code: string; path?: string; message?: string }>;
  assets?: { present: Array<{ sha256: string; attachmentId: number }>; missing: string[] };
  drift?: Array<{ marsosPageId: string; wpId: number }>;
  plan?: { create: number; update: number; unpublish?: number; menus?: number; kit?: boolean; steps?: number };
  [key: string]: unknown;
}

export interface UploadAssetInput {
  bytes: Uint8Array;
  filename: string;
  mime: string;
  alt: string;
}

export interface UploadedAsset {
  attachmentId: number;
  /** "sha256:<hex>" of the bytes that were sent. */
  sha256: string;
  url: string;
}

export type ImportMode = "preview" | "final";

export interface ImportProgress {
  phase: "begin" | "parts" | "commit" | "steps" | "finished" | "cancelling";
  jobId?: string;
  done?: number;
  total?: number;
  state?: string;
  unit?: string;
}

export interface ImportOptions {
  mode: ImportMode;
  /** Passed to `begin`: import over client edits (E_DRIFT). Default false. */
  force?: boolean;
  onProgress?: (p: ImportProgress) => void;
  /** Abort: a `cancel` is sent and the result is a failure with code E_ABORTED. */
  signal?: AbortSignal;
  /** Safety bound for the step loop. Default 600. */
  maxSteps?: number;
}

export interface ImportResult {
  ok: boolean;
  jobId: string;
  /** Final state of the job, or the last state seen. */
  state: string;
  /** States returned by `step`, in order. */
  steps: string[];
  job: BridgeJob | null;
  report: BridgeReport | null;
  /** Null on success. For a failed/rolled_back job it is the plugin's job error. */
  error: BridgeErrorInfo | null;
}

export interface RollbackOptions {
  importJobId: string;
  /** Overwrite edits made in WordPress after the import (otherwise E_ROLLBACK_DRIFT). Default false. */
  force?: boolean;
}

/** `POST /rollback` answer, BRIDGE_API §3.6. The second call for the same job answers the same body. */
export interface RollbackResult {
  jobId: string;
  state: "rolled_back";
  rolledBackAt: string;
  forced: boolean;
  restored: { pages: number[]; createdPagesTrashed: number[]; kit: boolean; options: boolean; attachments: number };
}

export interface DisconnectOptions {
  /** Also remove the `_marsos_*` bookkeeping meta from pages, attachments and menus. Default false (kept). */
  removeBookkeepingMeta?: boolean;
}

/** `POST /disconnect` answer, BRIDGE_API §3.7. */
export interface DisconnectResult {
  disconnected: boolean;
  appPasswordUuid: string;
  userId: number;
  removed: {
    jobs: number;
    snapshots: number;
    stagedParts: number;
    options: string[];
    transients: number;
    bookkeepingMeta: { requested: boolean; pages: number; attachments: number };
  };
  kept: { managedPages: number; bookkeepingMeta: boolean };
  deactivated: boolean;
  /** Always false: the site owner deletes the plugin, or the app verifies that the routes answer 404. */
  pluginFilesRemoved: boolean;
  next: string;
}

export type PackageForPush = {
  manifest: Manifest;
  files: ReadonlyArray<{ path: string; text: string; bytes: Uint8Array; sha256: string; size: number }>;
};
