import "server-only";

import {
  connectorTestSchema,
  integrationsOverviewSchema,
  mcpServerSchema,
  workflowRunListSchema,
  workflowRunSchema,
  type McpServerWrite,
  type WorkflowDefinitionWrite,
} from "@primeo/shared";
import { z } from "zod";
import { callApi } from "@/services/api/client";

const ok = z.object({ ok: z.literal(true) });
const idResult = z.object({ id: z.uuid() });
const started = z.object({ runId: z.uuid() });
const servers = z.object({ items: z.array(mcpServerSchema) });

export const fetchIntegrations = () =>
  callApi("/integrations/overview", { schema: integrationsOverviewSchema });
export const fetchRuns = (query: { status?: string; limit?: number } = {}) =>
  callApi("/integrations/runs", {
    schema: workflowRunListSchema,
    query: query as Record<string, string | number | undefined>,
  });
export const fetchRun = (id: string) =>
  callApi(`/integrations/runs/${id}`, { schema: workflowRunSchema });
export const testN8n = () =>
  callApi("/integrations/n8n/test", { schema: connectorTestSchema, method: "POST" });
export const testZoho = () =>
  callApi("/integrations/zoho/test", { schema: connectorTestSchema, method: "POST" });
export const saveWorkflow = (id: string | null, body: WorkflowDefinitionWrite) =>
  callApi(id ? `/integrations/workflows/${id}` : "/integrations/workflows", {
    schema: idResult,
    method: id ? "PUT" : "POST",
    body,
  });
export const deleteWorkflow = (id: string) =>
  callApi(`/integrations/workflows/${id}`, { schema: ok, method: "DELETE" });
export const runWorkflow = (slug: string, input: Record<string, unknown>) =>
  callApi(`/integrations/workflows/${slug}/run`, {
    schema: started,
    method: "POST",
    body: { input },
  });
export const cancelRun = (id: string) =>
  callApi(`/integrations/runs/${id}/cancel`, { schema: ok, method: "POST" });
export const fetchMcpServers = () => callApi("/integrations/mcp-servers", { schema: servers });
export const saveMcpServer = (id: string | null, body: McpServerWrite) =>
  callApi(id ? `/integrations/mcp-servers/${id}` : "/integrations/mcp-servers", {
    schema: idResult,
    method: id ? "PUT" : "POST",
    body,
  });
export const deleteMcpServer = (id: string) =>
  callApi(`/integrations/mcp-servers/${id}`, { schema: ok, method: "DELETE" });
export const discoverMcpServer = (id: string) =>
  callApi(`/integrations/mcp-servers/${id}/discover`, {
    schema: connectorTestSchema,
    method: "POST",
  });
