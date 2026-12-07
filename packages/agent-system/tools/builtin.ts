import {
  DATASET_NAMES,
  QUERYABLE_DATASETS,
  memoryKindSchema,
  type DatasetName,
} from "@primeo/shared";
import { z } from "zod";
import { registerHierarchyTools } from "./hierarchy-tools";
import { registerIntegrationTools } from "./integration-tools";
import { hostAllowed } from "./policy";
import { ToolRegistry } from "./registry";
import { BLOCKER_KINDS, EXCHANGE_KINDS, type AgentTool, type DryRunReport } from "./types";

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
  minLevel: 2,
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
  async dryRun(input, { agentId }): Promise<DryRunReport> {
    const effects = [
      `Créerait la mission « ${input.title} » (priorité ${input.priority ?? "normal"}), dont tu serais le responsable.`,
    ];
    if (input.dueAt && Date.parse(input.dueAt) < Date.now()) {
      return {
        ok: false,
        summary: "L'échéance demandée est déjà passée : corrige la date.",
        effects: [],
      };
    }
    void agentId;
    return { ok: true, summary: effects[0]!, effects };
  },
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
    recommendation?: string | undefined;
    recommendedDecision?: "approve" | "reject" | "changes" | undefined;
    urgency?: "critical" | "high" | "normal" | "low" | undefined;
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
    recommendation: z
      .string()
      .trim()
      .max(2000)
      .optional()
      .describe("Ta recommandation au PDG : ce que tu conseilles et pourquoi."),
    recommendedDecision: z.enum(["approve", "reject", "changes"]).optional(),
    urgency: z.enum(["critical", "high", "normal", "low"]).optional(),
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
      recommendation: input.recommendation ?? null,
      recommendedDecision: input.recommendedDecision ?? null,
      recommendationSource: "agent",
      urgency: input.urgency ?? null,
    });
    return { approvalId: approval.id };
  },
};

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

const sendNotification: AgentTool<
  { title: string; body: string; severity?: "info" | "warning" | "critical" | undefined },
  { recipients: number }
> = {
  name: "send_notification",
  capability: "notifications.send",
  title: "Notifier le PDG",
  description:
    "Envoie une notification au PDG (centre de notifications) pour l'informer d'un fait important. Sois bref et factuel ; réserve « critical » aux urgences.",
  effect: "write",
  input: z.object({
    title: z.string().trim().min(3).max(200),
    body: z.string().trim().min(3).max(2000),
    severity: z.enum(["info", "warning", "critical"]).optional(),
  }),
  output: z.object({ recipients: z.number().int().nonnegative() }),
  describeProposal: (input) => ({
    title: `Notifier le PDG : ${input.title}`,
    summary: input.body,
  }),
  async dryRun(input, { services }): Promise<DryRunReport> {
    if (!services.sendNotification) {
      return {
        ok: false,
        summary: "L'envoi de notifications n'est pas disponible ici.",
        effects: [],
      };
    }
    const effects = [
      `Enverrait « ${input.title} » (${input.severity ?? "info"}) à tous les dirigeants actifs.`,
    ];
    return {
      ok: true,
      summary: effects[0]!,
      effects,
      ...(input.severity === "critical"
        ? { warnings: ["Niveau critique : réservé aux urgences."] }
        : {}),
    };
  },
  async execute(input, { services, agentId, missionId }) {
    if (!services.sendNotification)
      throw new Error("L'envoi de notifications n'est pas disponible ici.");
    return services.sendNotification({
      agentId,
      title: input.title,
      body: input.body,
      severity: input.severity ?? "info",
      missionId,
    });
  },
};

const raiseAlertTool: AgentTool<
  {
    severity: "info" | "warning" | "critical";
    category: "anomaly" | "event" | "drift" | "risk";
    title: string;
    description: string;
    dedupeKey?: string | undefined;
  },
  { alertId: string; reference: string; created: boolean }
> = {
  name: "raise_alert",
  capability: "alerts.raise",
  title: "Remonter une alerte au PDG",
  description:
    "Signale au PDG, dans le centre d'alertes, une anomalie constatée, un événement important, une dérive ou un risque identifié. Décris le fait et son impact, avec des éléments vérifiables. Une alerte répétée (même clé) est regroupée ; réserve « critical » aux urgences. Limite : 10 nouvelles alertes par heure.",
  effect: "write",
  input: z.object({
    severity: z.enum(["info", "warning", "critical"]),
    category: z.enum(["anomaly", "event", "drift", "risk"]),
    title: z.string().trim().min(3).max(200),
    description: z.string().trim().min(3).max(2000),
    dedupeKey: z
      .string()
      .trim()
      .min(3)
      .max(120)
      .optional()
      .describe("Identifiant stable du sujet, pour regrouper les répétitions."),
  }),
  output: z.object({ alertId: z.uuid(), reference: z.string(), created: z.boolean() }),
  describeProposal: (input) => ({
    title: `Remonter une alerte : ${input.title}`,
    summary: input.description,
  }),
  async dryRun(input, { services }): Promise<DryRunReport> {
    if (!services.raiseAlert) {
      return {
        ok: false,
        summary: "Le centre d'alertes n'est pas disponible ici.",
        effects: [],
      };
    }
    const effects = [
      `Créerait l'alerte « ${input.title} » (${input.severity}, ${input.category}).`,
    ];
    return {
      ok: true,
      summary: effects[0]!,
      effects,
      ...(input.severity === "critical"
        ? { warnings: ["Niveau critique : réservé aux urgences."] }
        : {}),
    };
  },
  async execute(input, { services, agentId, missionId }) {
    if (!services.raiseAlert) throw new Error("Le centre d'alertes n'est pas disponible ici.");
    const alert = await services.raiseAlert({
      agentId,
      severity: input.severity,
      category: input.category,
      title: input.title,
      description: input.description,
      missionId,
      dedupeKey: input.dedupeKey ?? null,
    });
    return { alertId: alert.id, reference: alert.reference, created: alert.created };
  },
};

const generateReport: AgentTool<
  {
    title: string;
    summary: string;
    content: string;
    reportType?:
      | "daily"
      | "weekly"
      | "monthly"
      | "financial"
      | "commercial"
      | "marketing"
      | "operational"
      | "ad_hoc"
      | undefined;
  },
  { reportId: string }
> = {
  name: "generate_report",
  capability: "reports.generate",
  title: "Générer un rapport",
  description:
    "Rédige et publie un rapport dans la bibliothèque de rapports : titre, résumé (2 à 3 phrases) et contenu complet en Markdown.",
  effect: "write",
  input: z.object({
    title: z.string().trim().min(3).max(300),
    summary: z.string().trim().min(3).max(1000),
    content: z.string().trim().min(10).max(50_000),
    reportType: z
      .enum([
        "daily",
        "weekly",
        "monthly",
        "financial",
        "commercial",
        "marketing",
        "operational",
        "ad_hoc",
      ])
      .optional(),
  }),
  output: z.object({ reportId: z.uuid() }),
  describeProposal: (input) => ({
    title: `Publier le rapport : ${input.title}`,
    summary: input.summary,
  }),
  async dryRun(input, { services }): Promise<DryRunReport> {
    if (!services.publishReport) {
      return {
        ok: false,
        summary: "La publication de rapports n'est pas disponible ici.",
        effects: [],
      };
    }
    const effects = [
      `Publierait le rapport « ${input.title} » (${input.reportType ?? "ad_hoc"}, ${input.content.length} caractères) dans la bibliothèque.`,
    ];
    return {
      ok: true,
      summary: effects[0]!,
      effects,
      ...(input.content.length > 40_000
        ? { warnings: ["Rapport très long : pense à le synthétiser."] }
        : {}),
    };
  },
  async execute(input, { services, agentId, missionId }) {
    if (!services.publishReport)
      throw new Error("La publication de rapports n'est pas disponible ici.");
    const report = await services.publishReport({
      agentId,
      title: input.title,
      summary: input.summary,
      content: input.content,
      reportType: input.reportType ?? "ad_hoc",
      missionId,
    });
    return { reportId: report.id };
  },
};

const MAX_HTTP_CHARS = 20_000;
const httpFetch: AgentTool<
  { url: string },
  { status: number; contentType: string | null; body: string; truncated: boolean }
> = {
  name: "http_fetch",
  capability: "http.fetch",
  title: "Appeler une API externe",
  description: `Lit une API ou une page externe en HTTPS (méthode GET uniquement), sur les domaines que le PDG t'a autorisés. ${MAX_HTTP_CHARS} caractères au plus.`,
  effect: "read",
  input: z.object({
    url: z
      .url({ protocol: /^https$/ })
      .max(2000)
      .describe("Adresse HTTPS complète."),
  }),
  output: z.object({
    status: z.number().int(),
    contentType: z.string().nullable(),
    body: z.string(),
    truncated: z.boolean(),
  }),
  async execute({ url }, { services, constraints }) {
    // Défense en profondeur : la politique du registre a déjà validé le domaine.
    const hosts = Array.isArray(constraints.allowedHosts)
      ? (constraints.allowedHosts as string[])
      : [];
    if (!hostAllowed(new URL(url).hostname, hosts)) throw new Error("Domaine non autorisé.");
    if (!services.httpGet) throw new Error("Les appels externes ne sont pas disponibles ici.");
    return services.httpGet({ url, maxChars: MAX_HTTP_CHARS });
  },
};

const raiseBlocker: AgentTool<
  {
    kind: (typeof BLOCKER_KINDS)[number];
    title: string;
    description: string;
    question: string;
    options?: string[] | undefined;
    blockMission?: boolean | undefined;
  },
  { approvalId: string; reference: string; duplicate: boolean; missionBlocked: boolean }
> = {
  name: "raise_blocker",
  capability: "escalation.raise",
  title: "Signaler un blocage",
  description:
    "Signale un blocage et demande l'intervention du PDG via la file d'approbations. À utiliser quand la demande est ambiguë, " +
    "quand tu n'es pas sûr d'une décision engageante, quand l'action sort de ton périmètre, quand une information manque, " +
    "quand une action est risquée ou quand deux consignes se contredisent. Pose une question précise, avec des options si possible. " +
    "Ne devine pas : signale. Si tu es affecté à une mission, celle-ci est mise en pause jusqu'à la réponse.",
  effect: "read",
  input: z.object({
    kind: z
      .enum(BLOCKER_KINDS)
      .describe(
        "ambiguous (demande ambiguë) · uncertain (incertitude sur une décision) · out_of_scope (hors périmètre) · missing_information · risk · conflict (consignes contradictoires).",
      ),
    title: z.string().trim().min(3).max(200).describe("Intitulé court du blocage."),
    description: z
      .string()
      .trim()
      .min(10)
      .max(4000)
      .describe("Ce qui se passe, ce que tu as essayé."),
    question: z
      .string()
      .trim()
      .min(5)
      .max(1000)
      .describe("La question précise à trancher par le PDG."),
    options: z
      .array(z.string().trim().min(1).max(300))
      .max(5)
      .optional()
      .describe("Options que tu proposes."),
    blockMission: z
      .boolean()
      .optional()
      .describe("Mettre la mission en pause jusqu'à la réponse (défaut : oui)."),
  }),
  output: z.object({
    approvalId: z.uuid(),
    reference: z.string(),
    duplicate: z.boolean(),
    missionBlocked: z.boolean(),
  }),
  async execute(input, { services, agentId, missionId }) {
    if (!services.raiseBlocker) throw new Error("L'escalade n'est pas disponible ici.");
    return services.raiseBlocker({
      agentId,
      missionId,
      kind: input.kind,
      title: input.title,
      description: input.description,
      question: input.question,
      options: input.options ?? [],
      blockMission: input.blockMission ?? true,
    });
  },
};

const searchKnowledge: AgentTool<
  { query: string; limit?: number | undefined; types?: string[] | undefined },
  {
    count: number;
    hits: { sourceType: string; title: string; content: string; score: number }[];
  }
> = {
  name: "search_knowledge",
  capability: "knowledge.search",
  title: "Consulter la mémoire longue durée",
  description:
    "Recherche dans la mémoire longue durée de Primeo (conversations, missions, décisions du PDG, documents, mémoires) " +
    "les passages les plus proches de ta question. À utiliser avant de répondre sur un sujet déjà traité.",
  effect: "read",
  input: z.object({
    query: z.string().trim().min(3).max(500).describe("Question ou mots-clés."),
    limit: z.number().int().min(1).max(10).optional(),
    types: z
      .array(z.enum(["conversation", "mission", "decision", "document", "memory"]))
      .max(5)
      .optional(),
  }),
  output: z.object({
    count: z.number().int(),
    hits: z.array(
      z.object({
        sourceType: z.string(),
        title: z.string(),
        content: z.string(),
        score: z.number(),
      }),
    ),
  }),
  async execute(input, { services, agentId }) {
    if (!services.searchKnowledge)
      throw new Error("La mémoire longue durée n'est pas disponible ici.");
    const hits = await services.searchKnowledge({
      agentId,
      query: input.query,
      limit: input.limit ?? 5,
      types: input.types,
    });
    return {
      count: hits.length,
      hits: hits.map((hit) => ({
        sourceType: hit.sourceType,
        title: hit.title,
        content: hit.content.slice(0, 1200),
        score: hit.score,
      })),
    };
  },
};

const missionExchange: AgentTool<
  {
    kind: (typeof EXCHANGE_KINDS)[number];
    to?: string | undefined;
    subject: string;
    content: string;
    replyToId?: number | undefined;
  },
  { exchangeId: number; remaining: number }
> = {
  name: "mission_exchange",
  capability: "agents.coordinate",
  title: "Coordonner la mission",
  description:
    "Échange structuré sur la mission en cours entre son coordinateur et ses contributeurs. Le coordinateur assigne (assignment), tranche (decision) " +
    "et s'adresse à l'équipe (sans destinataire) ; les contributeurs rendent compte au coordinateur (report), posent une question (question), " +
    "répondent (answer) ou passent la main (handoff). Messages courts, quotas par mission : va à l'essentiel.",
  effect: "read",
  input: z.object({
    kind: z.enum(EXCHANGE_KINDS),
    to: z
      .string()
      .min(1)
      .max(100)
      .optional()
      .describe("Slug du destinataire ; omis = toute l'équipe (coordinateur seulement)."),
    subject: z.string().trim().min(1).max(200),
    content: z.string().trim().min(1).max(1500),
    replyToId: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("Identifiant du message auquel tu réponds."),
  }),
  output: z.object({ exchangeId: z.number().int(), remaining: z.number().int() }),
  async execute(input, { services, agentId, missionId }) {
    if (!missionId) throw new Error("La coordination n'existe que dans le cadre d'une mission.");
    if (!services.postMissionExchange) throw new Error("La coordination n'est pas disponible ici.");
    const result = await services.postMissionExchange({
      agentId,
      missionId,
      kind: input.kind,
      toAgent: input.to ?? null,
      subject: input.subject,
      content: input.content,
      replyToId: input.replyToId ?? null,
    });
    return { exchangeId: result.id, remaining: result.remaining };
  },
};

/** Registre des outils de base. Pour en ajouter un : l'écrire ci-dessus et l'enregistrer ici. */
export function createBuiltinToolRegistry(): ToolRegistry {
  const registry = new ToolRegistry()
    .register(databaseQuery)
    .register(readFile)
    .register(createTask)
    .register(saveMemory)
    .register(proposeDecision)
    .register(consultAgent)
    .register(sendNotification)
    .register(raiseAlertTool)
    .register(generateReport)
    .register(httpFetch)
    .register(raiseBlocker)
    .register(searchKnowledge)
    .register(missionExchange);
  return registerHierarchyTools(registerIntegrationTools(registry));
}
