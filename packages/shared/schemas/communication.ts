import { z } from "zod";
import { toolCallReportSchema } from "./agent-runtime";

const isoDateTime = z.iso.datetime({ offset: true });

// ---------------------------------------------------------------------------
// Conversations (P32)
// ---------------------------------------------------------------------------
export const CONVERSATION_KINDS = ["direct", "group", "meeting", "mission"] as const;
export const conversationKindSchema = z.enum(CONVERSATION_KINDS);
export type ConversationKind = z.infer<typeof conversationKindSchema>;
export const CONVERSATION_KIND_LABELS: Record<ConversationKind, string> = {
  direct: "Direct",
  group: "Groupe",
  meeting: "Réunion",
  mission: "Mission",
};

export const conversationStatusSchema = z.enum(["open", "archived"]);
export type ConversationStatus = z.infer<typeof conversationStatusSchema>;

export const attachmentRefSchema = z.object({
  fileId: z.uuid(),
  name: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
});
export type AttachmentRef = z.infer<typeof attachmentRefSchema>;

export const participantSchema = z.object({
  agentId: z.uuid(),
  slug: z.string(),
  displayName: z.string(),
  title: z.string(),
  departmentName: z.string().nullable(),
  active: z.boolean(),
});
export type Participant = z.infer<typeof participantSchema>;

export const conversationSummarySchema = z
  .object({
    id: z.uuid(),
    kind: conversationKindSchema,
    title: z.string().nullable(),
    titleSource: z.enum(["fallback", "generated", "manual"]),
    status: conversationStatusSchema,
    missionId: z.uuid().nullable(),
    lastMessageAt: isoDateTime.nullable(),
    createdAt: isoDateTime,
    archivedAt: isoDateTime.nullable(),
    /** Conversation épinglée (accès rapide) : date d'épinglage, sinon `null`. */
    pinnedAt: isoDateTime.nullable(),
    /** Dossier thématique dans lequel la conversation est classée. */
    folderId: z.uuid().nullable(),
    participants: z.array(participantSchema),
  })
  .meta({ id: "ConversationSummary" });
export type ConversationSummary = z.infer<typeof conversationSummarySchema>;

export const conversationListQuerySchema = z.object({
  status: z.enum(["open", "archived", "all"]).default("open"),
  kind: conversationKindSchema.optional(),
  agentId: z.uuid().optional(),
  /** Uniquement les conversations d'un dossier. */
  folderId: z.uuid().optional(),
  /** `true` : uniquement les conversations épinglées ; `false` : uniquement les non épinglées. */
  pinned: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
  /** Curseur : date du dernier message de la dernière conversation reçue. */
  before: isoDateTime.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type ConversationListQuery = z.input<typeof conversationListQuerySchema>;
export const conversationPageSchema = z.object({
  items: z.array(conversationSummarySchema),
  nextBefore: isoDateTime.nullable(),
});
export type ConversationPage = z.infer<typeof conversationPageSchema>;

export const conversationSearchQuerySchema = z.object({
  q: z.string().trim().min(2, "Saisissez au moins 2 caractères.").max(200),
  status: z.enum(["open", "archived", "all"]).default("open"),
  kind: conversationKindSchema.optional(),
  agentId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ConversationSearchQuery = z.input<typeof conversationSearchQuerySchema>;

export const conversationSearchHitSchema = z.object({
  conversationId: z.uuid(),
  title: z.string().nullable(),
  kind: conversationKindSchema,
  status: conversationStatusSchema,
  lastMessageAt: isoDateTime.nullable(),
  messageId: z.uuid().nullable(),
  /** Extrait ; les mots trouvés sont encadrés par « << » et « >> » (jamais de HTML). */
  snippet: z.string().nullable(),
});
export type ConversationSearchHit = z.infer<typeof conversationSearchHitSchema>;
export const conversationSearchResultSchema = z.object({
  items: z.array(conversationSearchHitSchema),
});

export const conversationUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    status: conversationStatusSchema.optional(),
  })
  .refine((value) => value.title !== undefined || value.status !== undefined, {
    message: "Rien à modifier.",
  });
export type ConversationUpdate = z.infer<typeof conversationUpdateSchema>;

/** Message tel qu'affiché : expéditeur nommé, pièces jointes, métadonnées d'exécution. */
export const chatMessageSchema = z
  .object({
    id: z.uuid(),
    senderType: z.enum(["user", "agent", "system", "integration"]),
    senderAgentId: z.uuid().nullable(),
    senderName: z.string().nullable(),
    content: z.string(),
    createdAt: isoDateTime,
    replyToId: z.uuid().nullable(),
    attachments: z.array(attachmentRefSchema),
    /** Réservé aux messages d'agent. */
    model: z.string().nullable(),
    inputTokens: z.number().int().nullable(),
    outputTokens: z.number().int().nullable(),
    durationMs: z.number().int().nullable(),
    toolCalls: z.array(toolCallReportSchema),
    /** `synthesis`, `deliverable`, `consultation`, `consultation_reply` ou `null` (message ordinaire). */
    kind: z.string().nullable(),
  })
  .meta({ id: "ChatMessage" });
export type ChatMessage = z.infer<typeof chatMessageSchema>;

export const conversationDetailSchema = z
  .object({
    conversation: conversationSummarySchema,
    messages: z.array(chatMessageSchema),
    /** Pour une mission : référence lisible (M-2026-000001). */
    missionReference: z.string().nullable(),
  })
  .meta({ id: "ConversationDetail" });
export type ConversationDetail = z.infer<typeof conversationDetailSchema>;

// ---------------------------------------------------------------------------
// Salles : groupes, réunions, missions multi-directeurs (P33, P35)
// ---------------------------------------------------------------------------
const agentIds = (min: number) => z.array(z.uuid()).min(min).max(12);

export const roomCreateSchema = z.object({
  kind: z.enum(["group", "meeting"]),
  title: z.string().trim().max(200).optional(),
  agentIds: agentIds(2),
});
export type RoomCreate = z.infer<typeof roomCreateSchema>;

export const participantsUpdateSchema = z.object({ agentIds: agentIds(2) });

/** Message du PDG dans une salle : tous les directeurs concernés répondent. */
export const roomMessageRequestSchema = z.object({
  message: z.string().trim().min(1, "Le message est vide.").max(20000),
  attachmentIds: z.array(z.uuid()).max(5).optional(),
  /** Réunion : seuls ces directeurs (slugs) prennent la parole. Vide : tour de parole libre. */
  mentions: z.array(z.string()).max(12).optional(),
});
export type RoomMessageRequest = z.infer<typeof roomMessageRequestSchema>;

export const roomContinueRequestSchema = z.object({
  /** Consigne facultative donnée aux directeurs pour cette relance. */
  instruction: z.string().trim().max(2000).optional(),
});

export const teamMissionRequestSchema = z.object({
  title: z.string().trim().max(200).optional(),
  message: z.string().trim().min(1, "La demande est vide.").max(20000),
  agentIds: agentIds(2),
  /** Directeur pilote (consolidation, livrable). Par défaut : le premier de la liste. */
  leadAgentId: z.uuid().optional(),
  priority: z.enum(["low", "normal", "high", "critical"]).default("normal"),
  attachmentIds: z.array(z.uuid()).max(5).optional(),
});
export type TeamMissionRequest = z.input<typeof teamMissionRequestSchema>;

export const consolidateRequestSchema = z.object({
  agentId: z.uuid().optional(),
  instruction: z.string().trim().max(2000).optional(),
});

export const deliverableRequestSchema = z.object({
  agentId: z.uuid().optional(),
  instruction: z.string().trim().max(2000).optional(),
});

export const roomCreatedSchema = z
  .object({ conversation: conversationSummarySchema })
  .meta({ id: "RoomCreated" });

// ---------------------------------------------------------------------------
// Flux d'événements (SSE) : un même vocabulaire pour le chat direct et les salles
// ---------------------------------------------------------------------------
export const turnResultSchema = z.object({
  messageId: z.uuid().nullable(),
  reply: z.string(),
  model: z.string(),
  finishReason: z.string(),
  rounds: z.number().int(),
  usage: z.object({ inputTokens: z.number().int(), outputTokens: z.number().int() }),
  durationMs: z.number().int().nonnegative(),
  toolCalls: z.array(toolCallReportSchema),
  /** Le directeur a choisi de ne pas intervenir (réunion). */
  skipped: z.boolean(),
});
export type TurnResult = z.infer<typeof turnResultSchema>;

export const streamEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("room"),
    conversationId: z.uuid(),
    missionId: z.uuid().nullable(),
    reference: z.string().nullable(),
    agents: z.array(z.object({ id: z.uuid(), name: z.string() })),
  }),
  z.object({
    type: z.literal("start"),
    conversationId: z.uuid(),
    userMessageId: z.uuid().nullable(),
  }),
  z.object({ type: z.literal("turn_start"), agentId: z.uuid(), agentName: z.string() }),
  z.object({ type: z.literal("delta"), agentId: z.uuid(), text: z.string() }),
  z.object({ type: z.literal("round"), agentId: z.uuid(), round: z.number().int() }),
  z.object({ type: z.literal("tool"), agentId: z.uuid(), report: toolCallReportSchema }),
  z.object({
    type: z.literal("consult"),
    fromAgentId: z.uuid(),
    toAgentId: z.uuid().nullable(),
    status: z.enum(["asked", "answered", "refused"]),
    detail: z.string(),
  }),
  z.object({ type: z.literal("turn_end"), agentId: z.uuid(), result: turnResultSchema }),
  z.object({ type: z.literal("title"), conversationId: z.uuid(), title: z.string() }),
  z.object({
    type: z.literal("deliverable"),
    reportId: z.uuid().nullable(),
    title: z.string(),
  }),
  z.object({
    type: z.literal("error"),
    agentId: z.uuid().nullable(),
    code: z.string(),
    message: z.string(),
  }),
  z.object({ type: z.literal("done") }),
]);
export type StreamEvent = z.infer<typeof streamEventSchema>;
