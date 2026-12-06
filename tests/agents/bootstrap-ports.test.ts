import { bootstrapDirectors, DIRECTOR_BLUEPRINTS } from "@primeo/agent-system";
import type { AgentStore } from "@primeo/integrations/supabase";
import { describe, expect, it } from "vitest";
import { bootstrapPortsOf } from "../../apps/api/src/modules/agents/bootstrap-ports";

describe("adaptateur d'amorçage (régression : model_provider nul en production)", () => {
  it("transmet au store un agent complet, avec fournisseur et modèle par défaut", async () => {
    const received: Record<string, unknown>[] = [];
    const store = {
      create: async (input: Record<string, unknown>) => {
        received.push(input);
        return { id: "a1", displayName: String(input.displayName) };
      },
    } as unknown as AgentStore;
    const blueprint = DIRECTOR_BLUEPRINTS[0]!;
    await bootstrapPortsOf(store).createAgent({
      kind: "director",
      departmentId: "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a10",
      displayName: blueprint.displayName,
      title: blueprint.title,
      systemInstructions: blueprint.instructions,
      responsibilities: blueprint.responsibilities,
      autonomyLevel: blueprint.autonomyLevel,
      status: "active",
      objectives: [],
      tools: [],
    } as never);
    expect(received[0]).toMatchObject({ modelProvider: "anthropic" });
    expect(typeof received[0]!.modelName).toBe("string");
    expect(received[0]!.maxDelegationDepth).toBeTypeOf("number");
  });

  it("amorce les 7 directions de bout en bout avec les vrais plans", async () => {
    const slugs = [...new Set(DIRECTOR_BLUEPRINTS.map((b) => b.departmentSlug))];
    const tools = [
      ...new Set(DIRECTOR_BLUEPRINTS.flatMap((b) => b.tools.map((t) => t.capability))),
    ];
    const inserted: Record<string, unknown>[] = [];
    const store = {
      listDepartments: async () =>
        slugs.map((slug, i) => ({
          id: `00000000-0000-4000-8000-00000000000${i + 1}`,
          slug,
          name: slug,
        })),
      listCapabilities: async () =>
        tools.map((slug, i) => ({ id: `00000000-0000-4000-9000-00000000000${i + 1}`, slug })),
      list: async () => [],
      create: async (input: Record<string, unknown>) => {
        inserted.push(input);
        return { id: "x", displayName: String(input.displayName) };
      },
    } as unknown as AgentStore;
    const report = await bootstrapDirectors(bootstrapPortsOf(store));
    expect(report.failed).toEqual([]);
    expect(report.created).toHaveLength(DIRECTOR_BLUEPRINTS.length);
    expect(inserted.every((row) => row.modelProvider === "anthropic")).toBe(true);
  });
});
