import type { BootstrapPorts } from "@primeo/agent-system";
import type { AgentStore } from "@primeo/integrations/supabase";
import { agentCreateSchema } from "@primeo/shared";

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
    // Le schéma applique les valeurs par défaut (fournisseur et modèle, profondeur de délégation…) que
    // la base exige : sans cela, l'insertion échoue sur `model_provider` (constaté en production).
    createAgent: (input) => store.create(agentCreateSchema.parse(input)),
  };
}
