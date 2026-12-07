import type {
  McpServer,
  McpServerWrite,
  WorkflowDefinition,
  WorkflowDefinitionWrite,
  WorkflowRun,
  WorkflowRunList,
} from "@primeo/shared";
import type { TypedSupabaseClient } from "./clients";
import { callRpc } from "./agent-runtime";

const clean = <T extends object>(value: T): Record<string, unknown> =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined));

/** Données du catalogue et des exécutions, côté utilisateur (jeton du PDG). */
export interface ConnectorStore {
  overview(): Promise<{
    workflows: WorkflowDefinition[];
    runs: { running: number; failed24h: number; succeeded24h: number };
    mcpServers: McpServer[];
  }>;
  catalog(enabledOnly: boolean): Promise<{ items: WorkflowDefinition[] }>;
  saveWorkflow(id: string | null, data: WorkflowDefinitionWrite): Promise<string>;
  deleteWorkflow(id: string): Promise<void>;
  listRuns(query: {
    workflowId?: string | undefined;
    status?: string | undefined;
    agentId?: string | undefined;
    limit?: number | undefined;
    offset?: number | undefined;
  }): Promise<WorkflowRunList>;
  getRun(id: string): Promise<WorkflowRun>;
  startRun(slug: string, input: Record<string, unknown>): Promise<{ runId: string }>;
  cancelRun(id: string): Promise<void>;
  listMcpServers(): Promise<{ items: McpServer[] }>;
  saveMcpServer(id: string | null, data: McpServerWrite): Promise<string>;
  deleteMcpServer(id: string): Promise<void>;
}

export function createConnectorStore(client: TypedSupabaseClient): ConnectorStore {
  const rpc = <T>(fn: string, args: Record<string, unknown> = {}) => callRpc<T>(client, fn, args);
  const run = async (fn: string, args: Record<string, unknown> = {}) => {
    await callRpc(client, fn, args);
  };
  return {
    overview: () => rpc("integrations_overview"),
    catalog: (enabledOnly) => rpc("workflow_catalog", { p_enabled_only: enabledOnly }),
    saveWorkflow: (id, data) =>
      rpc<string>("workflow_definition_save", { p_id: id, p_data: clean(data) }),
    deleteWorkflow: (id) => run("workflow_definition_delete", { p_id: id }),
    listRuns: (query) => rpc("workflow_runs_list", { p_filter: clean(query) }),
    getRun: (id) => rpc("workflow_run_get", { p_id: id }),
    startRun: (slug, input) => rpc("workflow_run_start", { p_slug: slug, p_input: input }),
    cancelRun: (id) => run("workflow_run_cancel", { p_id: id }),
    listMcpServers: () => rpc("mcp_servers_list"),
    saveMcpServer: (id, data) => rpc<string>("mcp_server_save", { p_id: id, p_data: clean(data) }),
    deleteMcpServer: (id) => run("mcp_server_delete", { p_id: id }),
  };
}

export interface WorkflowRunBegin {
  skip: boolean;
  status?: string;
  slug?: string;
  webhookPath?: string;
  input?: Record<string, unknown>;
  timeoutSeconds?: number;
  agentId?: string | null;
  missionId?: string | null;
  attempts?: number;
}

/** Moteur de traitement et outils des agents (clé de service). */
export interface ConnectorJobStore {
  begin(runId: string): Promise<WorkflowRunBegin>;
  finish(
    runId: string,
    status: "succeeded" | "failed" | "waiting",
    output: unknown,
    error: string | null,
  ): Promise<{ applied: boolean; status: string }>;
  catalog(): Promise<
    {
      slug: string;
      name: string;
      description: string;
      inputFields: { name: string; type: string; required?: boolean | undefined }[];
    }[]
  >;
  start(input: {
    slug: string;
    input: Record<string, unknown>;
    agentId: string;
    missionId: string | null;
  }): Promise<{ runId: string }>;
  getRun(runId: string): Promise<WorkflowRun>;
  resolveMcp(slug: string): Promise<McpServer & { url: string }>;
  recordMcpCheck(
    id: string,
    ok: boolean,
    error: string | null,
    tools: unknown[] | null,
  ): Promise<void>;
}

export function createConnectorJobStore(client: TypedSupabaseClient): ConnectorJobStore {
  return {
    begin: (runId) => callRpc(client, "workflow_run_begin", { p_id: runId }),
    finish: (runId, status, output, error) =>
      callRpc(client, "workflow_run_finish", {
        p_id: runId,
        p_status: status,
        p_output: output === undefined ? null : output,
        p_error: error,
      }),
    async catalog() {
      const result = await callRpc<{ items: WorkflowDefinition[] }>(client, "workflow_catalog", {
        p_enabled_only: true,
      });
      return result.items.map((w) => ({
        slug: w.slug,
        name: w.name,
        description: w.description,
        inputFields: w.inputFields,
      }));
    },
    start: ({ slug, input, agentId, missionId }) =>
      callRpc(client, "workflow_run_start", {
        p_slug: slug,
        p_input: input,
        p_agent_id: agentId,
        p_mission_id: missionId,
      }),
    getRun: (runId) => callRpc(client, "workflow_run_get", { p_id: runId }),
    resolveMcp: (slug) => callRpc(client, "mcp_server_resolve", { p_slug: slug }),
    recordMcpCheck: async (id, ok, error, tools) => {
      await callRpc(client, "mcp_server_record_check", {
        p_id: id,
        p_ok: ok,
        p_error: error,
        p_tools: tools ?? [],
      });
    },
  };
}
