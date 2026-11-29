/**
 * Client of the "MarsOS Website Bridge" WordPress plugin. Spec: docs/BRIDGE_API.md §2-§5.
 *
 * All I/O goes through the injected `fetchImpl`. The Application Password is only put into the
 * Authorization header; every message, detail and error leaving this module is scrubbed of it.
 */
import { createHash, randomUUID } from "node:crypto";
import { partRequestBody, planParts } from "../elementor/package";
import type { BridgeCapabilities } from "../elementor/types";
import { readCapped } from "../net";
import { WbError } from "../util";
import {
  TERMINAL_STATES,
  type ImportBeginInput, type ImportBeginResult, type ImportCommitResult, type ImportPartResult, type ImportStepResult, type PackagePart,
  type BridgeClientOptions, type BridgeErrorInfo, type BridgeJob, type BridgeStatus, type DisconnectOptions, type DisconnectResult,
  type DriftReport, type ImportOptions, type ImportProgress, type ImportResult, type PackageForPush, type PageDriftState,
  type RollbackOptions, type RollbackResult,
  type UploadAssetInput, type UploadedAsset, type ValidateResponse,
} from "./client-types";

const ROUTE = "/wp-json/marsos-bridge/v1";
const DEFAULT_TIMEOUT_MS = 20_000;
const STEP_TIMEOUT_MS = 30_000;
const DEFAULT_PART_BYTES = 1_048_576;
const DEFAULT_MAX_PARTS = 200;
/** `/validate-package` accepts at most 1 MiB; the optional `files` block is dropped above this. */
const VALIDATE_FILES_BUDGET = 700_000;
/** Response body caps: every answer 2 MB, `GET /import/{id}` (job with report and log) 8 MB. */
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_JOB_RESPONSE_BYTES = 8 * 1024 * 1024;

/**
 * Typed error: the plugin's `code`, `message`, HTTP status (0 = no response) and `details`.
 * `network` is true when there was no HTTP answer at all (connection failure or timeout);
 * `retryAfterMs` is set for a 429 (from the Retry-After header, default 60 s).
 */
export class BridgeError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: unknown;
  readonly retryAfterMs?: number;
  readonly network: boolean;
  constructor(code: string, message: string, status = 0, details?: unknown, extra?: { retryAfterMs?: number; network?: boolean }) {
    super(message);
    this.name = "BridgeError";
    this.code = code;
    this.status = status;
    this.details = details;
    if (extra?.retryAfterMs !== undefined) this.retryAfterMs = extra.retryAfterMs;
    this.network = extra?.network === true;
  }
  toInfo(): BridgeErrorInfo {
    return { code: this.code, message: this.message, details: this.details };
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The ordered parts of the package (every file split into chunks of at most `maxPartBytes`), exactly what
 * `importPackage` sends between begin and commit. Throws BridgeError E_PACKAGE_LIMITS when it does not fit.
 */
export function packageParts(pkg: PackageForPush, maxPartBytes: number = DEFAULT_PART_BYTES): PackagePart[] {
  const plan = planParts(pkg.files as Parameters<typeof planParts>[0], { maxPartBytes: maxPartBytes > 0 ? maxPartBytes : DEFAULT_PART_BYTES, maxParts: Number.MAX_SAFE_INTEGER });
  if (!plan.ok) throw new BridgeError("E_PACKAGE_LIMITS", `The package does not fit the transport limits: ${plan.issues.map((i) => i.code).join(", ")}`, 0);
  return plan.parts;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : d);
const num = (v: unknown, d = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : d);
const bool = (v: unknown, d = false): boolean => (typeof v === "boolean" ? v : d);
const strOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);
const boolRecord = (v: unknown): Record<string, boolean> => {
  const out: Record<string, boolean> = {};
  if (isObj(v)) for (const [k, x] of Object.entries(v)) out[k] = x === true;
  return out;
};

/**
 * `GET /capabilities` (BRIDGE_API §5) -> BridgeCapabilities. Tolerant of missing optional blocks, strict about the
 * ones the compiler and the importer depend on (`bridge`, `elementor`, `limits`).
 */
export function mapCapabilities(raw: unknown): BridgeCapabilities {
  if (!isObj(raw) || !isObj(raw.bridge) || !isObj(raw.elementor) || !isObj(raw.limits)) {
    throw new BridgeError("E_CAPABILITIES", "Unexpected /capabilities response: bridge, elementor or limits block is missing.", 0);
  }
  const wp = isObj(raw.wp) ? raw.wp : {};
  const php = isObj(raw.php) ? raw.php : {};
  const el = raw.elementor;
  const pro = isObj(raw.elementorPro) ? raw.elementorPro : {};
  const theme = isObj(raw.theme) ? raw.theme : {};
  const yoast = isObj(raw.yoast) ? raw.yoast : {};
  const user = isObj(raw.user) ? raw.user : {};
  const lim = raw.limits;
  return {
    bridge: { version: str(raw.bridge.version), api: num(raw.bridge.api), supported: bool(raw.bridge.supported) },
    wp: {
      version: str(wp.version), multisite: bool(wp.multisite), https: bool(wp.https), environment: str(wp.environment, "production"),
      locale: str(wp.locale), blogPublic: bool(wp.blogPublic, true), permalinks: str(wp.permalinks),
    },
    php: {
      version: str(php.version), maxExecutionTime: num(php.maxExecutionTime), memoryLimit: str(php.memoryLimit),
      postMaxSize: str(php.postMaxSize), uploadMaxFilesize: str(php.uploadMaxFilesize),
    },
    elementor: {
      active: bool(el.active),
      version: strOrNull(el.version),
      tested: bool(el.tested),
      features: boolRecord(el.features),
      kitId: typeof el.kitId === "number" ? el.kitId : null,
      cssPrintMethod: str(el.cssPrintMethod),
      widgets: Array.isArray(el.widgets) ? el.widgets.filter((w): w is string => typeof w === "string") : [],
    },
    elementorPro: {
      active: bool(pro.active),
      version: strOrNull(pro.version),
      licenseActive: typeof pro.licenseActive === "boolean" ? pro.licenseActive : null,
    },
    theme: { stylesheet: str(theme.stylesheet), template: str(theme.template), version: str(theme.version) },
    yoast: { active: bool(yoast.active), version: strOrNull(yoast.version) },
    formPlugins: boolRecord(raw.formPlugins),
    cachePlugins: Array.isArray(raw.cachePlugins) ? raw.cachePlugins.filter((p): p is string => typeof p === "string") : [],
    user: { id: num(user.id), manageOptions: bool(user.manageOptions), unfilteredHtml: bool(user.unfilteredHtml) },
    limits: {
      maxPartBytes: num(lim.maxPartBytes, DEFAULT_PART_BYTES),
      maxParts: num(lim.maxParts, DEFAULT_MAX_PARTS),
      maxPackageBytes: num(lim.maxPackageBytes),
      maxPages: num(lim.maxPages),
      stepBudgetMs: num(lim.stepBudgetMs),
      rateLimitPerMinute: num(lim.rateLimitPerMinute),
    },
  };
}

function safeFilename(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "");
  return cleaned.length > 0 ? cleaned.slice(0, 120) : "asset";
}

/**
 * `GET /status` -> DriftReport. Bridge 0.2.0 sends `state` per page and `deletedPages`; an older bridge only sent the
 * `drift` boolean, which is read as changed / unchanged.
 */
export function mapDrift(status: BridgeStatus): DriftReport {
  const pages: DriftReport["pages"] = [];
  for (const p of status.pages ?? []) {
    const state: PageDriftState = p.state ?? (p.drift ? "changed" : "unchanged");
    pages.push({ wpId: p.wpId, marsosPageId: p.marsosPageId, status: p.status, state, ...(typeof p.modifiedAt === "string" ? { modifiedAt: p.modifiedAt } : {}) });
  }
  for (const p of status.deletedPages ?? []) pages.push({ wpId: p.wpId, marsosPageId: p.marsosPageId, status: p.status ?? "deleted", state: "deleted" });
  const summary = { changed: 0, deleted: 0, unchanged: 0, unknown: 0 };
  for (const p of pages) summary[p.state] += 1;
  const kit = status.kit ? { state: status.kit.state ?? (status.kit.drift ? "changed" : "unchanged") } : null;
  return { pages, summary, kit, anyDrift: summary.changed > 0 || summary.deleted > 0 || kit?.state === "changed" };
}

export interface BridgeClient {
  status(): Promise<BridgeStatus>;
  /** Read-only: which managed pages were edited or deleted in WordPress since the last import. */
  drift(): Promise<DriftReport>;
  capabilities(): Promise<BridgeCapabilities>;
  validatePackage(pkg: PackageForPush): Promise<ValidateResponse>;
  uploadAsset(input: UploadAssetInput): Promise<UploadedAsset>;
  importPackage(pkg: PackageForPush, opts: ImportOptions): Promise<ImportResult>;
  /**
   * Single-step import calls for a caller that resumes later (one HTTP call per request). `key` is the
   * Idempotency-Key: the caller stores it before sending and sends the same key (and the same body) on a retry.
   */
  importBegin(input: ImportBeginInput, key: string): Promise<ImportBeginResult>;
  importPart(jobId: string, part: PackagePart, key: string): Promise<ImportPartResult>;
  importCommit(jobId: string, key: string): Promise<ImportCommitResult>;
  importStep(jobId: string, key: string): Promise<ImportStepResult>;
  getJob(jobId: string): Promise<BridgeJob>;
  cancel(jobId: string): Promise<void>;
  /** One call, no steps. Idempotent: rolling back the same import again answers the same result. */
  rollback(opts: RollbackOptions): Promise<RollbackResult>;
  /** Deactivates the plugin: afterwards every bridge route answers 404 and a second call cannot be made. */
  disconnect(opts?: DisconnectOptions): Promise<DisconnectResult>;
}

export function createBridgeClient(options: BridgeClientOptions): BridgeClient {
  const base = options.baseUrl.replace(/\/+$/, "");
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;
  const newKey = options.newKey ?? randomUUID;
  const maxRetries = options.maxRetries ?? 2;
  const maxRateLimitRetries = options.maxRateLimitRetries ?? 3;
  const perMinute = Math.max(1, options.maxRequestsPerMinute ?? 50);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl;

  const password = options.appPassword;
  const compact = password.replace(/\s+/g, "");
  const authValue = `Basic ${Buffer.from(`${options.username}:${compact}`).toString("base64")}`;
  const secrets = [password, compact, authValue, authValue.slice("Basic ".length), Buffer.from(`${options.username}:${password}`).toString("base64")]
    .filter((s) => s.length >= 4);

  function scrub(text: string): string {
    let out = text;
    for (const s of secrets) if (out.includes(s)) out = out.split(s).join("***");
    return out;
  }
  function scrubDeep(v: unknown, depth = 0): unknown {
    if (typeof v === "string") return scrub(v);
    if (depth > 6) return undefined;
    if (Array.isArray(v)) return v.map((x) => scrubDeep(x, depth + 1));
    if (isObj(v)) {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = scrubDeep(x, depth + 1);
      return out;
    }
    return v;
  }
  const fail = (code: string, message: string, status = 0, details?: unknown, extra?: { retryAfterMs?: number; network?: boolean }): BridgeError =>
    new BridgeError(code, scrub(message), status, scrubDeep(details), extra);

  // Own pacing so a long import stays under the plugin's rate limit.
  const stamps: number[] = [];
  async function pace(): Promise<void> {
    for (;;) {
      const t = now();
      while (stamps.length > 0 && t - (stamps[0] ?? 0) >= 60_000) stamps.shift();
      if (stamps.length < perMinute) break;
      await sleep(Math.max(0, (stamps[0] ?? t) + 60_000 - t) + 250);
      stamps.shift();
    }
    stamps.push(now());
  }

  type Req = { method: "GET" | "POST"; path: string; body?: unknown; key?: string; timeout?: number; retryNetwork?: boolean; maxBytes?: number };

  /** One logical request: the Idempotency-Key is made once and reused by every retry. */
  async function request(req: Req, rawBody?: { bytes: Uint8Array; contentType: string; extraHeaders?: Record<string, string> }): Promise<unknown> {
    const headers: Record<string, string> = { Authorization: authValue, Accept: "application/json" };
    let payload: string | Uint8Array | undefined;
    if (rawBody) {
      headers["Content-Type"] = rawBody.contentType;
      Object.assign(headers, rawBody.extraHeaders ?? {});
      payload = rawBody.bytes;
    } else if (req.method === "POST") {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(req.body ?? {});
    }
    if (req.key) headers["Idempotency-Key"] = req.key;
    const url = `${base}${req.path}`;
    const retryNetwork = req.retryNetwork !== false;

    let errRetries = 0;
    let rateRetries = 0;
    for (;;) {
      await pace();
      let res: Response;
      try {
        res = await fetchImpl(url, {
          method: req.method,
          headers,
          body: payload as BodyInit | undefined,
          cache: "no-store",
          signal: AbortSignal.timeout(req.timeout ?? timeoutMs),
          timeoutMs: req.timeout ?? timeoutMs,
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : "fetch failed";
        // A refusal by the adapter (a 4xx WbError: wrong URL, blocked host) is a bug, not a flaky network: no retry.
        if (e instanceof WbError && e.status < 500) throw fail("E_BLOCKED", msg.slice(0, 200), 0);
        if (retryNetwork && errRetries < maxRetries) {
          errRetries += 1;
          await sleep(500 * errRetries);
          continue;
        }
        throw fail("E_NETWORK", `Network error: ${msg.slice(0, 200)}`, 0, undefined, { network: true });
      }
      let text = "";
      try {
        text = await readCapped(res, req.maxBytes ?? MAX_RESPONSE_BYTES);
      } catch (e) {
        if (e instanceof WbError) throw fail("E_RESPONSE_TOO_LARGE", `The bridge answer is larger than ${req.maxBytes ?? MAX_RESPONSE_BYTES} bytes.`, res.status);
        text = "";
      }
      let json: unknown;
      try { json = text.length > 0 ? JSON.parse(text) : undefined; } catch { json = undefined; }

      if (res.status >= 200 && res.status < 300) {
        if (json === undefined) throw fail("E_BAD_RESPONSE", "The bridge answered with a body that is not JSON.", res.status);
        return json;
      }
      const info = isObj(json) ? json : {};
      const code = str(info.code, `E_HTTP_${res.status}`);
      const message = str(info.message, `HTTP ${res.status}`);

      if (res.status === 429) {
        const ra = Number(res.headers.get("Retry-After"));
        const retryAfterMs = Number.isFinite(ra) && ra > 0 ? Math.min(ra, 120) * 1000 : 60_000;
        if (rateRetries < maxRateLimitRetries) {
          rateRetries += 1;
          await sleep(retryAfterMs);
          continue;
        }
        throw fail("E_RATE_LIMIT", message, 429, info.details, { retryAfterMs });
      }
      if (res.status >= 500 && retryNetwork && errRetries < maxRetries) {
        errRetries += 1;
        await sleep(500 * errRetries);
        continue;
      }
      throw fail(code, message, res.status, info.details);
    }
  }

  const get = (path: string, maxBytes?: number) => request({ method: "GET", path: `${ROUTE}${path}`, maxBytes });
  const post = (path: string, body: unknown, timeout?: number, key?: string) =>
    request({ method: "POST", path: `${ROUTE}${path}`, body, key: key ?? newKey(), timeout });

  function asJob(raw: unknown): BridgeJob {
    if (!isObj(raw) || typeof raw.state !== "string") throw fail("E_BAD_RESPONSE", "Unexpected job response from the bridge.", 200);
    const err = isObj(raw.error) ? { code: str(raw.error.code, "E_JOB"), message: str(raw.error.message), details: raw.error.details } : null;
    return { ...(scrubDeep(raw) as Record<string, unknown>), jobId: str(raw.jobId), kind: str(raw.kind), state: raw.state, error: err ? (scrubDeep(err) as BridgeErrorInfo) : null, report: isObj(raw.report) ? (scrubDeep(raw.report) as BridgeJob["report"]) : null };
  }

  async function getJob(jobId: string): Promise<BridgeJob> {
    return asJob(await get(`/import/${encodeURIComponent(jobId)}`, MAX_JOB_RESPONSE_BYTES));
  }

  async function cancel(jobId: string): Promise<void> {
    await post("/import", { action: "cancel", jobId });
  }

  const emit = (cb: ((p: ImportProgress) => void) | undefined, p: ImportProgress) => { if (cb) cb(p); };

  const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

  async function importBegin(input: ImportBeginInput, key: string): Promise<ImportBeginResult> {
    const r = await post("/import", { action: "begin", manifest: input.manifest, mode: input.mode, force: input.force === true }, undefined, key);
    if (!isObj(r) || typeof r.jobId !== "string") throw fail("E_BAD_RESPONSE", "Unexpected response to import begin.", 201);
    return { jobId: r.jobId, state: str(r.state), maxPartBytes: num(r.maxPartBytes, DEFAULT_PART_BYTES) || DEFAULT_PART_BYTES, expect: strList(r.expect) };
  }

  async function importPart(jobId: string, part: PackagePart, key: string): Promise<ImportPartResult> {
    const r = await post("/import", partRequestBody(jobId, part), undefined, key);
    return { received: isObj(r) ? strList(r.received) : [], missing: isObj(r) ? strList(r.missing) : [] };
  }

  async function importCommit(jobId: string, key: string): Promise<ImportCommitResult> {
    const r = await post("/import", { action: "commit", jobId }, undefined, key);
    return { state: isObj(r) ? str(r.state) : "" };
  }

  async function importStep(jobId: string, key: string): Promise<ImportStepResult> {
    const r = await post("/import", { action: "step", jobId }, STEP_TIMEOUT_MS, key);
    if (!isObj(r) || typeof r.state !== "string") throw fail("E_BAD_RESPONSE", "Unexpected response to import step.", 200);
    const progress = isObj(r.progress) ? r.progress : {};
    const err = isObj(r.error) ? scrubDeep({ code: str(r.error.code, "E_JOB"), message: str(r.error.message), details: r.error.details }) as BridgeErrorInfo : null;
    return {
      state: r.state,
      progress: { done: num(progress.done), total: num(progress.total) },
      unit: str(r.unit),
      elapsedMs: num(r.elapsedMs),
      error: err,
      terminal: TERMINAL_STATES.includes(r.state),
    };
  }

  /** Steps `route` until the job is terminal; returns the states seen. */
  async function stepToEnd(route: "/import" | "/rollback", jobId: string, maxSteps: number, onProgress: ((p: ImportProgress) => void) | undefined, signal: AbortSignal | undefined, steps: string[]): Promise<{ aborted: boolean }> {
    for (let i = 0; i < maxSteps; i += 1) {
      if (signal?.aborted) return { aborted: true };
      const r = route === "/import"
        ? await importStep(jobId, newKey())
        : await post(route, { action: "step", jobId }, STEP_TIMEOUT_MS).then((x): ImportStepResult => {
          const o = isObj(x) ? x : {};
          const pr = isObj(o.progress) ? o.progress : {};
          const st = str(o.state);
          return { state: st, progress: { done: num(pr.done), total: num(pr.total) }, unit: str(o.unit), elapsedMs: num(o.elapsedMs), error: null, terminal: TERMINAL_STATES.includes(st) };
        });
      steps.push(r.state);
      emit(onProgress, { phase: "steps", jobId, state: r.state, done: r.progress.done, total: r.progress.total, unit: r.unit });
      if (r.terminal) return { aborted: false };
    }
    throw fail("E_STEP_LIMIT", `The job did not reach a final state within ${maxSteps} steps.`, 0, { jobId });
  }

  function resultOf(jobId: string, steps: string[], job: BridgeJob | null, extra?: BridgeErrorInfo): ImportResult {
    const state = job?.state ?? steps[steps.length - 1] ?? "unknown";
    const ok = state === "done" && !extra;
    const error = ok ? null : extra ?? job?.error ?? { code: `E_JOB_${state.toUpperCase()}`, message: `The job ended in state "${state}".` };
    return { ok, jobId, state, steps, job, report: job?.report ?? null, error };
  }

  /** Best effort: abort handling must not hide the original error. */
  async function cancelQuietly(jobId: string): Promise<void> {
    try { await cancel(jobId); } catch { /* the lock lease expires on its own */ }
  }

  async function readStatus(): Promise<BridgeStatus> {
    const r = await get("/status");
    if (!isObj(r)) throw fail("E_BAD_RESPONSE", "Unexpected /status response.", 200);
    return scrubDeep(r) as BridgeStatus;
  }

  return {
    status: readStatus,

    async drift() {
      return mapDrift(await readStatus());
    },

    async capabilities() {
      return mapCapabilities(await get("/capabilities"));
    },

    async validatePackage(pkg) {
      const assetsFile = pkg.files.find((f) => f.path === "assets/index.json");
      let assets: Array<{ assetId: string; sha256: string; attachmentId?: number }> = [];
      if (assetsFile) {
        try {
          const rows = JSON.parse(assetsFile.text) as unknown;
          if (Array.isArray(rows)) {
            assets = rows.filter(isObj).map((r) => ({ assetId: str(r.assetId), sha256: str(r.sha256), ...(typeof r.attachmentId === "number" ? { attachmentId: r.attachmentId } : {}) }));
          }
        } catch { /* the bridge reports a broken assets/index.json during import */ }
      }
      const body: Record<string, unknown> = { manifest: pkg.manifest, assets };
      const jsonFiles = pkg.files.filter((f) => f.path.endsWith(".json"));
      if (jsonFiles.reduce((n, f) => n + f.size, 0) <= VALIDATE_FILES_BUDGET) {
        const files: Record<string, unknown> = {};
        for (const f of jsonFiles) files[f.path] = JSON.parse(f.text) as unknown;
        body.files = files;
      }
      const r = await post("/validate-package", body);
      if (!isObj(r)) throw fail("E_BAD_RESPONSE", "Unexpected /validate-package response.", 200);
      return scrubDeep({ errors: [], warnings: [], ...r }) as ValidateResponse;
    },

    async uploadAsset(input) {
      const sha = `sha256:${createHash("sha256").update(input.bytes).digest("hex")}`;
      // Core REST, not the bridge: no Idempotency-Key, so only a 429 is retried (never a half-done upload).
      const created = await request(
        { method: "POST", path: "/wp-json/wp/v2/media", retryNetwork: false },
        { bytes: input.bytes, contentType: input.mime, extraHeaders: { "Content-Disposition": `attachment; filename=${safeFilename(input.filename)}` } },
      );
      if (!isObj(created) || typeof created.id !== "number") throw fail("E_BAD_RESPONSE", "Unexpected /wp/v2/media response.", 201);
      const id = created.id;
      let url = str(created.source_url);
      if (input.alt) {
        const updated = await request({ method: "POST", path: `/wp-json/wp/v2/media/${id}`, body: { alt_text: input.alt }, retryNetwork: false });
        if (isObj(updated) && typeof updated.source_url === "string") url = updated.source_url;
      }
      return { attachmentId: id, sha256: sha, url };
    },

    async importPackage(pkg, opts) {
      const { onProgress, signal } = opts;
      const maxSteps = opts.maxSteps ?? 600;
      const begin = await importBegin({ manifest: pkg.manifest, mode: opts.mode, force: opts.force }, newKey());
      const jobId = begin.jobId;
      emit(onProgress, { phase: "begin", jobId, state: begin.state });
      const steps: string[] = [];

      const abortNow = async (): Promise<ImportResult> => {
        emit(onProgress, { phase: "cancelling", jobId });
        await cancelQuietly(jobId);
        // After a cancel the bridge may need steps to roll back what was applied.
        try {
          let job = await getJob(jobId);
          for (let i = 0; i < 50 && !TERMINAL_STATES.includes(job.state); i += 1) {
            const r = await importStep(jobId, newKey());
            steps.push(r.state);
            job = await getJob(jobId);
          }
          return resultOf(jobId, steps, job, { code: "E_ABORTED", message: "The import was cancelled by the caller." });
        } catch {
          return resultOf(jobId, steps, null, { code: "E_ABORTED", message: "The import was cancelled by the caller." });
        }
      };

      try {
        const parts = packageParts(pkg, begin.maxPartBytes);
        const total = parts.length;
        for (let i = 0; i < total; i += 1) {
          if (signal?.aborted) return await abortNow();
          const part = parts[i];
          if (!part) continue;
          await importPart(jobId, part, newKey());
          emit(onProgress, { phase: "parts", jobId, done: i + 1, total, unit: part.path });
        }
        if (signal?.aborted) return await abortNow();
        const commit = await importCommit(jobId, newKey());
        emit(onProgress, { phase: "commit", jobId, state: commit.state });

        const ended = await stepToEnd("/import", jobId, maxSteps, onProgress, signal, steps);
        if (ended.aborted) return await abortNow();
      } catch (e) {
        await cancelQuietly(jobId);
        throw e;
      }
      const job = await getJob(jobId);
      emit(onProgress, { phase: "finished", jobId, state: job.state });
      return resultOf(jobId, steps, job);
    },

    importBegin,
    importPart,
    importCommit,
    importStep,

    getJob,
    cancel,

    async rollback(opts) {
      const r = await post("/rollback", { importJobId: opts.importJobId, force: opts.force === true });
      if (!isObj(r) || r.state !== "rolled_back" || typeof r.jobId !== "string") throw fail("E_BAD_RESPONSE", "Unexpected /rollback response.", 200);
      const restored = isObj(r.restored) ? r.restored : {};
      const ids = (v: unknown): number[] => (Array.isArray(v) ? v.filter((x): x is number => typeof x === "number") : []);
      return {
        jobId: r.jobId, state: "rolled_back", rolledBackAt: str(r.rolledBackAt), forced: bool(r.forced),
        restored: { pages: ids(restored.pages), createdPagesTrashed: ids(restored.createdPagesTrashed), kit: bool(restored.kit), options: bool(restored.options), attachments: num(restored.attachments) },
      };
    },

    async disconnect(opts) {
      const body: Record<string, unknown> = { confirm: "DISCONNECT" };
      if (opts?.removeBookkeepingMeta === true) body.removeBookkeepingMeta = true;
      // Not retried on a network error: the first attempt may already have deactivated the plugin (a retry would answer 404).
      const r = await request({ method: "POST", path: `${ROUTE}/disconnect`, body, key: newKey(), retryNetwork: false });
      if (!isObj(r) || typeof r.appPasswordUuid !== "string") throw fail("E_BAD_RESPONSE", "Unexpected /disconnect response.", 200);
      const removed = isObj(r.removed) ? r.removed : {};
      const meta = isObj(removed.bookkeepingMeta) ? removed.bookkeepingMeta : {};
      const kept = isObj(r.kept) ? r.kept : {};
      return {
        disconnected: bool(r.disconnected, true), appPasswordUuid: r.appPasswordUuid, userId: num(r.userId),
        removed: {
          jobs: num(removed.jobs), snapshots: num(removed.snapshots), stagedParts: num(removed.stagedParts),
          options: Array.isArray(removed.options) ? removed.options.filter((o): o is string => typeof o === "string") : [],
          transients: num(removed.transients),
          bookkeepingMeta: { requested: bool(meta.requested), pages: num(meta.pages), attachments: num(meta.attachments) },
        },
        kept: { managedPages: num(kept.managedPages), bookkeepingMeta: bool(kept.bookkeepingMeta, true) },
        deactivated: bool(r.deactivated), pluginFilesRemoved: bool(r.pluginFilesRemoved), next: str(r.next),
      };
    },
  };
}
