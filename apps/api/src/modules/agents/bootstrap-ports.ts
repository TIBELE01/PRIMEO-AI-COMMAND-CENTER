import type { BootstrapPorts } from "@primeo/agent-system";
import type { AgentStore } from "@primeo/integrations/supabase";

/** Adapte un `AgentStore` aux ports de l'amorçage (route API et script CLI partagent le même code). */
export function bootstrapPortsOf(store: AgentStore): BootstrapPorts {
  return {
    departments: async () => store.listDepartments(),
    capabilities: async () =>
      (await store.listCapabilities()).map(({ id, slug }) => ({ id, slug })),
    agents: async () =>
      (await store.list()).map((agent) => ({
        departmentId: agent.departmentId,
        kind: agent.kind,
        status: agent.status,
      })),
    createAgent: (input) => store.create(input as Parameters<AgentStore["create"]>[0]),
  };
}
