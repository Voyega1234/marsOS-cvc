import { NextResponse } from "next/server";
import { listOrModels } from "@/lib/openrouter-models";
import { groupByProvider } from "@/lib/mars-report/models";
import { reportCtx } from "@/lib/mars-report/server";
import { DEFAULT_REPORT_MODEL, type ReportModelsResponse } from "@/lib/mars-report/types";

export const dynamic = "force-dynamic";

/** GET → providers with their models and prices, for the model picker */
export async function GET() {
  const auth = await reportCtx();
  if ("error" in auth) return auth.error;
  const lists = await listOrModels();
  const body: ReportModelsResponse = { providers: lists ? groupByProvider(lists.text) : null, defaultModel: DEFAULT_REPORT_MODEL };
  return NextResponse.json(body);
}
