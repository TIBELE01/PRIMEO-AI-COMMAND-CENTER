import { z } from "zod";
import { missionDeliverableSchema, missionThreadCommentSchema } from "./mission-threads";

const isoDateTime = z.iso.datetime({ offset: true });

// ---------------------------------------------------------------------------
// Statuts : un seul référentiel (libellé, ton visuel, étape) pour toute l'application
// ---------------------------------------------------------------------------
export const MISSION_STATUSES = [
  "draft",
  "pending",
  "in_progress",
  "awaiting_approval",
  "validated",
  "blocked",
  "completed",
  "failed",
  "cancelled",
] as const;
export const missionStatusSchema = z.enum(MISSION_STATUSES);
export type MissionStatus = z.infer<typeof missionStatusSchema>;

/** Tons visuels du design system (voir `Badge` de @primeo/ui). */
export type MissionTone = "neutral" | "accent" | "brand" | "success" | "warning" | "danger";

export interface MissionStatusMeta {
  label: string;
  tone: MissionTone;
  /** Courte explication affichée en aide. */
  description: string;
}

export const MISSION_STATUS_META: Record<MissionStatus, MissionStatusMeta> = {
  draft: {
    label: "Brouillon",
    tone: "neutral",
    description: "Mission préparée, pas encore lancée.",
  },
  pending: {
    label: "Assignée",
    tone: "accent",
    description: "Directeurs assignés, prête à démarrer.",
  },
  in_progress: {
    label: "En cours",
    tone: "brand",
    description: "Les directeurs travaillent dessus.",
  },
  awaiting_approval: {
    label: "À valider",
    tone: "warning",
    description: "Livrable soumis : le PDG doit le valider ou demander une reprise.",
  },
  validated: {
    label: "Validée",
    tone: "success",
    description: "Livrable validé, en attente de clôture.",
  },
  blocked: { label: "Bloquée", tone: "danger", description: "Un obstacle empêche d'avancer." },
  completed: { label: "Clôturée", tone: "success", description: "Mission terminée et clôturée." },
  failed: {
    label: "Échouée",
    tone: "danger",
    description: "Mission abandonnée faute de résultat.",
  },
  cancelled: { label: "Annulée", tone: "neutral", description: "Mission annulée par le PDG." },
};

export const MISSION_STATUS_LABELS = Object.fromEntries(
  MISSION_STATUSES.map((status) => [status, MISSION_STATUS_META[status].label]),
) as Record<MissionStatus, string>;

/** Statuts après lesquels la mission ne bouge plus. */
export const TERMINAL_MISSION_STATUSES: readonly MissionStatus[] = [
  "completed",
  "failed",
  "cancelled",
];
export const isTerminalMissionStatus = (status: string): boolean =>
  (TERMINAL_MISSION_STATUSES as readonly string[]).includes(status);

/** Statuts « ouverts » (la mission demande encore de l'attention). */
export const OPEN_MISSION_STATUSES: readonly MissionStatus[] = MISSION_STATUSES.filter(
  (status) => !isTerminalMissionStatus(status),
);

/** Statut inconnu (donnée plus récente que l'interface) : affichage neutre, jamais d'erreur. */
export function missionStatusMeta(status: string): MissionStatusMeta {
  return (
    (MISSION_STATUS_META as Record<string, MissionStatusMeta | undefined>)[status] ?? {
      label: status,
      tone: "neutral",
      description: "",
    }
  );
}

// ---------------------------------------------------------------------------
// Cycle de vie : création → assignation → exécution → soumission → validation → clôture
// (miroir de `private.mission_transition_allowed` en base ; la base reste l'autorité)
// ---------------------------------------------------------------------------
export const MISSION_TRANSITIONS: Record<MissionStatus, readonly MissionStatus[]> = {
  draft: ["pending", "cancelled"],
  pending: ["in_progress", "cancelled"],
  in_progress: ["awaiting_approval", "blocked", "failed", "cancelled"],
  blocked: ["in_progress", "failed", "cancelled"],
  awaiting_approval: ["validated", "in_progress"],
  validated: ["completed", "in_progress"],
  completed: [],
  failed: [],
  cancelled: [],
};

export function allowedMissionTransitions(status: string): MissionStatus[] {
  return [...((MISSION_TRANSITIONS as Record<string, readonly MissionStatus[]>)[status] ?? [])];
}

export interface MissionTransitionRule {
  /** Libellé de l'action pour le bouton (« Lancer la mission »). */
  action: string;
  /** Ce que la base exige en plus du changement de statut. */
  requires: "none" | "note" | "summary";
  /** Invite affichée au-dessus de la note ou du livrable. */
  prompt?: string;
  tone: "primary" | "secondary" | "danger";
}

/** Libellés et exigences de chaque changement : l'interface et l'API partagent la même règle. */
export function missionTransitionRule(from: string, to: MissionStatus): MissionTransitionRule {
  const reopening = to === "in_progress" && (from === "awaiting_approval" || from === "validated");
  switch (to) {
    case "pending":
      return { action: "Lancer (assignée)", requires: "none", tone: "primary" };
    case "in_progress":
      return reopening
        ? {
            action: "Demander une reprise",
            requires: "note",
            prompt: "Qu'est-ce qui doit être repris ?",
            tone: "secondary",
          }
        : {
            action: from === "blocked" ? "Débloquer" : "Démarrer l'exécution",
            requires: "none",
            tone: "primary",
          };
    case "awaiting_approval":
      return {
        action: "Soumettre le livrable",
        requires: "summary",
        prompt: "Décrivez le livrable remis.",
        tone: "primary",
      };
    case "validated":
      return { action: "Valider le livrable", requires: "none", tone: "primary" };
    case "completed":
      return { action: "Clôturer la mission", requires: "none", tone: "primary" };
    case "blocked":
      return {
        action: "Signaler un blocage",
        requires: "note",
        prompt: "Quel est l'obstacle ?",
        tone: "secondary",
      };
    case "failed":
      return {
        action: "Déclarer un échec",
        requires: "note",
        prompt: "Pourquoi la mission échoue-t-elle ?",
        tone: "danger",
      };
    case "cancelled":
      return {
        action: "Annuler la mission",
        requires: "note",
        prompt: "Pourquoi annuler cette mission ?",
        tone: "danger",
      };
    default:
      return { action: to, requires: "none", tone: "secondary" };
  }
}

/** Étapes du parcours nominal, pour la frise de la page de détail. */
export const MISSION_LIFECYCLE_STEPS = [
  { status: "draft", label: "Création" },
  { status: "pending", label: "Assignation" },
  { status: "in_progress", label: "Exécution" },
  { status: "awaiting_approval", label: "Soumission" },
  { status: "validated", label: "Validation" },
  { status: "completed", label: "Clôture" },
] as const satisfies readonly { status: MissionStatus; label: string }[];

/** Position (0 à 5) dans le parcours nominal ; `blocked` reste à l'exécution. Hors parcours : -1. */
export function missionStepIndex(status: string): number {
  const effective = status === "blocked" ? "in_progress" : status;
  return MISSION_LIFECYCLE_STEPS.findIndex((step) => step.status === effective);
}

// ---------------------------------------------------------------------------
// Priorités et rôles
// ---------------------------------------------------------------------------
export const MISSION_PRIORITIES = ["low", "normal", "high", "critical"] as const;
export const missionPrioritySchema = z.enum(MISSION_PRIORITIES);
export type MissionPriority = z.infer<typeof missionPrioritySchema>;
export const MISSION_PRIORITY_META: Record<MissionPriority, { label: string; tone: MissionTone }> =
  {
    low: { label: "Basse", tone: "neutral" },
    normal: { label: "Normale", tone: "accent" },
    high: { label: "Haute", tone: "warning" },
    critical: { label: "Critique", tone: "danger" },
  };
const PRIORITY_RANK: Record<string, number> = { low: 0, normal: 1, high: 2, critical: 3 };
export const missionPriorityRank = (priority: string): number => PRIORITY_RANK[priority] ?? 1;
export function missionPriorityMeta(priority: string): { label: string; tone: MissionTone } {
  return (
    (MISSION_PRIORITY_META as Record<string, { label: string; tone: MissionTone } | undefined>)[
      priority
    ] ?? { label: priority, tone: "neutral" }
  );
}

export const MISSION_ROLES = ["lead", "contributor", "reviewer"] as const;
export const missionRoleSchema = z.enum(MISSION_ROLES);
export type MissionRole = z.infer<typeof missionRoleSchema>;
export const MISSION_ROLE_LABELS: Record<MissionRole, string> = {
  lead: "Responsable",
  contributor: "Contributeur",
  reviewer: "Relecteur",
};

// ---------------------------------------------------------------------------
// Échéances
// ---------------------------------------------------------------------------
export const MISSION_DUE_FILTERS = ["overdue", "week", "later", "none"] as const;
export const missionDueFilterSchema = z.enum(MISSION_DUE_FILTERS);
export type MissionDueFilter = z.infer<typeof missionDueFilterSchema>;
export const MISSION_DUE_LABELS: Record<MissionDueFilter, string> = {
  overdue: "En retard",
  week: "Cette semaine",
  later: "Plus tard",
  none: "Sans échéance",
};

/** Une mission est en retard si son échéance est passée et qu'elle n'est pas terminée. */
export function isMissionOverdue(
  mission: { status: string; dueAt: string | null },
  now: Date = new Date(),
): boolean {
  return (
    mission.dueAt !== null &&
    !isTerminalMissionStatus(mission.status) &&
    new Date(mission.dueAt).getTime() < now.getTime()
  );
}

// ---------------------------------------------------------------------------
// Lecture
// ---------------------------------------------------------------------------
export const missionAssigneeSchema = z.object({
  agentId: z.uuid(),
  displayName: z.string(),
  title: z.string(),
  role: missionRoleSchema,
});
export type MissionAssignee = z.infer<typeof missionAssigneeSchema>;

export const missionSummarySchema = z
  .object({
    id: z.uuid(),
    reference: z.string(),
    title: z.string(),
    status: missionStatusSchema,
    priority: missionPrioritySchema,
    progress: z.number().int().min(0).max(100),
    /** Niveau de la pyramide (1 stratégique, 2 direction, 3 opérationnelle) ; absent = mission libre. */
    level: z.number().int().min(1).max(3).nullable().default(null),
    parentMissionId: z.uuid().nullable().default(null),
    dueAt: isoDateTime.nullable(),
    createdAt: isoDateTime,
    updatedAt: isoDateTime,
    assignees: z.array(missionAssigneeSchema),
  })
  .meta({ id: "MissionSummary" });
export type MissionSummary = z.infer<typeof missionSummarySchema>;

export const missionCountsSchema = z.object({
  total: z.number().int().nonnegative(),
  byStatus: z.record(z.string(), z.number().int().nonnegative()),
  overdue: z.number().int().nonnegative(),
});
export type MissionCounts = z.infer<typeof missionCountsSchema>;

export const MISSION_SORTS = ["updated", "due", "priority", "created"] as const;
export const missionSortSchema = z.enum(MISSION_SORTS);
export type MissionSort = z.infer<typeof missionSortSchema>;
export const MISSION_SORT_LABELS: Record<MissionSort, string> = {
  updated: "Dernière activité",
  due: "Échéance la plus proche",
  priority: "Priorité",
  created: "Plus récentes",
};

export const MISSION_PAGE_SIZE = 20;

export const missionListQuerySchema = z.object({
  status: missionStatusSchema.optional(),
  /** « open » regroupe tous les statuts non terminaux ; « closed » les terminaux. */
  scope: z.enum(["open", "closed"]).optional(),
  priority: missionPrioritySchema.optional(),
  agentId: z.uuid().optional(),
  due: missionDueFilterSchema.optional(),
  q: z.string().trim().min(1).max(200).optional(),
  sort: missionSortSchema.default("updated"),
  limit: z.coerce.number().int().min(1).max(100).default(MISSION_PAGE_SIZE),
  offset: z.coerce.number().int().min(0).default(0),
});
export type MissionListQuery = z.infer<typeof missionListQuerySchema>;

export const missionListSchema = z
  .object({
    items: z.array(missionSummarySchema),
    /** Nombre de missions correspondant aux filtres (toutes pages). */
    total: z.number().int().nonnegative(),
    /** Décompte par statut sur l'ensemble des missions, indépendant des filtres. */
    counts: missionCountsSchema,
  })
  .meta({ id: "MissionList" });
export type MissionList = z.infer<typeof missionListSchema>;

export const missionEventSchema = z.object({
  id: z.number().int(),
  type: z.string(),
  fromStatus: missionStatusSchema.nullable(),
  toStatus: missionStatusSchema.nullable(),
  progress: z.number().nullable(),
  note: z.string().nullable(),
  actorType: z.enum(["user", "agent", "system", "integration"]),
  actorName: z.string().nullable(),
  createdAt: isoDateTime,
});
export type MissionEvent = z.infer<typeof missionEventSchema>;

export const missionReportRefSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  summary: z.string().nullable(),
  status: z.string(),
  authorName: z.string().nullable(),
  createdAt: isoDateTime,
});
export type MissionReportRef = z.infer<typeof missionReportRefSchema>;

export const missionFileRefSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  createdAt: isoDateTime,
});
export type MissionFileRef = z.infer<typeof missionFileRefSchema>;

export const missionConversationRefSchema = z.object({
  id: z.uuid(),
  title: z.string().nullable(),
  kind: z.string(),
  lastMessageAt: isoDateTime.nullable(),
});
export type MissionConversationRef = z.infer<typeof missionConversationRefSchema>;

export const missionSchema = missionSummarySchema
  .extend({
    description: z.string().nullable(),
    objective: z.string().nullable(),
    deliverable: z.string().nullable(),
    resultSummary: z.string().nullable(),
    metadata: z.record(z.string(), z.unknown()),
    startedAt: isoDateTime.nullable(),
    submittedAt: isoDateTime.nullable(),
    validatedAt: isoDateTime.nullable(),
    validatedByName: z.string().nullable(),
    completedAt: isoDateTime.nullable(),
    createdByName: z.string().nullable(),
    /** Changements de statut autorisés depuis l'état courant. */
    allowedTransitions: z.array(missionStatusSchema),
    events: z.array(missionEventSchema),
    reports: z.array(missionReportRefSchema),
    files: z.array(missionFileRefSchema),
    conversations: z.array(missionConversationRefSchema),
    /** Livrables remis, du plus récent au plus ancien. */
    deliverables: z.array(missionDeliverableSchema),
    /** Commentaires du fil de discussion (racines et réponses). */
    comments: z.array(missionThreadCommentSchema),
  })
  .meta({ id: "Mission" });
export type Mission = z.infer<typeof missionSchema>;

// ---------------------------------------------------------------------------
// Écriture
// ---------------------------------------------------------------------------
const title = z.string().trim().min(1, "Le titre est obligatoire.").max(300);
const longText = (max: number) => z.string().trim().max(max);

export const missionAssignmentInputSchema = z.object({
  agentId: z.uuid(),
  role: missionRoleSchema.default("contributor"),
});
export type MissionAssignmentInput = z.infer<typeof missionAssignmentInputSchema>;

export const missionAssignmentsSchema = z
  .object({ assignments: z.array(missionAssignmentInputSchema).max(12) })
  .meta({ id: "MissionAssignments" });
export type MissionAssignments = z.infer<typeof missionAssignmentsSchema>;

export const missionCreateSchema = z
  .object({
    title,
    description: longText(20000).nullish(),
    objective: longText(2000).nullish(),
    deliverable: longText(2000).nullish(),
    priority: missionPrioritySchema.default("normal"),
    dueAt: isoDateTime.nullish(),
    /** Avec des directeurs assignés, la mission est créée directement au statut « Assignée ». */
    assignments: z.array(missionAssignmentInputSchema).max(12).default([]),
  })
  .meta({ id: "MissionCreate" });
export type MissionCreate = z.infer<typeof missionCreateSchema>;

export const missionUpdateSchema = z
  .object({
    title: title.optional(),
    description: longText(20000).nullish(),
    objective: longText(2000).nullish(),
    deliverable: longText(2000).nullish(),
    priority: missionPrioritySchema.optional(),
    dueAt: isoDateTime.nullish(),
    /** 0 à 99 : le 100 % s'obtient à la clôture. */
    progress: z.number().int().min(0).max(99).optional(),
  })
  .refine((patch) => Object.values(patch).some((value) => value !== undefined), {
    message: "Aucune modification demandée.",
  })
  .meta({ id: "MissionUpdate" });
export type MissionUpdate = z.infer<typeof missionUpdateSchema>;

export const missionStatusChangeSchema = z
  .object({
    to: missionStatusSchema,
    note: longText(4000).nullish(),
    /** Livrable remis (exigé pour soumettre la mission à validation). */
    resultSummary: longText(1000).nullish(),
  })
  .meta({ id: "MissionStatusChange" });
export type MissionStatusChange = z.infer<typeof missionStatusChangeSchema>;

export const missionCommentSchema = z
  .object({ note: z.string().trim().min(1, "Le commentaire est vide.").max(4000) })
  .meta({ id: "MissionComment" });
export type MissionComment = z.infer<typeof missionCommentSchema>;

// ---------------------------------------------------------------------------
// Assistant de suggestion de directeurs
// ---------------------------------------------------------------------------
export const missionSuggestInputSchema = z
  .object({
    title: z.string().trim().max(300).default(""),
    description: longText(20000).nullish(),
    objective: longText(2000).nullish(),
    deliverable: longText(2000).nullish(),
  })
  .meta({ id: "MissionSuggestInput" });
export type MissionSuggestInput = z.infer<typeof missionSuggestInputSchema>;

export const agentSuggestionSchema = z.object({
  agentId: z.uuid(),
  displayName: z.string(),
  title: z.string(),
  departmentName: z.string().nullable(),
  /** 0 à 100 : pertinence estimée. */
  score: z.number().int().min(0).max(100),
  /** Pourquoi ce directeur est proposé (mots de la mission retrouvés dans son profil). */
  reasons: z.array(z.string()),
  suggestedRole: missionRoleSchema,
});
export type AgentSuggestion = z.infer<typeof agentSuggestionSchema>;

export const missionSuggestionsSchema = z
  .object({ items: z.array(agentSuggestionSchema) })
  .meta({ id: "MissionSuggestions" });
export type MissionSuggestions = z.infer<typeof missionSuggestionsSchema>;
