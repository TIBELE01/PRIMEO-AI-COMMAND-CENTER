"use server";

import type {
  ConnectorTest,
  IntegrationsOverview,
  McpServerWrite,
  WorkflowDefinitionWrite,
  WorkflowRun,
  WorkflowRunList,
} from "@primeo/shared";
import { revalidatePath } from "next/cache";
import { runAction, type ActionResult } from "@/services/api/action-result";
import * as api from "./api";

type Done = ActionResult<{ ok: true }>;
const okDone = { ok: true as const };
const PATH = "/integrations";

async function mutate<T>(
  tag: string,
  message: string,
  fn: () => Promise<T>,
): Promise<ActionResult<T>> {
  const result = await runAction(tag, message, fn);
  if (result.ok) revalidatePath(PATH);
  return result;
}

export async function refreshIntegrationsAction(): Promise<ActionResult<IntegrationsOverview>> {
  return runAction("integrations", "Actualisation impossible.", () => api.fetchIntegrations());
}
export async function listRunsAction(status?: string): Promise<ActionResult<WorkflowRunList>> {
  return runAction("integrations", "Exécutions indisponibles.", () =>
    api.fetchRuns({ limit: 30, ...(status ? { status } : {}) }),
  );
}
export async function getRunAction(id: string): Promise<ActionResult<WorkflowRun>> {
  return runAction("integrations", "Exécution introuvable.", () => api.fetchRun(id));
}
export async function testN8nAction(): Promise<ActionResult<ConnectorTest>> {
  return runAction("integrations", "Test impossible.", () => api.testN8n());
}
export async function testZohoAction(): Promise<ActionResult<ConnectorTest>> {
  return runAction("integrations", "Test impossible.", () => api.testZoho());
}
export async function saveWorkflowAction(
  id: string | null,
  body: WorkflowDefinitionWrite,
): Promise<Done> {
  return mutate("integrations", "Workflow non enregistré.", async () => {
    await api.saveWorkflow(id, body);
    return okDone;
  });
}
export async function deleteWorkflowAction(id: string): Promise<Done> {
  return mutate("integrations", "Suppression impossible.", async () => {
    await api.deleteWorkflow(id);
    return okDone;
  });
}
export async function runWorkflowAction(
  slug: string,
  input: Record<string, unknown>,
): Promise<ActionResult<{ runId: string }>> {
  return mutate("integrations", "Lancement impossible.", () => api.runWorkflow(slug, input));
}
export async function cancelRunAction(id: string): Promise<Done> {
  return mutate("integrations", "Annulation impossible.", async () => {
    await api.cancelRun(id);
    return okDone;
  });
}
export async function saveMcpServerAction(id: string | null, body: McpServerWrite): Promise<Done> {
  return mutate("integrations", "Serveur MCP non enregistré.", async () => {
    await api.saveMcpServer(id, body);
    return okDone;
  });
}
export async function deleteMcpServerAction(id: string): Promise<Done> {
  return mutate("integrations", "Suppression impossible.", async () => {
    await api.deleteMcpServer(id);
    return okDone;
  });
}
export async function discoverMcpServerAction(id: string): Promise<ActionResult<ConnectorTest>> {
  return mutate("integrations", "Découverte impossible.", () => api.discoverMcpServer(id));
}
