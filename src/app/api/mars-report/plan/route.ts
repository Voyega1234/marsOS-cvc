import { NextRequest, NextResponse } from "next/server";
import { orChat, type ORUsage } from "@/lib/openrouter";
import { listOrModels } from "@/lib/openrouter-models";
import { logAIJob } from "@/lib/logAIJob";
import { resolveModel } from "@/lib/mars-report/models";
import { reportCtx } from "@/lib/mars-report/server";
import { buildPlanMessages, readPlanInput } from "@/lib/mars-report/skills";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_TOKENS = 3000;

/** POST { request, subject, period, outline, model } → { text }. The page checks the answer and keeps its own plan when this fails. */
export async function POST(req: NextRequest) {
  const auth = await reportCtx();
  if ("error" in auth) return auth.error;
  const body = await req.json().catch(() => null);
  const input = readPlanInput(body);
  if (typeof input === "string") return NextResponse.json({ error: input }, { status: 400 });
  const model = resolveModel(body?.model, (await listOrModels())?.text ?? null, "low");
  if (!model) return NextResponse.json({ error: "ไม่พบโมเดลที่เลือก กรุณาเลือกโมเดลอื่น" }, { status: 400 });

  const log = (status: "SUCCESS" | "FAILED", usage?: ORUsage, errorMessage?: string) =>
    logAIJob({
      organizationId: auth.ctx.orgId, jobType: "MARS_REPORT_PLAN", modelProvider: "openrouter", modelName: model.id, status,
      tokenUsed: usage?.totalTokens, estimatedCost: usage?.costUsd, errorMessage, createdById: auth.ctx.userId,
      inputSummary: `${input.subject} · ${input.period}`,
    });

  try {
    const res = await orChat({
      trace: "mars_report_plan",
      client: input.subject || undefined,
      model: model.id,
      messages: buildPlanMessages(input),
      maxTokens: Math.min(MAX_TOKENS, model.maxOutput ?? MAX_TOKENS),
      jsonMode: model.jsonMode,
      reasoningEffort: model.effort,
      timeoutMs: 45_000,
    });
    await log("SUCCESS", res.usage);
    return NextResponse.json({ text: res.text });
  } catch (e) {
    const err = e as Error & { usage?: ORUsage };
    console.error("[mars-report] plan failed:", err);
    await log("FAILED", err.usage, err.message);
    return NextResponse.json({ error: "AI วางแผนไม่สำเร็จ" }, { status: 502 });
  }
}
