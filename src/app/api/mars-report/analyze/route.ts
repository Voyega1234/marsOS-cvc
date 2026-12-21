import { NextRequest, NextResponse } from "next/server";
import { orChat, type ORUsage } from "@/lib/openrouter";
import { listOrModels } from "@/lib/openrouter-models";
import { logAIJob } from "@/lib/logAIJob";
import { buildAnalysisMessages, parseAnalysis, readAiInput } from "@/lib/mars-report/ai";
import { resolveModel } from "@/lib/mars-report/models";
import { reportCtx } from "@/lib/mars-report/server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Reasoning counts as output; a report's text itself is 2,000 to 5,000 tokens */
const MAX_TOKENS = 20_000;

/** POST { request, subject, period, sources: [{source,target,facts,notes,empty}], model } → { analysis, usage } */
export async function POST(req: NextRequest) {
  const auth = await reportCtx();
  if ("error" in auth) return auth.error;
  const body = await req.json().catch(() => null);
  const input = readAiInput(body);
  if (typeof input === "string") return NextResponse.json({ error: input }, { status: 400 });
  const model = resolveModel(body?.model, (await listOrModels())?.text ?? null);
  if (!model) return NextResponse.json({ error: "ไม่พบโมเดลที่เลือก กรุณาเลือกโมเดลอื่น" }, { status: 400 });

  const log = (status: "SUCCESS" | "FAILED", usage?: ORUsage, errorMessage?: string) =>
    logAIJob({
      organizationId: auth.ctx.orgId, jobType: "MARS_REPORT_ANALYZE", modelProvider: "openrouter", modelName: model.id, status,
      tokenUsed: usage?.totalTokens, estimatedCost: usage?.costUsd, errorMessage, createdById: auth.ctx.userId,
      inputSummary: `${input.subject} · ${input.period.label} · ${input.sources.map((s) => s.source).join(", ")}`,
    });

  let usage: ORUsage | undefined;
  try {
    const res = await orChat({
      trace: "mars_report_analyze",
      client: input.subject || undefined,
      model: model.id,
      messages: buildAnalysisMessages(input),
      maxTokens: Math.min(MAX_TOKENS, model.maxOutput ?? MAX_TOKENS),
      jsonMode: model.jsonMode,
      reasoningEffort: model.effort,
      timeoutMs: 280_000,
    });
    usage = res.usage;
    const analysis = parseAnalysis(res.text, input);
    if (!analysis) {
      const cut = res.finishReason === "length";
      await log("FAILED", usage, cut ? "answer cut at max tokens" : "answer is not the expected JSON");
      return NextResponse.json({ error: cut ? "คำตอบของโมเดลยาวเกินเพดาน ลองโมเดลอื่น" : "โมเดลตอบไม่ตรงรูปแบบ ลองใหม่หรือเลือกโมเดลอื่น" }, { status: 502 });
    }
    await log("SUCCESS", usage);
    return NextResponse.json({ analysis, usage: { model: model.id, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, costUsd: usage.costUsd } });
  } catch (e) {
    const err = e as Error & { usage?: ORUsage };
    console.error("[mars-report] analyze failed:", err);
    await log("FAILED", err.usage ?? usage, err.message);
    const slow = err.name === "TimeoutError" || err.name === "AbortError";
    return NextResponse.json({ error: slow ? "โมเดลใช้เวลานานเกินไป ลองใหม่หรือเลือกโมเดลที่เร็วกว่า" : "เรียก AI ไม่สำเร็จ ลองใหม่หรือเลือกโมเดลอื่น" }, { status: 502 });
  }
}
