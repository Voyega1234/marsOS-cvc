/**
 * Cost guard: every model call of the Website Builder must go through ai/server.ts (runAiJob), the one place
 * that writes the AI Cost row. This test fails when a new file talks to a model on its own.
 * Run: npx tsx src/lib/website-builder/ai/cost-guard.test.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { aiCostModuleOf } from "@/lib/ai-cost-modules";
import { BUILD_MODEL_OPS, buildModel, checkImages, modelFor } from "./models";
import { AI_OPERATIONS, OP, aiJobType } from "./types";

const ROOT = process.cwd();
const DIRS = [
  "src/lib/website-builder",
  "src/app/api/website-builder",
  "src/app/(app)/website-builder",
  "src/app/share/wb",
  "src/components/website-builder",
];
const ALLOWED = "src/lib/website-builder/ai/server.ts";
/** Anything that reaches a paid model or a paid lookup API. */
const PAID = [
  /from\s+["']@\/lib\/openrouter["']/,
  /\borChat\s*\(/,
  /\borImage\s*\(/,
  /@google\/generative-ai/,
  /generativelanguage\.googleapis\.com/,
  /openrouter\.ai/,
  /api\.openai\.com/,
  /api\.anthropic\.com/,
  /dataforseo/i,
  // The raw model caller: using it outside runAiJob would be a paid call with no AI Cost row.
  /\bopenRouterCaller\s*\(/,
];

function walk(dir: string, out: string[]): string[] {
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "docs" || e.name === "bridge-plugin" || e.name === "node_modules") continue;
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(e.name) && !/\.(test|itest)\.tsx?$/.test(e.name)) {
      out.push(full);
    }
  }
  return out;
}

test("no file of the module calls a paid model outside ai/server.ts", () => {
  const offenders: string[] = [];
  let scanned = 0;
  for (let d = 0; d < DIRS.length; d++) {
    const files = walk(path.join(ROOT, DIRS[d]), []);
    for (let i = 0; i < files.length; i++) {
      const rel = path.relative(ROOT, files[i]).split(path.sep).join("/");
      if (rel === ALLOWED) continue;
      scanned++;
      // Comments may mention a provider; only code counts.
      const code = fs
        .readFileSync(files[i], "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|[^:])\/\/.*$/gm, "$1");
      for (let p = 0; p < PAID.length; p++) {
        if (PAID[p].test(code)) offenders.push(`${rel} matches ${PAID[p]}`);
      }
    }
  }
  assert.ok(scanned > 100, `scanned only ${scanned} files: wrong working directory?`);
  assert.deepEqual(offenders, []);
});

test("ai/server.ts opens the cost row before the model call and closes it after", () => {
  const src = fs.readFileSync(path.join(ROOT, ALLOWED), "utf8");
  const start = src.indexOf("await startAIJob(");
  const run = src.indexOf("await args.run(call)");
  const close = src.lastIndexOf("await updateAIJob(costRowId");
  assert.ok(start > 0 && run > start && close > run, "order must be startAIJob, run, updateAIJob");
  assert.ok(src.indexOf("await logAIJob(") > run, "fallback row when the up-front row failed");
});

test("every operation lands in the Website Builder group of the AI Cost page", () => {
  assert.ok(AI_OPERATIONS.length >= 7);
  for (let i = 0; i < AI_OPERATIONS.length; i++) {
    const jobType = aiJobType(AI_OPERATIONS[i]);
    assert.match(jobType, /^WEBSITE_BUILDER_[A-Z_]+$/);
    assert.equal(aiCostModuleOf(jobType).key, "website_builder", jobType);
  }
});

test("every AI operation is started through runAiJob exactly once, and nothing else starts a job", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/lib/website-builder/ai/routes-server.ts"), "utf8");
  const keys = Object.keys(OP) as (keyof typeof OP)[];
  assert.equal(keys.length, AI_OPERATIONS.length, "OP and AI_OPERATIONS list the same operations");
  // Each runAiJob call names its operation on the line after the context argument.
  const started = Array.from(src.matchAll(/await runAiJob\(\s*ctx,\s*\{\s*operation: OP\.([A-Za-z]+)/g)).map((m) => m[1]);
  assert.deepEqual(started.slice().sort(), keys.map(String).sort(), "one runAiJob call per operation");
  assert.equal((src.match(/\brunAiJob\(/g) || []).length, keys.length, "no runAiJob call without a named operation");
});

test("the AI Cost row carries the real cost reported by the provider, not an estimate from a price table", () => {
  const src = fs.readFileSync(path.join(ROOT, ALLOWED), "utf8");
  assert.match(src, /costUsd: res\.usage\.costUsd/);
  assert.match(src, /estimatedCost: spent\.costUsd/);
  assert.match(src, /estimatedCost: usage\.costUsd/);
});

test("ai/models.ts stays free of paid-model code", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/lib/website-builder/ai/models.ts"), "utf8");
  assert.doesNotMatch(src, /@\/lib\/openrouter/);
  assert.doesNotMatch(src, /orChat\(/);
});

test("modelFor gives the build model to build operations and the app default to the rest", () => {
  BUILD_MODEL_OPS.forEach((op) => assert.equal(modelFor(op), buildModel()));
  assert.equal(modelFor(OP.seoMeta), undefined);
});

test("images are refused outside vision operations and allowed for chat_edit", () => {
  const img = ["data:image/png;base64,AAAA"];
  assert.equal(typeof checkImages(OP.seoMeta, img), "string");
  assert.equal(checkImages(OP.chatEdit, img), null);
});

test("ai/server.ts picks the model per operation", () => {
  const src = fs.readFileSync(path.join(ROOT, ALLOWED), "utf8");
  assert.ok(src.includes("openRouterCaller(modelFor(args.operation))"));
});
