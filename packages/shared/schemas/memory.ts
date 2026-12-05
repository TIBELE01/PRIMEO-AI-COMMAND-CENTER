import { z } from "zod";

export const MEMORY_KINDS = ["exchange", "mission", "decision", "learning", "summary"] as const;
export const memoryKindSchema = z.enum(MEMORY_KINDS);
export type MemoryKind = z.infer<typeof memoryKindSchema>;
export const MEMORY_KIND_LABELS: Record<MemoryKind, string> = {
  exchange: "Échange",
  mission: "Mission",
  decision: "Décision",
  learning: "Apprentissage",
  summary: "Résumé",
};

/** Les entrées saisies à la main ou par un agent ; un résumé n'est produit que par la compaction. */
export const writableMemoryKindSchema = memoryKindSchema.exclude(["summary"]);

/** 1 = anecdotique · 3 = normal · 5 = épinglé (jamais résumé, toujours privilégié). */
export const importanceSchema = z.number().int().min(1).max(5);
export const PINNED_IMPORTANCE = 5;

export const MAX_MEMORY_CONTENT = 8000;

const isoDateTime = z.iso.datetime({ offset: true });

export const memoryEntrySchema = z
  .object({
    id: z.uuid(),
    agentId: z.uuid(),
    kind: memoryKindSchema,
    scope: z.enum(["working", "long_term"]),
    content: z.string(),
    importance: importanceSchema,
    source: z.string().nullable(),
    createdAt: isoDateTime,
    /** Identifiant du résumé qui a absorbé cette entrée (elle sort alors du contexte vivant). */
    summarizedInto: z.uuid().nullable(),
    coversFrom: isoDateTime.nullable(),
    coversTo: isoDateTime.nullable(),
    sourceCount: z.number().int().nullable(),
  })
  .meta({ id: "MemoryEntry" });
export type MemoryEntry = z.infer<typeof memoryEntrySchema>;

export const memoryCreateSchema = z
  .object({
    kind: writableMemoryKindSchema,
    content: z.string().trim().min(1, "Le contenu est obligatoire.").max(MAX_MEMORY_CONTENT),
    importance: importanceSchema.default(3),
  })
  .meta({ id: "MemoryCreate" });
export type MemoryCreate = z.infer<typeof memoryCreateSchema>;

export const MEMORY_VIEWS = ["live", "archived", "all"] as const;
export const memoryListQuerySchema = z.object({
  view: z.enum(MEMORY_VIEWS).default("live"),
  kind: memoryKindSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type MemoryListQuery = z.infer<typeof memoryListQuerySchema>;

export const memoryStatsSchema = z
  .object({
    live: z.number().int().describe("Entrées brutes pas encore résumées."),
    summaries: z.number().int().describe("Résumés vivants (dans le contexte)."),
    archived: z.number().int().describe("Entrées déjà absorbées par un résumé."),
    liveTokens: z.number().int().describe("Taille estimée du contexte vivant, en jetons."),
  })
  .meta({ id: "MemoryStats" });
export type MemoryStats = z.infer<typeof memoryStatsSchema>;

export const memoryListSchema = z.object({
  items: z.array(memoryEntrySchema),
  stats: memoryStatsSchema,
});

export const memoryContextQuerySchema = z.object({
  budget: z.coerce.number().int().min(200).max(100_000).optional(),
});

export const memoryContextSchema = z
  .object({
    text: z.string().describe("Bloc de contexte tel qu'il serait ajouté au prompt du modèle."),
    tokens: z.number().int(),
    budget: z.number().int(),
    included: z.number().int(),
    omitted: z.number().int(),
  })
  .meta({ id: "MemoryContext" });
export type MemoryContextPreview = z.infer<typeof memoryContextSchema>;

export const compactionReportSchema = z
  .object({
    compacted: z.boolean(),
    reason: z.string(),
    sourceCount: z.number().int(),
    tokensBefore: z.number().int(),
    tokensAfter: z.number().int(),
    summaryId: z.uuid().nullable(),
  })
  .meta({ id: "CompactionReport" });
export type CompactionReport = z.infer<typeof compactionReportSchema>;

export const compactionRequestSchema = z.object({
  force: z.boolean().default(false).describe("Compacte même si les seuils ne sont pas atteints."),
});
