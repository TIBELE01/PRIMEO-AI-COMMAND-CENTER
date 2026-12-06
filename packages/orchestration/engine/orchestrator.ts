import type { InvocationOptions, InvocationOutcome, InvocationRequest } from "@primeo/agent-system";
import { orchestrationRequestSchema, type AgentSummary } from "@primeo/shared";
import { routeRequest } from "./router";
import type { MissionView, RoutingDecision, TraceSink } from "./types";

/** Ce dont le moteur a besoin ; tout est injecté (testable sans base ni modèle). */
export interface OrchestratorPorts {
  listAgents(): Promise<AgentSummary[]>;
  getMission(id: string): Promise<MissionView | null>;
  /** Invoque un agent : contexte, modèle, outils (chacun vérifié contre le périmètre de l'agent). */
  invoke(request: InvocationRequest, options: InvocationOptions): Promise<InvocationOutcome>;
}

export interface OrchestrationOutcome {
  decision: RoutingDecision;
  invocations: {
    agentId: string;
    displayName: string;
    conversationId: string;
    model: string;
    rounds: number;
    durationMs: number;
    inputTokens: number;
    outputTokens: number;
    toolCalls: { tool: string; status: string; summary: string }[];
    reply: string;
  }[];
}

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}…` : text;

/**
 * Moteur d'orchestration central (P51). Pour une demande — mission, message ou événement :
 * 1. valide la demande ; 2. construit le contexte (mission, directeurs actifs) ; 3. décide qui intervient
 * et pourquoi ; 4. invoque l'agent (modèle IA + outils, périmètre vérifié à chaque appel d'outil) ;
 * 5. consigne chaque étape dans le journal du traitement.
 */
export class Orchestrator {
  constructor(private readonly ports: OrchestratorPorts) {}

  async run(
    rawRequest: unknown,
    trace: TraceSink,
    options: { signal?: AbortSignal } = {},
  ): Promise<OrchestrationOutcome> {
    const parsed = orchestrationRequestSchema.safeParse(rawRequest);
    if (!parsed.success) {
      const details = parsed.error.issues
        .map((issue) => `${issue.path.join(".")} ${issue.message}`)
        .join(" ; ");
      await trace.error("reception", `Demande invalide : ${details}`);
      throw new OrchestrationError(`Demande d'orchestration invalide : ${details}`, false);
    }
    const request = parsed.data;
    await trace.info("reception", `Demande reçue (${request.type}).`, { request });

    const missionId = "missionId" in request ? request.missionId : undefined;
    const [agents, mission] = await Promise.all([
      this.ports.listAgents(),
      missionId ? this.ports.getMission(missionId) : Promise.resolve(null),
    ]);
    await trace.info("contexte", "Contexte construit.", {
      activeAgents: agents.filter((agent) => agent.status === "active").length,
      mission: mission
        ? { reference: mission.reference, status: mission.status, priority: mission.priority }
        : null,
    });

    const decision = routeRequest(request, { agents, mission });
    if (decision.agents.length === 0) {
      await trace.warn("decision", decision.skippedReason ?? "Aucun agent retenu.", {});
      if (request.type === "mission" && !mission) {
        throw new OrchestrationError("Mission introuvable.", false);
      }
      return { decision, invocations: [] };
    }
    await trace.info(
      "decision",
      `Intervient : ${decision.agents.map((agent) => `${agent.displayName} (${agent.role})`).join(", ")}.`,
      { agents: decision.agents },
    );

    const invocations: OrchestrationOutcome["invocations"] = [];
    for (const routed of decision.agents) {
      await trace.info("invocation", `Appel du modèle pour ${routed.displayName}.`, {
        agentId: routed.agentId,
        reason: routed.reason,
      });
      const conversationId = request.type === "message" ? request.conversationId : undefined;
      const outcome = await this.ports.invoke(
        {
          agentId: routed.agentId,
          message: `[Moteur d'orchestration] ${decision.instruction}`,
          ...(conversationId ? { conversationId } : {}),
          ...(decision.missionId ? { missionId: decision.missionId } : {}),
        },
        { ...(options.signal ? { signal: options.signal } : {}) },
      );
      for (const call of outcome.toolCalls) {
        const log = call.status === "ok" ? trace.info : trace.warn;
        await log.call(trace, "outil", `${call.tool} : ${call.status}`, {
          summary: clip(call.summary, 300),
        });
      }
      invocations.push({
        agentId: routed.agentId,
        displayName: routed.displayName,
        conversationId: outcome.conversationId,
        model: outcome.model,
        rounds: outcome.rounds,
        durationMs: outcome.durationMs,
        inputTokens: outcome.usage.inputTokens,
        outputTokens: outcome.usage.outputTokens,
        toolCalls: outcome.toolCalls.map((call) => ({
          tool: call.tool,
          status: call.status,
          summary: clip(call.summary, 300),
        })),
        reply: clip(outcome.reply, 4000),
      });
      await trace.info(
        "reponse",
        `${routed.displayName} a répondu (${outcome.rounds} tour(s), ${outcome.toolCalls.length} outil(s)).`,
        {
          model: outcome.model,
          tokens: outcome.usage,
          durationMs: outcome.durationMs,
        },
      );
    }
    return { decision, invocations };
  }
}

/** Erreur de traitement : `retryable` indique si une nouvelle tentative a une chance d'aboutir. */
export class OrchestrationError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "OrchestrationError";
  }
}
