/**
 * Website Builder AI engine: shared types. No server imports here, so tests and the browser can use it.
 * The engine never talks to a model directly: every operation takes an injectable AiCaller.
 */

export const AI_OPERATIONS = [
  "website_builder.company_analysis",
  "website_builder.design_direction",
  "website_builder.site_copy",
  "website_builder.critique",
  "website_builder.chat_edit",
  "website_builder.seo_meta",
  "website_builder.profile_fill",
] as const;

export type AiOperation = (typeof AI_OPERATIONS)[number];

export const OP = {
  companyAnalysis: "website_builder.company_analysis",
  designDirection: "website_builder.design_direction",
  siteCopy: "website_builder.site_copy",
  critique: "website_builder.critique",
  chatEdit: "website_builder.chat_edit",
  seoMeta: "website_builder.seo_meta",
  profileFill: "website_builder.profile_fill",
} as const satisfies Record<string, AiOperation>;

/** "website_builder.chat_edit" -> "WEBSITE_BUILDER_CHAT_EDIT" (the AI Cost page groups WEBSITE_BUILDER_*). */
export function aiJobType(operation: AiOperation): string {
  return operation.replace(/[^A-Za-z0-9]+/g, "_").toUpperCase();
}

/** "website_builder.chat_edit" -> "chat_edit". */
export function operationTail(operation: AiOperation): string {
  const i = operation.indexOf(".");
  return i < 0 ? operation : operation.slice(i + 1);
}

export interface AiCallRequest {
  operation: AiOperation;
  system: string;
  user: string;
  maxTokens: number;
  jsonMode: true;
}

export interface AiCallResponse {
  text: string;
  tokens: number;
  costUsd: number;
  model: string;
}

export type AiCaller = (req: AiCallRequest) => Promise<AiCallResponse>;

export interface AiUsage {
  tokens: number;
  costUsd: number;
  model: string;
}

export interface AiSuccess<T> {
  ok: true;
  value: T;
  usage: AiUsage;
}

export interface AiFailure {
  ok: false;
  error: string;
  problems?: string[];
  usage: AiUsage;
}

export type AiResult<T> = AiSuccess<T> | AiFailure;
