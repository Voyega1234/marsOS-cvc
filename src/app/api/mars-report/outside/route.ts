import { NextRequest, NextResponse } from "next/server";
import { orChat, type ORUsage } from "@/lib/openrouter";
import { listOrModels } from "@/lib/openrouter-models";
import { logAIJob } from "@/lib/logAIJob";
import { readAiInput } from "@/lib/mars-report/ai";
import { resolveModel } from "@/lib/mars-report/models";
import { buildOutsideMessages, parseOutside } from "@/lib/mars-report/outside";
import { reportCtx } from "@/lib/mars-report/server";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const MAX_TOKENS = 6_000;

/** POST <same body as /analyze> → { notes: OutsideNote[], costUsd }: things on the web that belong next to this report */
export async function POST(req: NextRequest) {
  const auth = await reportCtx();
  if ("error" in auth) return auth.error;
  const body = await req.json().catch(() => null);
  const input = readAiInput(body);
  if (typeof input === "string") return NextResponse.json({ error: input }, { status: 400 });
  const model = resolveModel(body?.model, (await listOrModels())?.text ?? null, "low");
  if (!model) return NextResponse.json({ error: "ไม่พบโมเดลที่เลือก กรุณาเลือกโมเดลอื่น" }, { status: 400 });

  const log = (status: "SUCCESS" | "FAILED", usage?: ORUsage, errorMessage?: string) =>
    logAIJob({
      organizationId: auth.ctx.orgId, jobType: "MARS_REPORT_OUTSIDE", modelProvider: "openrouter", modelName: model.id, status,
      tokenUsed: usage?.totalTokens, estimatedCost: usage?.costUsd, errorMessage, createdById: auth.ctx.userId,
      inputSummary: `${input.subject} · ${input.period.label}`,
    });

  let usage: ORUsage | undefined;
  try {
    const res = await orChat({
      trace: "mars_report_outside",
      client: input.subject || undefined,
      model: model.id,
      messages: buildOutsideMessages(input),
      maxTokens: Math.min(MAX_TOKENS, model.maxOutput ?? MAX_TOKENS),
      reasoningEffort: model.effort,
      webSearch: true,
      webSearchOptions: { maxResults: 8 },
      timeoutMs: 110_000,
    });
    usage = res.usage;
    const notes = parseOutside(res.text, res.citations);
    if (!notes) {
      await log("FAILED", usage, "answer is not the expected JSON");
      return NextResponse.json({ error: "ค้นข้อมูลภายนอกไม่สำเร็จ" }, { status: 502 });
    }
    await log("SUCCESS", usage);
    return NextResponse.json({ notes, costUsd: usage.costUsd ?? 0 });
  } catch (e) {
    const err = e as Error & { usage?: ORUsage };
    console.error("[mars-report] outside failed:", err);
    await log("FAILED", err.usage ?? usage, err.message);
    return NextResponse.json({ error: "ค้นข้อมูลภายนอกไม่สำเร็จ" }, { status: 502 });
  }
}
