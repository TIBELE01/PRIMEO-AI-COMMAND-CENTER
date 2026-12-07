import type { AIEngine } from "@primeo/ai-engine";
import {
  createRuntimeExtensions,
  type InvocationPorts,
  type ToolRegistry,
  type ToolServices,
} from "@primeo/agent-system";
import type {
  AgentMemoryStore,
  AgentRuntimeStore,
  AgentStore,
} from "@primeo/integrations/supabase";

/**
 * Assemble les ports du moteur d'invocation pour une personne connectée : toutes les lectures et
 * écritures passent par un client Supabase portant son jeton (RLS + fonctions SECURITY DEFINER).
 */
export function createInvocationPorts(deps: {
  store: AgentStore;
  memory: AgentMemoryStore;
  runtime: AgentRuntimeStore;
  engine: AIEngine;
  registry: ToolRegistry;
  /** Services des intégrations externes (n8n, Zoho, MCP) pour la personne connectée. */
  extraServices?: Partial<ToolServices>;
}): InvocationPorts {
  const { store, memory, runtime, engine, registry } = deps;
  const extensions = createRuntimeExtensions(runtime);
  return {
    getAgent: (id) => store.get(id),
    getGrants: (agentId) => runtime.getGrants(agentId),
    listMemory: (agentId) => memory.listLive(agentId),
    runtime,
    engine,
    registry,
    knowledge: extensions.knowledge,
    budget: extensions.budget,
    safeguards: extensions.safeguards,
    outputs: extensions.outputs,
    services: {
      ...extensions.services,
      queryDataset: (query) => runtime.queryDataset(query),
      readFileText: (fileId, max) => runtime.readFileText(fileId, max),
      createMission: (input) => runtime.createMission(input),
      requestApproval: (input) => runtime.requestApproval(input),
      saveMemory: async (agentId, input) => {
        const entry = await memory.add(agentId, input);
        return { id: entry.id };
      },
      ...deps.extraServices,
    },
  };
}
