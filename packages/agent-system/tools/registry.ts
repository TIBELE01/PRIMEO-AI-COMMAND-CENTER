import type { OutputGuard } from "../invocation/safeguards";
import { describeBlock } from "../validation";
import type { ToolCall, ToolDefinition } from "@primeo/ai-engine";
import { toJSONSchema } from "zod";
import { resolveLevel } from "../permissions/levels";
import { evaluateToolPolicy } from "./policy";
import type {
  AgentTool,
  DryRunReport,
  ToolContext,
  ToolDescriptorData,
  ToolJournal,
  ToolOutcome,
} from "./types";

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
    if (tool.effect === "write" && !tool.dryRun) {
      throw new Error(
        `L'outil « ${tool.name} » modifie des données : il doit fournir une simulation (dryRun).`,
      );
    }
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
   * UNIQUE point d'exécution d'un outil (P56). Ne lève jamais : toute erreur devient un résultat que le
   * modèle peut lire et corriger. Chaque étape est journalisée. Ordre des contrôles :
   *   outil connu → autorisé → arguments valides → périmètre → interrupteur et limite de fréquence
   *   (ouverture du journal) → [niveau de permission (P61) ; écriture ou niveau ≥ 2 : SIMULATION
   *   obligatoire → validation humaine si le niveau l'exige] → exécution → sortie conforme au contrat → journal.
   * Fermé par défaut : si le journal est indisponible, l'outil n'est PAS exécuté.
   * `dryRun: true` : simule seulement (rien n'est modifié), pour tout type d'outil.
   */
  async execute(
    call: ToolCall,
    grants: readonly ToolGrant[],
    context: Omit<ToolContext, "authorizationLevel" | "constraints"> & {
      /** Journal et limites : obligatoire, aucun outil ne s'exécute sans. */
      journal: ToolJournal;
      /** Compteur d'appels de l'exécution en cours (pour `maxCallsPerRun`). */
      callCounts?: Map<string, number>;
      /** Simuler sans exécuter. */
      dryRun?: boolean;
      /**
       * Action DÉJÀ approuvée par un humain : seul le moteur d'orchestration (exécution après
       * approbation, P63) le renseigne. La simulation et tous les autres contrôles restent appliqués.
       */
      approval?: { approvalId: string };
      /** Contrôle des sorties (P69) : valide les arguments des outils d'écriture avant exécution. */
      outputs?: OutputGuard;
    },
  ): Promise<ToolOutcome> {
    const { journal } = context;
    const tool = this.tools.get(call.name);
    const entryBase = {
      agentId: context.agentId,
      missionId: context.missionId,
      conversationId: context.conversationId,
      tool: call.name.slice(0, 64),
      capability: tool?.capability ?? "",
      effect: tool?.effect ?? ("read" as const),
      input: call.arguments,
    };
    const refuse = async (
      status: "denied" | "error",
      message: string,
      summary: string,
    ): Promise<ToolOutcome> => {
      await journal.denied({ ...entryBase, status, message }).catch(() => undefined);
      return { status, tool: call.name, message, summary };
    };

    if (!tool) return refuse("error", `Outil inconnu : ${call.name}.`, "Outil inconnu");
    const grant = grants.find((g) => g.capability === tool.capability);
    if (!grant) {
      return refuse(
        "denied",
        `Tu n'es pas autorisé à utiliser « ${tool.name} ».`,
        "Outil non autorisé",
      );
    }
    if (call.arguments === null) {
      return refuse(
        "error",
        "Les arguments ne sont pas un JSON valide. Reformule l'appel.",
        "Arguments illisibles",
      );
    }
    const parsed = tool.input.safeParse(call.arguments);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "arguments"} : ${issue.message}`)
        .join(" ; ");
      return refuse("error", `Arguments invalides — ${detail}`, "Arguments invalides");
    }

    // Périmètre : vérifié avant toute exécution (et avant toute demande de validation).
    const calls = context.callCounts?.get(tool.name) ?? 0;
    const decision = evaluateToolPolicy(tool, parsed.data, grant.constraints, calls);
    if (!decision.allowed) {
      return refuse("denied", decision.message ?? "Appel hors de ton périmètre.", "Hors périmètre");
    }
    context.callCounts?.set(tool.name, calls + 1);

    // Contrôle des sorties (P69) : cohérence, format, conformité, fuites. Seulement pour les
    // outils qui écrivent ; un blocage est journalisé comme refus, un avertissement n'arrête rien.
    if (context.outputs && tool.effect === "write") {
      const verdict = await context.outputs
        .validate(
          { surface: "tool_input", subject: tool.name, data: parsed.data },
          { agentId: context.agentId, missionId: context.missionId },
        )
        .catch(() => null);
      if (verdict?.verdict === "block") {
        return refuse("denied", describeBlock(verdict), "Sortie bloquée");
      }
    }

    // Niveau de permission appliqué STRICTEMENT avant toute exécution (P61).
    const levelDecision = resolveLevel(tool, grant);
    const full: ToolContext = {
      agentId: context.agentId,
      missionId: context.missionId,
      conversationId: context.conversationId,
      services: context.services,
      ...(context.consult ? { consult: context.consult } : {}),
      authorizationLevel: levelDecision.level,
      constraints: grant.constraints ?? {},
    };
    const sensitive = tool.effect === "write" || levelDecision.gate === "approval";

    // Interrupteur + limite de fréquence + ligne de journal. Échec du journal : on n'exécute pas.
    const started = Date.now();
    let opened;
    try {
      opened = await journal.begin({
        ...entryBase,
        input: parsed.data,
        mode: context.dryRun ? "dry_run" : "real",
      });
    } catch {
      return {
        status: "error",
        tool: tool.name,
        message:
          "Le journal des outils est indisponible : l'action n'a pas été exécutée par précaution.",
        summary: "Journal indisponible",
      };
    }
    if (!opened.allowed) {
      return { status: "denied", tool: tool.name, message: opened.reason, summary: "Refusé" };
    }
    const entryId = opened.id;
    const finish = (
      status: Parameters<ToolJournal["finish"]>[1]["status"],
      summary: string,
      extra: { error?: string; approvalId?: string } = {},
    ) =>
      journal
        .finish(entryId, { status, summary, durationMs: Date.now() - started, ...extra })
        .catch(() => undefined);

    try {
      // Simulation : explicite (`dryRun`) ou préalable obligatoire à toute écriture.
      if (context.dryRun || sensitive) {
        const report = await this.simulate(tool, parsed.data, full);
        if (context.dryRun) {
          await finish(report.ok ? "simulated" : "simulation_failed", report.summary);
          return {
            status: "simulated",
            tool: tool.name,
            report,
            message: `${report.ok ? "Simulation réussie" : "Simulation refusée"} : ${report.summary}`,
            summary: report.ok ? "Simulé" : "Simulation refusée",
          };
        }
        if (!report.ok) {
          await finish("simulation_failed", report.summary, { error: report.summary });
          return {
            status: "error",
            tool: tool.name,
            message: `Action non exécutée : la simulation préalable l'a refusée — ${report.summary}`,
            summary: "Simulation refusée",
          };
        }
        if (levelDecision.gate === "approval" && !context.approval) {
          const proposal = tool.describeProposal?.(parsed.data) ?? {
            title: tool.title,
            summary: `${tool.title} : ${JSON.stringify(parsed.data).slice(0, 500)}`,
          };
          const approval = await context.services.requestApproval({
            agentId: context.agentId,
            missionId: context.missionId,
            capability: tool.capability,
            level: levelDecision.level,
            title: proposal.title,
            summary: `${proposal.summary}\n\nSimulation : ${report.summary}`,
            rationale: null,
            recommendation: `Simulation préalable réussie : ${report.summary}${
              report.effects.length > 0 ? ` Effets prévus : ${report.effects.join(" ; ")}.` : ""
            } Aucune anomalie détectée : je recommande d'approuver.`,
            recommendedDecision: "approve",
            recommendationSource: "simulation",
            proposedAction: {
              tool: tool.name,
              input: parsed.data as Record<string, unknown>,
              simulation: { summary: report.summary, effects: report.effects },
            },
          });
          await finish("pending_approval", "Soumise à validation", { approvalId: approval.id });
          return {
            status: "pending_approval",
            tool: tool.name,
            approvalId: approval.id,
            message:
              "Action non exécutée : elle a été soumise au PDG pour validation. Informe-le que tu attends sa décision.",
            summary: "Soumise à validation",
          };
        }
      }

      const raw = await tool.execute(parsed.data, full);
      const checked = tool.output.safeParse(raw);
      if (!checked.success) {
        await finish("error", "Sortie non conforme", {
          error: "Résultat non conforme à son contrat.",
        });
        return {
          status: "error",
          tool: tool.name,
          message: "Résultat de l'outil non conforme à son contrat.",
          summary: "Sortie non conforme",
        };
      }
      await finish("ok", context.approval ? "Réussi (action approuvée)" : "Réussi", {
        ...(context.approval ? { approvalId: context.approval.approvalId } : {}),
      });
      return { status: "ok", tool: tool.name, output: checked.data, summary: "Réussi" };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Erreur inattendue.";
      await finish("error", "Échec", { error: message });
      return { status: "error", tool: tool.name, message, summary: "Échec" };
    }
  }

  /** Simulation d'un outil : la sienne, sinon (lecture) un constat sans effet. */
  private async simulate(
    tool: AgentTool,
    input: unknown,
    context: ToolContext,
  ): Promise<DryRunReport> {
    if (tool.dryRun) {
      try {
        return await tool.dryRun(input, context);
      } catch (error) {
        return {
          ok: false,
          summary: error instanceof Error ? error.message : "La simulation a échoué.",
          effects: [],
        };
      }
    }
    return {
      ok: true,
      summary: `« ${tool.title} » est un outil de lecture : aucun effet à simuler.`,
      effects: [],
    };
  }
}
