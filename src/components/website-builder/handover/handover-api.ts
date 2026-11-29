import type { AdvanceHandoverInput, CreateHandoverInput, HandoverDto } from "@/lib/website-builder/deploy-types";
import { api } from "../shared";

const BASE = "/api/website-builder";

export async function createHandoverRequest(projectId: string, input: CreateHandoverInput): Promise<HandoverDto> {
  const r = await api<{ handover: HandoverDto }>(`${BASE}/projects/${projectId}/handover`, { method: "POST", json: input });
  return r.handover;
}

export async function getHandoverRequest(id: string): Promise<HandoverDto> {
  const r = await api<{ handover: HandoverDto }>(`${BASE}/handovers/${id}`);
  return r.handover;
}

export async function advanceHandoverRequest(id: string, input: AdvanceHandoverInput): Promise<HandoverDto> {
  const r = await api<{ handover: HandoverDto }>(`${BASE}/handovers/${id}/advance`, { method: "POST", json: input });
  return r.handover;
}
