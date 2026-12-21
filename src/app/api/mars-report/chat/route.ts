import { NextRequest, NextResponse } from "next/server";
import { orChatStream, type ORUsage } from "@/lib/openrouter";
import { listOrModels } from "@/lib/openrouter-models";
import { logAIJob } from "@/lib/logAIJob";
import { buildChatSystem, readAiInput } from "@/lib/mars-report/ai";
import { resolveModel } from "@/lib/mars-report/models";
import { wantsOutside } from "@/lib/mars-report/skills";
import { reportCtx } from "@/lib/mars-report/server";
import type { ChatTurn, ReportAnalysis } from "@/lib/mars-report/types";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_TOKENS = 8_000;
const MAX_TURNS = 12;

function readTurns(raw: unknown): ChatTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((t): t is ChatTurn => !!t && (t.role === "user" || t.role === "assistant") && typeof t.content === "string" && !!t.content.trim())
    .slice(-MAX_TURNS)
    .map((t) => ({ role: t.role, content: t.content.slice(0, 8_000) }));
}

/**
 * POST { report: <same body as /analyze>, analysis, messages, model } → a question about a report that was already made.
 * Answers as NDJSON lines: {"d": text} ... then {"done": usage} or {"error": message}.
 */
export async function POST(req: NextRequest) {
  const auth = await reportCtx();
  if ("error" in auth) return auth.error;
  const body = await req.json().catch(() => null);
  const input = readAiInput(body?.report);
  if (typeof input === "string") return NextResponse.json({ error: input }, { status: 400 });
  const turns = readTurns(body?.messages);
  if (!turns.length || turns[turns.length - 1].role !== "user") return NextResponse.json({ error: "ไม่มีคำถาม" }, { status: 400 });
  const model = resolveModel(body?.model, (await listOrModels())?.text ?? null, "low");
  if (!model) return NextResponse.json({ error: "ไม่พบโมเดลที่เลือก กรุณาเลือกโมเดลอื่น" }, { status: 400 });
  const rawAnalysis = body?.analysis;
  const analysis = rawAnalysis && typeof rawAnalysis === "object" && JSON.stringify(rawAnalysis).length < 60_000 ? (rawAnalysis as ReportAnalysis) : null;

  const log = (status: "SUCCESS" | "FAILED", usage?: ORUsage, errorMessage?: string) =>
    logAIJob({
      organizationId: auth.ctx.orgId, jobType: "MARS_REPORT_CHAT", modelProvider: "openrouter", modelName: model.id, status,
      tokenUsed: usage?.totalTokens, estimatedCost: usage?.costUsd, errorMessage, createdById: auth.ctx.userId,
      inputSummary: `${input.subject} · ${input.period.label}`,
    });

  // The web is searched only when the question asks for something outside the report: every search costs money
  const web = wantsOutside(turns[turns.length - 1].content);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (o: unknown) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(o)}\n`));
        } catch {
          open = false; // the browser left; the answer is still read to the end so its cost is recorded
        }
      };
      try {
        const res = await orChatStream({
          trace: "mars_report_chat",
          client: input.subject || undefined,
          model: model.id,
          messages: [{ role: "system", content: buildChatSystem(input, analysis, web) }, ...turns],
          maxTokens: Math.min(MAX_TOKENS, model.maxOutput ?? MAX_TOKENS),
          reasoningEffort: model.effort,
          timeoutMs: 280_000,
          ...(web ? { webSearch: true, webSearchOptions: { maxResults: 6 } } : {}),
          onDelta: (d) => send({ d }),
        });
        await log("SUCCESS", res.usage);
        send({ done: { model: model.id, inputTokens: res.usage.inputTokens, outputTokens: res.usage.outputTokens, costUsd: res.usage.costUsd }, cut: res.finishReason === "length", citations: res.citations.slice(0, 8) });
      } catch (e) {
        const err = e as Error & { usage?: ORUsage };
        console.error("[mars-report] chat failed:", err);
        await log("FAILED", err.usage, err.message);
        send({ error: "เรียก AI ไม่สำเร็จ ลองใหม่หรือเลือกโมเดลอื่น" });
      }
      if (open) controller.close();
    },
    cancel() { /* see send() */ },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}
