import { z } from "zod";
import { conversationKindSchema, conversationStatusSchema } from "./communication";

const isoDateTime = z.iso.datetime({ offset: true });

// ---------------------------------------------------------------------------
// Contrôle de la génération : régénérer, modifier un message (P36)
// ---------------------------------------------------------------------------
/** Rejoue la dernière réponse. Dans une réunion, `mentions` limite la parole à ces directeurs. */
export const regenerateRequestSchema = z.object({
  mentions: z.array(z.string()).max(12).optional(),
});
export type RegenerateRequest = z.infer<typeof regenerateRequestSchema>;

/** Remplace un message du PDG par une nouvelle formulation et relance la conversation. */
export const editMessageRequestSchema = z.object({
  messageId: z.uuid(),
  message: z.string().trim().min(1, "Le message est vide.").max(20000),
  attachmentIds: z.array(z.uuid()).max(5).optional(),
  mentions: z.array(z.string()).max(12).optional(),
});
export type EditMessageRequest = z.infer<typeof editMessageRequestSchema>;

// ---------------------------------------------------------------------------
// Recherche avancée dans les messages (P38)
// ---------------------------------------------------------------------------
export const MESSAGE_TYPES = ["mission", "report", "decision"] as const;
export const messageTypeSchema = z.enum(MESSAGE_TYPES);
export type MessageType = z.infer<typeof messageTypeSchema>;
export const MESSAGE_TYPE_LABELS: Record<MessageType | "message", string> = {
  mission: "Mission",
  report: "Rapport",
  decision: "Décision",
  message: "Message",
};

export const MESSAGE_SORTS = ["relevance", "recent", "oldest"] as const;
export const messageSortSchema = z.enum(MESSAGE_SORTS);
export type MessageSort = z.infer<typeof messageSortSchema>;
export const MESSAGE_SORT_LABELS: Record<MessageSort, string> = {
  relevance: "Pertinence",
  recent: "Plus récents",
  oldest: "Plus anciens",
};

export const messageSearchQuerySchema = z
  .object({
    q: z.string().trim().min(2, "Saisissez au moins 2 caractères.").max(200).optional(),
    agentId: z.uuid().optional(),
    /** Début de période (inclus). */
    from: isoDateTime.optional(),
    /** Fin de période (exclue). */
    to: isoDateTime.optional(),
    type: messageTypeSchema.optional(),
    sort: messageSortSchema.default("relevance"),
    status: z.enum(["open", "archived", "all"]).default("all"),
    limit: z.coerce.number().int().min(1).max(200).default(20),
    offset: z.coerce.number().int().min(0).max(100000).default(0),
  })
  .refine((value) => !value.from || !value.to || value.from < value.to, {
    message: "La période est inversée.",
    path: ["to"],
  });
export type MessageSearchQuery = z.input<typeof messageSearchQuerySchema>;

export const messageSearchHitSchema = z.object({
  messageId: z.uuid(),
  conversationId: z.uuid(),
  conversationTitle: z.string().nullable(),
  conversationKind: conversationKindSchema,
  conversationStatus: conversationStatusSchema,
  senderType: z.enum(["user", "agent"]),
  senderAgentId: z.uuid().nullable(),
  senderName: z.string().nullable(),
  messageKind: z.string().nullable(),
  /** Nature : mission, report (synthèse, livrable), decision ou message ordinaire. */
  messageType: z.enum(["mission", "report", "decision", "message"]),
  content: z.string(),
  /** Extrait ; les mots trouvés sont encadrés par « << » et « >> » (jamais de HTML). */
  snippet: z.string(),
  createdAt: isoDateTime,
  rank: z.number(),
});
export type MessageSearchHit = z.infer<typeof messageSearchHitSchema>;

export const messageSearchResultSchema = z
  .object({ items: z.array(messageSearchHitSchema), total: z.number().int().nonnegative() })
  .meta({ id: "MessageSearchResult" });
export type MessageSearchResult = z.infer<typeof messageSearchResultSchema>;

// ---------------------------------------------------------------------------
// Dossiers et épinglage (P40)
// ---------------------------------------------------------------------------
export const FOLDER_COLORS = ["blue", "green", "amber", "red", "violet", "slate"] as const;
export const folderColorSchema = z.enum(FOLDER_COLORS);
export type FolderColor = z.infer<typeof folderColorSchema>;
export const FOLDER_COLOR_LABELS: Record<FolderColor, string> = {
  blue: "Bleu",
  green: "Vert",
  amber: "Ambre",
  red: "Rouge",
  violet: "Violet",
  slate: "Ardoise",
};

export const conversationFolderSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    color: folderColorSchema,
    position: z.number().int(),
    conversationCount: z.number().int().nonnegative(),
  })
  .meta({ id: "ConversationFolder" });
export type ConversationFolder = z.infer<typeof conversationFolderSchema>;

export const folderCreateSchema = z.object({
  name: z.string().trim().min(1, "Donnez un nom au dossier.").max(80),
  color: folderColorSchema.default("blue"),
});
export type FolderCreate = z.input<typeof folderCreateSchema>;

export const folderUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    color: folderColorSchema.optional(),
    position: z.number().int().min(0).max(10000).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Rien à modifier." });
export type FolderUpdate = z.infer<typeof folderUpdateSchema>;

export const folderListSchema = z.object({ items: z.array(conversationFolderSchema) });

/** Épingler / désépingler et/ou classer. `folderId: null` retire du dossier. */
export const conversationOrganizeSchema = z
  .object({
    pinned: z.boolean().optional(),
    folderId: z.uuid().nullable().optional(),
  })
  .refine((value) => value.pinned !== undefined || value.folderId !== undefined, {
    message: "Rien à modifier.",
  });
export type ConversationOrganize = z.infer<typeof conversationOrganizeSchema>;

// ---------------------------------------------------------------------------
// Modèles de messages (P39)
// ---------------------------------------------------------------------------
export const TEMPLATE_CATEGORIES = [
  "rapport",
  "mission",
  "analyse",
  "decision",
  "general",
] as const;
export const templateCategorySchema = z.enum(TEMPLATE_CATEGORIES);
export type TemplateCategory = z.infer<typeof templateCategorySchema>;
export const TEMPLATE_CATEGORY_LABELS: Record<TemplateCategory, string> = {
  rapport: "Rapport",
  mission: "Mission",
  analyse: "Analyse",
  decision: "Décision",
  general: "Général",
};

const shortcutSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,29}$/, "2 à 30 caractères : lettres, chiffres et tirets.");

export const messageTemplateSchema = z
  .object({
    id: z.uuid(),
    title: z.string(),
    body: z.string(),
    category: templateCategorySchema,
    shortcut: z.string().nullable(),
    createdAt: isoDateTime,
    updatedAt: isoDateTime,
  })
  .meta({ id: "MessageTemplate" });
export type MessageTemplate = z.infer<typeof messageTemplateSchema>;

export const messageTemplateCreateSchema = z.object({
  title: z.string().trim().min(1, "Donnez un titre au modèle.").max(120),
  body: z.string().trim().min(1, "Le modèle est vide.").max(4000),
  category: templateCategorySchema.default("general"),
  shortcut: shortcutSchema.optional(),
});
export type MessageTemplateCreate = z.input<typeof messageTemplateCreateSchema>;

export const messageTemplateUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    body: z.string().trim().min(1).max(4000).optional(),
    category: templateCategorySchema.optional(),
    /** `null` supprime le raccourci. */
    shortcut: shortcutSchema.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Rien à modifier." });
export type MessageTemplateUpdate = z.infer<typeof messageTemplateUpdateSchema>;

export const messageTemplateListSchema = z.object({ items: z.array(messageTemplateSchema) });

export interface BuiltinTemplate {
  id: string;
  title: string;
  category: TemplateCategory;
  shortcut: string;
  body: string;
}

/** Modèles fournis avec l'application. Les variables s'écrivent `{{nom}}`. */
export const BUILTIN_MESSAGE_TEMPLATES: readonly BuiltinTemplate[] = [
  {
    id: "builtin-rapport-hebdo",
    title: "Rapport hebdomadaire",
    category: "rapport",
    shortcut: "hebdo",
    body: "Prépare le rapport hebdomadaire de {{périmètre}} pour la semaine du {{semaine}} : faits marquants, indicateurs clés, risques, décisions à prendre et priorités de la semaine suivante. Reste synthétique (une page).",
  },
  {
    id: "builtin-point-mission",
    title: "Point sur une mission",
    category: "mission",
    shortcut: "point-mission",
    body: "Fais-moi le point sur la mission {{mission}} : avancement, blocages, prochaines étapes, échéance et besoin d'arbitrage éventuel.",
  },
  {
    id: "builtin-analyse",
    title: "Demande d'analyse",
    category: "analyse",
    shortcut: "analyse",
    body: "Analyse {{sujet}} sur la période {{période}}. Donne-moi les constats chiffrés, les causes probables, les options possibles et ta recommandation.",
  },
  {
    id: "builtin-decision",
    title: "Préparer une décision",
    category: "decision",
    shortcut: "decision",
    body: "Prépare une note de décision sur {{sujet}} : contexte, options avec avantages et inconvénients, coût estimé, risques, recommandation et prochaine étape si je valide.",
  },
  {
    id: "builtin-risques",
    title: "Revue des risques",
    category: "analyse",
    shortcut: "risques",
    body: "Dresse la liste des risques majeurs de {{périmètre}} (probabilité, impact, mesure de maîtrise proposée) et classe-les par priorité.",
  },
  {
    id: "builtin-synthese",
    title: "Synthèse d'un sujet",
    category: "general",
    shortcut: "synthese",
    body: "Résume en dix lignes maximum la situation sur {{sujet}} et indique ce qui nécessite mon attention.",
  },
];

const VARIABLE = /\{\{\s*([^{}]{1,40}?)\s*\}\}/g;

/** Noms des variables d'un modèle, dans l'ordre d'apparition, sans doublon. */
export function templateVariables(body: string): string[] {
  const names = new Set<string>();
  for (const match of body.matchAll(VARIABLE)) {
    if (match[1]) names.add(match[1]);
  }
  return [...names];
}

/** Remplace les variables renseignées ; celles laissées vides restent visibles (`{{nom}}`). */
export function fillTemplate(body: string, values: Readonly<Record<string, string>>): string {
  return body.replace(VARIABLE, (whole, name: string) => {
    const value = values[name]?.trim();
    return value ? value : whole;
  });
}
