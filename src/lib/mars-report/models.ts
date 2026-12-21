/**
 * Mars Report: which AI models the user can choose. Provider = the AI vendor (the part of an OpenRouter id before "/"),
 * then a model of that vendor. No network here: the server passes in OpenRouter's live list.
 */
import type { OrModelOption } from "@/lib/openrouter-models";
import { isModelIdSyntax } from "@/lib/ce-ai-models";
import { DEFAULT_REPORT_MODEL, type ReportProvider } from "./types";

/** shown first, in this order; the other vendors follow by name */
const FIRST = ["openai", "anthropic", "google", "x-ai", "deepseek", "qwen", "mistralai", "moonshotai", "z-ai", "meta-llama"];

const NAMES: Record<string, string> = {
  openai: "OpenAI", anthropic: "Anthropic", google: "Google", "x-ai": "xAI", deepseek: "DeepSeek", qwen: "Qwen",
  mistralai: "Mistral", moonshotai: "Moonshot AI", "z-ai": "Z.ai", "meta-llama": "Meta", meta: "Meta", nvidia: "NVIDIA",
};

/** Enough room for the data of a report and its answer */
const MIN_CONTEXT = 32_000;

export function providerOf(modelId: string): string {
  return modelId.split("/")[0] ?? "";
}

export function providerName(id: string): string {
  return NAMES[id] ?? id;
}

/** Variants (":free", ":batch"...), aliases ("~vendor/...") and OpenRouter's own routers are left out. */
function offered(m: OrModelOption): boolean {
  if (!isModelIdSyntax(m.id) || m.id.includes(":") || m.id.startsWith("~") || m.id.startsWith("openrouter/")) return false;
  return m.contextLength === undefined || m.contextLength >= MIN_CONTEXT;
}

/** "OpenAI: GPT-6.3 Astra" is shown under OpenAI as "GPT-6.3 Astra" */
function shortName(name: string): string {
  const i = name.indexOf(": ");
  return i > 0 && i < 30 ? name.slice(i + 2) : name;
}

export function groupByProvider(models: OrModelOption[]): ReportProvider[] {
  const groups = new Map<string, ReportProvider>();
  for (const m of models) {
    if (!offered(m)) continue;
    const id = providerOf(m.id);
    let g = groups.get(id);
    if (!g) groups.set(id, (g = { id, name: providerName(id), models: [] }));
    g.models.push({ id: m.id, name: shortName(m.name), inPerM: m.promptPerM ?? null, outPerM: m.completionPerM ?? null });
  }
  const rank = (id: string) => (FIRST.includes(id) ? FIRST.indexOf(id) : FIRST.length);
  const list = Array.from(groups.values());
  for (const g of list) {
    g.models.sort((a, b) =>
      Number(b.id === DEFAULT_REPORT_MODEL) - Number(a.id === DEFAULT_REPORT_MODEL)
      // "gpt-oss" sorts above "GPT-6" by name, but it is the older, smaller family
      || Number(/\boss\b/i.test(a.name)) - Number(/\boss\b/i.test(b.name)) || b.name.localeCompare(a.name, "en", { numeric: true, sensitivity: "base" }));
  }
  return list.sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
}

export interface ModelChoice {
  id: string;
  jsonMode: boolean;
  effort?: "low" | "medium" | "high";
  maxOutput?: number;
}

/** Checks the model the browser sent. null = not a model that can be used here. */
export function resolveModel(raw: unknown, models: OrModelOption[] | null, wanted: "low" | "medium" = "medium"): ModelChoice | null {
  const id = typeof raw === "string" && raw.trim() ? raw.trim() : DEFAULT_REPORT_MODEL;
  if (!isModelIdSyntax(id)) return null;
  // The live list is unavailable: a well-formed id is accepted, with no optional parameter that could be refused.
  if (!models) return { id, jsonMode: false };
  const m = models.find((x) => x.id === id);
  if (!m || !offered(m)) return null;
  return {
    id,
    jsonMode: m.jsonMode === true,
    ...(m.efforts?.includes(wanted) ? { effort: wanted } : {}),
    ...(m.maxOutput ? { maxOutput: m.maxOutput } : {}),
  };
}
