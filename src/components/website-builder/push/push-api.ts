/** Typed calls of the push screen. Every request goes through `api` (throws an Error with the Thai message). */
import type {
  AbandonDeploymentInput, AdvanceOutput, CancelDeploymentInput, ConfirmDeploymentInput, CreateDeploymentInput,
  DeploymentDto, DeploymentListResponse, DeployTargets, RollbackDeploymentInput, SetDeployTargetInput,
} from "@/lib/website-builder/deploy-types";
import { api } from "../shared";

const post = (url: string, json?: unknown) => ({ method: "POST", json: json === undefined ? {} : json });

export const pushApi = {
  list: (projectId: string) => api<DeploymentListResponse>(`/api/website-builder/projects/${projectId}/deployments`),
  create: (projectId: string, input: CreateDeploymentInput) =>
    api<{ deployment: DeploymentDto }>(`/api/website-builder/projects/${projectId}/deployments`, post("", input)),
  setTarget: (projectId: string, input: SetDeployTargetInput) =>
    api<{ targets: DeployTargets }>(`/api/website-builder/projects/${projectId}/deployments/targets`, { method: "PUT", json: input }),
  advance: (id: string) => api<AdvanceOutput>(`/api/website-builder/deployments/${id}/advance`, { method: "POST" }),
  confirm: (id: string, input: ConfirmDeploymentInput) =>
    api<{ deployment: DeploymentDto }>(`/api/website-builder/deployments/${id}/confirm`, post("", input)),
  cancel: (id: string, input: CancelDeploymentInput) =>
    api<{ deployment: DeploymentDto }>(`/api/website-builder/deployments/${id}/cancel`, post("", input)),
  rollback: (id: string, input: RollbackDeploymentInput) =>
    api<{ deployment: DeploymentDto }>(`/api/website-builder/deployments/${id}/rollback`, post("", input)),
  abandon: (id: string, input: AbandonDeploymentInput) =>
    api<{ deployment: DeploymentDto }>(`/api/website-builder/deployments/${id}/abandon`, post("", input)),
};
