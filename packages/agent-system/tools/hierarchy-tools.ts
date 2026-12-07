import { z } from "zod";
import type { ToolRegistry } from "./registry";
import type { AgentTool, DryRunReport } from "./types";

// ---------------------------------------------------------------------------
// Outils de la hiérarchie (PDG → DG → directeurs → sous-agents).
// Les règles (qui peut assigner à qui, qui valide) sont portées par la base de données : un outil
// ne peut jamais les contourner. Ici : descriptions pour le modèle, formes d'entrée/sortie.
// ---------------------------------------------------------------------------
const requireService = <T>(service: T | undefined): T => {
  if (!service) throw new Error("La hiérarchie n'est pas disponible ici.");
  return service;
};

const priority = z.enum(["low", "normal", "high", "critical"]);

const listSubordinates: AgentTool<
  Record<string, never>,
  {
    subordinates: {
      id: string;
      name: string;
      title: string;
      availability: "available" | "busy" | "unavailable";
      openTasks: number;
    }[];
  }
> = {
  name: "list_subordinates",
  capability: "hierarchy.subordinates",
  title: "Lister mes subordonnés",
  description:
    "Liste tes subordonnés directs avec leur identifiant, leur fonction, leur disponibilité et leur nombre de tâches ouvertes. Pour un directeur : ses sous-agents. Pour le Directeur Général : les directeurs de département. À consulter avant de déléguer.",
  effect: "read",
  input: z.object({}),
  output: z.object({
    subordinates: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        title: z.string(),
        availability: z.enum(["available", "busy", "unavailable"]),
        openTasks: z.number().int(),
      }),
    ),
  }),
  async execute(_input, { services, agentId }) {
    const list = await requireService(services.listSubordinates)(agentId);
    return {
      subordinates: list.map((s) => ({
        id: s.id,
        name: s.name,
        title: s.title,
        availability: s.availability,
        openTasks: s.openTasks,
      })),
    };
  },
};

const delegateMission: AgentTool<
  {
    parentMissionId: string;
    assigneeId: string;
    title: string;
    description?: string | undefined;
    priority?: "low" | "normal" | "high" | "critical" | undefined;
    dueAt?: string | undefined;
  },
  { missionId: string; reference: string; level: number; assignee: string }
> = {
  name: "delegate_mission",
  capability: "hierarchy.delegate",
  title: "Déléguer une sous-mission",
  description:
    "Découpe ta mission en créant une sous-mission confiée à l'un de TES subordonnés (list_subordinates). Le Directeur Général délègue aux directeurs de département ; un directeur délègue uniquement à ses propres sous-agents. Le destinataire est prévenu et se met au travail. Tu dois être le responsable de la mission parente.",
  effect: "write",
  input: z.object({
    parentMissionId: z.uuid().describe("Mission dont tu es responsable et que tu découpes."),
    assigneeId: z.uuid().describe("Identifiant du subordonné (list_subordinates)."),
    title: z.string().trim().min(3).max(300),
    description: z.string().trim().max(4000).optional(),
    priority: priority.optional(),
    dueAt: z.iso.datetime({ offset: true }).optional(),
  }),
  output: z.object({
    missionId: z.uuid(),
    reference: z.string(),
    level: z.number().int(),
    assignee: z.string(),
  }),
  describeProposal: (input) => ({
    title: `Déléguer : ${input.title}`,
    summary: `Sous-mission « ${input.title} » confiée à un subordonné.`,
  }),
  // La simulation vérifie la règle centrale : on ne délègue qu'à ses propres subordonnés.
  async dryRun(input, { services, agentId }): Promise<DryRunReport> {
    const subordinates = await requireService(services.listSubordinates)(agentId);
    const target = subordinates.find((s) => s.id === input.assigneeId);
    if (!target) {
      return {
        ok: false,
        summary:
          "Ce destinataire n'est pas l'un de tes subordonnés : tu ne peux déléguer qu'à ton équipe (list_subordinates).",
        effects: [],
      };
    }
    const warnings =
      target.availability === "unavailable"
        ? [`${target.name} est indisponible.`]
        : target.availability === "busy"
          ? [`${target.name} a déjà ${target.openTasks} tâche(s) ouverte(s).`]
          : [];
    return {
      ok: true,
      summary: `Créerait la sous-mission « ${input.title} » pour ${target.name}.`,
      effects: [`Sous-mission « ${input.title} » assignée à ${target.name}, qui serait prévenu.`],
      warnings,
    };
  },
  async execute(input, { services, agentId }) {
    return requireService(services.delegateMission)({
      agentId,
      parentMissionId: input.parentMissionId,
      assigneeId: input.assigneeId,
      title: input.title,
      description: input.description ?? null,
      priority: input.priority ?? "normal",
      dueAt: input.dueAt ?? null,
    });
  },
};

const submitMissionResult: AgentTool<
  { missionId: string; summary: string; result?: Record<string, unknown> | undefined },
  { missionId: string; status: string; level: number }
> = {
  name: "submit_mission_result",
  capability: "hierarchy.report",
  title: "Remettre le résultat d'une mission",
  description:
    "Remet à ton supérieur le résultat de la mission dont tu es responsable (rapport clair, livrables, points d'attention). Un directeur ne peut remettre qu'une fois toutes les sous-missions terminées et validées par lui ; le résultat consolidé remonte alors au Directeur Général, qui le remet au PDG.",
  effect: "write",
  input: z.object({
    missionId: z.uuid(),
    summary: z.string().trim().min(10).max(1000).describe("Résumé du résultat."),
    result: z.record(z.string(), z.unknown()).optional().describe("Données ou détails structurés."),
  }),
  output: z.object({ missionId: z.uuid(), status: z.string(), level: z.number().int() }),
  describeProposal: (input) => ({
    title: "Remettre un résultat",
    summary: input.summary,
  }),
  async dryRun(input): Promise<DryRunReport> {
    return {
      ok: true,
      summary: "Remettrait le résultat de la mission à ton supérieur pour validation.",
      effects: [`Résultat remis : « ${input.summary.slice(0, 120)} ».`],
    };
  },
  async execute(input, { services, agentId }) {
    return requireService(services.submitMissionResult)({
      agentId,
      missionId: input.missionId,
      summary: input.summary,
      result: input.result ?? null,
    });
  },
};

const reviewMissionResult: AgentTool<
  { missionId: string; decision: "approve" | "revise"; note?: string | undefined },
  { missionId: string; status: string }
> = {
  name: "review_mission_result",
  capability: "hierarchy.review",
  title: "Valider ou renvoyer un résultat",
  description:
    "Valide (approve) ou renvoie pour reprise (revise, avec une note précise) le résultat remis par un subordonné sur une mission que tu as créée. Une fois toutes les tâches validées, tu es relancé pour consolider.",
  effect: "write",
  input: z.object({
    missionId: z.uuid(),
    decision: z.enum(["approve", "revise"]),
    note: z.string().trim().max(2000).optional().describe("Obligatoire pour une reprise."),
  }),
  output: z.object({ missionId: z.uuid(), status: z.string() }),
  describeProposal: (input) => ({
    title: input.decision === "approve" ? "Valider un résultat" : "Renvoyer un résultat",
    summary: input.note ?? "",
  }),
  async dryRun(input): Promise<DryRunReport> {
    if (input.decision === "revise" && !input.note) {
      return {
        ok: false,
        summary: "Une reprise demande une note précise expliquant ce qui est à corriger.",
        effects: [],
      };
    }
    return {
      ok: true,
      summary:
        input.decision === "approve"
          ? "Validerait le résultat remis par le subordonné."
          : "Renverrait le résultat au subordonné pour reprise.",
      effects: [],
    };
  },
  async execute(input, { services, agentId }) {
    return requireService(services.reviewMissionResult)({
      agentId,
      missionId: input.missionId,
      decision: input.decision,
      note: input.note ?? null,
    });
  },
};

const getMissionReport: AgentTool<{ missionId: string }, { report: Record<string, unknown> }> = {
  name: "get_mission_report",
  capability: "hierarchy.inspect",
  title: "Lire le rapport d'une mission",
  description:
    "Relit une mission qui relève de toi (la tienne, celle que tu as créée ou la mission parente) : statut, résultat remis et résultats de ses sous-missions. À utiliser pour valider ou consolider.",
  effect: "read",
  input: z.object({ missionId: z.uuid() }),
  output: z.object({ report: z.record(z.string(), z.unknown()) }),
  async execute(input, { services, agentId }) {
    return {
      report: await requireService(services.missionReport)({ agentId, missionId: input.missionId }),
    };
  },
};

export function registerHierarchyTools(registry: ToolRegistry): ToolRegistry {
  return registry
    .register(listSubordinates)
    .register(delegateMission)
    .register(submitMissionResult)
    .register(reviewMissionResult)
    .register(getMissionReport);
}
