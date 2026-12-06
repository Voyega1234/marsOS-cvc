/**
 * The only file of the AI engine that imports the database, OpenRouter and the AI cost log.
 * Kept thin on purpose: the operations in operations.ts are pure and tested with a fake caller.
 */
import { logAIJob, startAIJob, updateAIJob } from "@/lib/logAIJob";
import { OR_MODELS, orChat } from "@/lib/openrouter";
import { prisma } from "@/lib/prisma";
import { checkImages, modelFor } from "./models";
import { scrubSecrets } from "./prompts";
import type { AiCaller, AiFailure, AiOperation, AiResult, AiUsage } from "./types";
import { aiJobType, operationTail } from "./types";

/** An AiCaller backed by orChat (JSON mode, trace "website_builder_<operation tail>"). */
export function openRouterCaller(model?: string): AiCaller {
  return async (req) => {
    const res = await orChat({
      trace: `website_builder_${operationTail(req.operation)}`,
      model,
      maxTokens: req.maxTokens,
      jsonMode: req.jsonMode,
      messages: [
        { role: "system", content: req.system },
        {
          role: "user",
          content:
            req.images && req.images.length > 0
              ? [
                  { type: "text" as const, text: req.user },
                  ...req.images.map((url) => ({ type: "image_url" as const, image_url: { url } })),
                ]
              : req.user,
        },
      ],
    });
    return { text: res.text, tokens: res.usage.totalTokens, costUsd: res.usage.costUsd, model: model || OR_MODELS.default() };
  };
}

export interface AiJobCtx {
  orgId: string;
  userId: string;
}

export interface RunAiJobArgs<R extends AiResult<unknown>> {
  operation: AiOperation;
  projectId?: string | null;
  customerId?: string | null;
  pageId?: string | null;
  /** Short description of the request for the logs. Never put customer secrets in it. */
  inputSummary: string;
  run: (call: AiCaller) => Promise<R>;
}

const MAX_OUTPUT_CHARS = 500_000;

/**
 * Creates a WbAiJob row (RUNNING), runs the operation, stores output / error / tokens / cost, and always writes
 * exactly one AI Cost row with job type WEBSITE_BUILDER_<OPERATION>. AIJob.projectId stays null:
 * Website Builder projects are not SEO projects.
 *
 * The AI Cost row is created BEFORE the first model call and updated after every model call, so money already
 * spent is on record even when the platform kills the request half way (route timeout), when a repair attempt
 * fails, or when the operation throws after the model answered. Usage is counted here, around the caller, and
 * does not depend on the operation reporting it.
 */
export async function runAiJob<R extends AiResult<unknown>>(
  ctx: AiJobCtx,
  args: RunAiJobArgs<R>,
  deps: { call?: AiCaller } = {},
): Promise<{ jobId: string; result: R | AiFailure }> {
  const summary = scrubSecrets(args.inputSummary).slice(0, 500);
  const row = await prisma.wbAiJob.create({
    data: {
      organizationId: ctx.orgId,
      projectId: args.projectId ?? null,
      customerId: args.customerId ?? null,
      pageId: args.pageId ?? null,
      operation: args.operation,
      status: "RUNNING",
      input: JSON.stringify({ summary }),
      createdById: ctx.userId,
      attempts: 1,
    },
    select: { id: true },
  });

  // The Website Builder ids go into the summary: AIJob has no column for them (see docs/AI_COST_INTEGRATION.md).
  const costSummary = [summary, args.projectId ? `project=${args.projectId}` : "", args.customerId ? `customer=${args.customerId}` : "", args.pageId ? `page=${args.pageId}` : ""]
    .filter(Boolean)
    .join(" ");
  const costRowId = await startAIJob({
    organizationId: ctx.orgId,
    projectId: null,
    jobType: aiJobType(args.operation),
    modelProvider: "openrouter",
    modelName: modelFor(args.operation) ?? OR_MODELS.default(),
    tokenUsed: 0,
    estimatedCost: 0,
    createdById: ctx.userId,
    inputSummary: costSummary,
  });

  const spent: AiUsage = { tokens: 0, costUsd: 0, model: "" };
  const base = deps.call ?? openRouterCaller(modelFor(args.operation));
  const call: AiCaller = async (req) => {
    // Bad images stop here, before any model call is paid for.
    const imageProblem = checkImages(req.operation, req.images);
    if (imageProblem) throw new Error(imageProblem);
    const res = await base(req);
    if (Number.isFinite(res.tokens)) spent.tokens += res.tokens;
    if (Number.isFinite(res.costUsd)) spent.costUsd += res.costUsd;
    if (res.model) spent.model = res.model;
    // Cost so far, written before anything else can go wrong.
    await Promise.all([
      costRowId ? updateAIJob(costRowId, { tokenUsed: Math.round(spent.tokens), estimatedCost: spent.costUsd }) : Promise.resolve(),
      prisma.wbAiJob
        .update({ where: { id: row.id }, data: { tokens: Math.round(spent.tokens), costUsd: spent.costUsd } })
        .then(() => undefined, () => undefined),
    ]);
    return res;
  };

  let result: R | AiFailure;
  try {
    result = await args.run(call);
  } catch (e) {
    result = { ok: false, error: e instanceof Error ? e.message.slice(0, 300) : "AI job failed", usage: { tokens: 0, costUsd: 0, model: "" } };
  }
  // Whatever the operation reports, never record less than what the model calls actually returned.
  const usage: AiUsage = {
    tokens: Math.max(spent.tokens, Number.isFinite(result.usage.tokens) ? result.usage.tokens : 0),
    costUsd: Math.max(spent.costUsd, Number.isFinite(result.usage.costUsd) ? result.usage.costUsd : 0),
    model: spent.model || result.usage.model,
  };

  const failureText = result.ok ? null : [result.error].concat(result.problems ?? []).join("; ").slice(0, 500);
  let output = "{}";
  if (result.ok) {
    try {
      const text = JSON.stringify(result.value) ?? "{}";
      output = text.length <= MAX_OUTPUT_CHARS ? text : JSON.stringify({ truncated: true });
    } catch {
      output = JSON.stringify({ unserialisable: true });
    }
  }
  try {
    await prisma.wbAiJob.update({
      where: { id: row.id },
      data: {
        status: result.ok ? "DONE" : "FAILED",
        progress: result.ok ? 100 : 0,
        output,
        error: failureText,
        tokens: Math.round(usage.tokens),
        costUsd: usage.costUsd,
        finishedAt: new Date(),
      },
    });
  } catch (e) {
    console.error("[website-builder/ai] could not update WbAiJob:", e);
  }

  if (costRowId) {
    await updateAIJob(costRowId, {
      status: result.ok ? "SUCCESS" : "FAILED",
      tokenUsed: Math.round(usage.tokens),
      estimatedCost: usage.costUsd,
      ...(failureText ? { errorMessage: failureText } : {}),
    });
  } else {
    // The up-front row could not be written: still leave exactly one cost row.
    await logAIJob({
      organizationId: ctx.orgId,
      projectId: null,
      jobType: aiJobType(args.operation),
      modelProvider: "openrouter",
      modelName: usage.model || "unknown",
      status: result.ok ? "SUCCESS" : "FAILED",
      tokenUsed: Math.round(usage.tokens),
      estimatedCost: usage.costUsd,
      ...(failureText ? { errorMessage: failureText } : {}),
      createdById: ctx.userId,
      inputSummary: costSummary,
    });
  }

  return { jobId: row.id, result };
}

export interface AiJobListItem {
  id: string;
  operation: string;
  status: string;
  pageId: string | null;
  error: string | null;
  tokens: number;
  costUsd: number;
  createdAt: string;
  finishedAt: string | null;
}

export interface AiJobTotals {
  jobs: number;
  tokens: number;
  costUsd: number;
}

/** Everything the project has spent on AI so far (all jobs, not just the listed ones). */
export async function projectAiTotals(orgId: string, projectId: string): Promise<AiJobTotals> {
  const agg = await prisma.wbAiJob.aggregate({
    where: { organizationId: orgId, projectId },
    _count: { _all: true },
    _sum: { tokens: true, costUsd: true },
  });
  return { jobs: agg._count._all, tokens: agg._sum.tokens ?? 0, costUsd: agg._sum.costUsd ?? 0 };
}

export async function listAiJobs(orgId: string, projectId: string, limit = 20): Promise<AiJobListItem[]> {
  const take = Math.max(1, Math.min(100, Math.floor(limit) || 20));
  const rows = await prisma.wbAiJob.findMany({
    where: { organizationId: orgId, projectId },
    orderBy: { createdAt: "desc" },
    take,
    select: { id: true, operation: true, status: true, pageId: true, error: true, tokens: true, costUsd: true, createdAt: true, finishedAt: true },
  });
  return rows.map((r) => ({
    id: r.id,
    operation: r.operation,
    status: r.status,
    pageId: r.pageId,
    error: r.error,
    tokens: r.tokens,
    costUsd: r.costUsd,
    createdAt: r.createdAt.toISOString(),
    finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
  }));
}
