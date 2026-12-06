import type { ToolCall, ToolDefinition } from "@primeo/ai-engine";
import { toJSONSchema } from "zod";
import { evaluateToolPolicy } from "./policy";
import type { AgentTool, ToolContext, ToolDescriptorData, ToolOutcome } from "./types";

const NAME = /^[a-z][a-z0-9_]{1,63}$/;

/** Grant d'un agent pour une capacité. */
export interface ToolGrant {
  capability: string;
  authorizationLevel: 1 | 2 | 3;
  /** Périmètre précis accordé (`agent_permissions.constraints`) : jeux de données, domaines, priorité… */
  constraints?: Record<string, unknown>;
}

/**
 * Registre des outils des agents. Ajouter un outil = écrire un `AgentTool` et l'enregistrer
 * (voir `builtin.ts`) ; la capacité correspondante se crée en base (table `capabilities`).
 */
export class ToolRegistry {
  private readonly tools = new Map<string, AgentTool>();

  register<I, O>(tool: AgentTool<I, O>): this {
    if (!NAME.test(tool.name)) throw new Error(`Nom d'outil invalide : ${tool.name}.`);
    if (this.tools.has(tool.name)) throw new Error(`Outil déjà enregistré : ${tool.name}.`);
    this.tools.set(tool.name, tool as unknown as AgentTool);
    return this;
  }

  get(name: string): AgentTool | undefined {
    return this.tools.get(name);
  }

  list(): AgentTool[] {
    return [...this.tools.values()];
  }

  describe(): ToolDescriptorData[] {
    return this.list().map((tool) => ({
      name: tool.name,
      capability: tool.capability,
      title: tool.title,
      description: tool.description,
      effect: tool.effect,
      inputSchema: toJSONSchema(tool.input) as Record<string, unknown>,
      outputSchema: toJSONSchema(tool.output) as Record<string, unknown>,
    }));
  }

  /** Outils que l'agent peut utiliser, d'après ses autorisations (moindre privilège). */
  availableFor(grants: readonly ToolGrant[], options: { room?: boolean } = {}): AgentTool[] {
    const granted = new Set(grants.map((grant) => grant.capability));
    return this.list().filter(
      (tool) => granted.has(tool.capability) && (tool.scope !== "room" || options.room === true),
    );
  }

  /** Définitions exposées au modèle. */
  definitionsFor(grants: readonly ToolGrant[], options: { room?: boolean } = {}): ToolDefinition[] {
    return this.availableFor(grants, options).map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: toJSONSchema(tool.input) as Record<string, unknown>,
    }));
  }

  /**
   * Exécute un appel du modèle. Ne lève jamais : toute erreur devient un résultat que le modèle
   * peut lire et corriger. Ordre des contrôles : outil connu → autorisé → arguments valides →
   * validation requise (écriture + autonomie ≥ 2) → exécution → sortie conforme au contrat.
   */
  async execute(
    call: ToolCall,
    grants: readonly ToolGrant[],
    context: Omit<ToolContext, "authorizationLevel" | "constraints"> & {
      /** Compteur d'appels de l'exécution en cours (pour `maxCallsPerRun`). */
      callCounts?: Map<string, number>;
    },
  ): Promise<ToolOutcome> {
    const tool = this.tools.get(call.name);
    if (!tool) {
      return {
        status: "error",
        tool: call.name,
        message: `Outil inconnu : ${call.name}.`,
        summary: "Outil inconnu",
      };
    }
    const grant = grants.find((g) => g.capability === tool.capability);
    if (!grant) {
      return {
        status: "denied",
        tool: tool.name,
        message: `Tu n'es pas autorisé à utiliser « ${tool.name} ».`,
        summary: "Outil non autorisé",
      };
    }
    if (call.arguments === null) {
      return {
        status: "error",
        tool: tool.name,
        message: "Les arguments ne sont pas un JSON valide. Reformule l'appel.",
        summary: "Arguments illisibles",
      };
    }
    const parsed = tool.input.safeParse(call.arguments);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "arguments"} : ${issue.message}`)
        .join(" ; ");
      return {
        status: "error",
        tool: tool.name,
        message: `Arguments invalides — ${detail}`,
        summary: "Arguments invalides",
      };
    }

    // Périmètre : vérifié avant toute exécution (et avant toute demande de validation).
    const calls = context.callCounts?.get(tool.name) ?? 0;
    const decision = evaluateToolPolicy(tool, parsed.data, grant.constraints, calls);
    if (!decision.allowed) {
      return {
        status: "denied",
        tool: tool.name,
        message: decision.message ?? "Appel hors de ton périmètre.",
        summary: "Hors périmètre",
      };
    }
    context.callCounts?.set(tool.name, calls + 1);

    const full: ToolContext = {
      agentId: context.agentId,
      missionId: context.missionId,
      conversationId: context.conversationId,
      services: context.services,
      ...(context.consult ? { consult: context.consult } : {}),
      authorizationLevel: grant.authorizationLevel,
      constraints: grant.constraints ?? {},
    };
    try {
      if (tool.effect === "write" && grant.authorizationLevel >= 2) {
        const proposal = tool.describeProposal?.(parsed.data) ?? {
          title: tool.title,
          summary: `${tool.title} : ${JSON.stringify(parsed.data).slice(0, 500)}`,
        };
        const approval = await context.services.requestApproval({
          agentId: context.agentId,
          missionId: context.missionId,
          capability: tool.capability,
          level: grant.authorizationLevel,
          title: proposal.title,
          summary: proposal.summary,
          rationale: null,
          proposedAction: { tool: tool.name, input: parsed.data as Record<string, unknown> },
        });
        return {
          status: "pending_approval",
          tool: tool.name,
          approvalId: approval.id,
          message:
            "Action non exécutée : elle a été soumise au PDG pour validation. Informe-le que tu attends sa décision.",
          summary: "Soumise à validation",
        };
      }
      const raw = await tool.execute(parsed.data, full);
      const checked = tool.output.safeParse(raw);
      if (!checked.success) {
        return {
          status: "error",
          tool: tool.name,
          message: "Résultat de l'outil non conforme à son contrat.",
          summary: "Sortie non conforme",
        };
      }
      return { status: "ok", tool: tool.name, output: checked.data, summary: "Réussi" };
    } catch (error) {
      return {
        status: "error",
        tool: tool.name,
        message: error instanceof Error ? error.message : "Erreur inattendue.",
        summary: "Échec",
      };
    }
  }
}
