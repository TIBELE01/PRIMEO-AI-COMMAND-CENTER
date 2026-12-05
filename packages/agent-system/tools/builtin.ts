import {
  DATASET_NAMES,
  QUERYABLE_DATASETS,
  memoryKindSchema,
  type DatasetName,
} from "@primeo/shared";
import { z } from "zod";
import { ToolRegistry } from "./registry";
import type { AgentTool } from "./types";

const MAX_ROWS = 50;
const MAX_FILE_CHARS = 20_000;

const databaseQuery: AgentTool<
  {
    dataset: DatasetName;
    filters?: Record<string, string> | undefined;
    limit?: number | undefined;
  },
  { dataset: string; count: number; rows: Record<string, unknown>[] }
> = {
  name: "database_query",
  capability: "database.query",
  title: "Consulter les données",
  description: `Consulte en lecture seule les données de Primeo. Jeux disponibles : ${DATASET_NAMES.map(
    (name) => `${name} (${QUERYABLE_DATASETS[name].description})`,
  ).join(" ")} Filtres d'égalité possibles selon le jeu ; ${MAX_ROWS} lignes maximum.`,
  effect: "read",
  input: z.object({
    dataset: z.enum(DATASET_NAMES).describe("Jeu de données à consulter."),
    filters: z
      .record(z.string(), z.string())
      .optional()
      .describe("Filtres d'égalité {colonne: valeur}."),
    limit: z.number().int().min(1).max(MAX_ROWS).optional(),
  }),
  output: z.object({
    dataset: z.string(),
    count: z.number().int(),
    rows: z.array(z.record(z.string(), z.unknown())),
  }),
  async execute(input, { services }) {
    const allowed = Object.keys(QUERYABLE_DATASETS[input.dataset].filters);
    const filters = input.filters ?? {};
    const unknown = Object.keys(filters).filter((key) => !allowed.includes(key));
    if (unknown.length > 0) {
      throw new Error(
        `Filtre(s) non autorisé(s) pour « ${input.dataset} » : ${unknown.join(", ")}. Autorisés : ${allowed.join(", ")}.`,
      );
    }
    const rows = await services.queryDataset({
      dataset: input.dataset,
      filters,
      limit: input.limit ?? 20,
    });
    return { dataset: input.dataset, count: rows.length, rows };
  },
};

const readFile: AgentTool<{ fileId: string }, { name: string; text: string; truncated: boolean }> =
  {
    name: "read_file",
    capability: "files.read",
    title: "Lire un fichier",
    description: `Lit le contenu texte (txt, md, csv, json…) d'un fichier de Primeo, à partir de son identifiant. Au plus ${MAX_FILE_CHARS} caractères.`,
    effect: "read",
    input: z.object({ fileId: z.uuid().describe("Identifiant du fichier.") }),
    output: z.object({ name: z.string(), text: z.string(), truncated: z.boolean() }),
    async execute({ fileId }, { services }) {
      const file = await services.readFileText(fileId, MAX_FILE_CHARS);
      if (!file) throw new Error("Fichier introuvable, ou format non textuel.");
      return file;
    },
  };

const createTask: AgentTool<
  {
    title: string;
    description?: string | undefined;
    priority?: "low" | "normal" | "high" | "critical" | undefined;
    dueAt?: string | undefined;
  },
  { missionId: string; reference: string | null }
> = {
  name: "create_task",
  capability: "tasks.create",
  title: "Créer une tâche",
  description:
    "Crée une mission (tâche) dont tu es le responsable. Selon ton niveau d'autonomie, elle peut être soumise à la validation du PDG avant création.",
  effect: "write",
  input: z.object({
    title: z.string().trim().min(3).max(300),
    description: z.string().trim().max(4000).optional(),
    priority: z.enum(["low", "normal", "high", "critical"]).optional(),
    dueAt: z.iso.datetime({ offset: true }).optional().describe("Échéance (ISO 8601)."),
  }),
  output: z.object({ missionId: z.uuid(), reference: z.string().nullable() }),
  describeProposal: (input) => ({
    title: `Créer la tâche : ${input.title}`,
    summary: `${input.title}${input.description ? ` — ${input.description}` : ""}${
      input.dueAt ? ` (échéance ${input.dueAt.slice(0, 10)})` : ""
    }`,
  }),
  async execute(input, { services, agentId }) {
    const mission = await services.createMission({
      agentId,
      title: input.title,
      description: input.description ?? null,
      priority: input.priority ?? "normal",
      dueAt: input.dueAt ?? null,
    });
    return { missionId: mission.id, reference: mission.reference };
  },
};

const saveMemory: AgentTool<
  {
    content: string;
    kind?: "exchange" | "mission" | "decision" | "learning" | undefined;
    importance?: number | undefined;
  },
  { memoryId: string }
> = {
  name: "save_memory",
  capability: "memory.save",
  title: "Mémoriser",
  description:
    "Enregistre dans ta mémoire opérationnelle un fait, une décision ou un apprentissage durable. Sois concis ; importance 1 (anecdotique) à 5 (à ne jamais oublier).",
  effect: "read",
  input: z.object({
    content: z.string().trim().min(3).max(2000),
    kind: memoryKindSchema.exclude(["summary"]).optional(),
    importance: z.number().int().min(1).max(5).optional(),
  }),
  output: z.object({ memoryId: z.uuid() }),
  async execute(input, { services, agentId }) {
    const entry = await services.saveMemory(agentId, {
      content: input.content,
      kind: input.kind ?? "learning",
      importance: input.importance ?? 3,
    } as Parameters<typeof services.saveMemory>[1]);
    return { memoryId: entry.id };
  },
};

const proposeDecision: AgentTool<
  {
    title: string;
    summary: string;
    rationale?: string | undefined;
    proposedAction?: Record<string, unknown> | undefined;
  },
  { approvalId: string }
> = {
  name: "propose_decision",
  capability: "decisions.propose",
  title: "Proposer une décision",
  description:
    "Soumet une décision ou une action au PDG pour validation : titre, résumé, argumentaire. Utilise-le pour tout ce qui engage Primeo.",
  effect: "read",
  input: z.object({
    title: z.string().trim().min(3).max(300),
    summary: z.string().trim().min(3).max(4000),
    rationale: z.string().trim().max(4000).optional(),
    proposedAction: z.record(z.string(), z.unknown()).optional(),
  }),
  output: z.object({ approvalId: z.uuid() }),
  async execute(input, { services, agentId, missionId, authorizationLevel }) {
    const approval = await services.requestApproval({
      agentId,
      missionId,
      capability: "decisions.propose",
      level: authorizationLevel >= 2 ? authorizationLevel : 2,
      title: input.title,
      summary: input.summary,
      rationale: input.rationale ?? null,
      proposedAction: input.proposedAction ?? { summary: input.summary },
    });
    return { approvalId: approval.id };
  },
};

/** Registre des outils de base. Pour en ajouter un : l'écrire ci-dessus et l'enregistrer ici. */
const consultAgent: AgentTool<
  { agent: string; question: string },
  { agent: string; answer: string }
> = {
  name: "consult_agent",
  capability: "agents.consult",
  title: "Consulter un directeur",
  description:
    "Pose une question à un autre directeur de cette salle (identifié par son slug) et renvoie sa réponse. " +
    "À utiliser pour obtenir une information de son périmètre. Maximum 3 consultations par réponse ; " +
    "le directeur consulté ne voit que ta question.",
  effect: "read",
  scope: "room",
  input: z.object({
    agent: z
      .string()
      .min(1)
      .max(100)
      .describe("Slug du directeur consulté (voir la liste des participants)."),
    question: z.string().trim().min(1).max(2000).describe("Question précise et autonome."),
  }),
  output: z.object({ agent: z.string(), answer: z.string() }),
  async execute(input, { consult }) {
    if (!consult) throw new Error("La consultation n'est possible que dans une salle partagée.");
    return consult(input);
  },
};

export function createBuiltinToolRegistry(): ToolRegistry {
  return new ToolRegistry()
    .register(databaseQuery)
    .register(readFile)
    .register(createTask)
    .register(saveMemory)
    .register(proposeDecision)
    .register(consultAgent);
}
