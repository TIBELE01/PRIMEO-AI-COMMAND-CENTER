import { z } from "zod";

const isoDateTime = z.iso.datetime({ offset: true });

// ---------------------------------------------------------------------------
// Livrables remis sur une mission
// ---------------------------------------------------------------------------
export const DELIVERABLE_KINDS = ["report", "document", "analysis", "action_plan"] as const;
export const deliverableKindSchema = z.enum(DELIVERABLE_KINDS);
export type DeliverableKind = z.infer<typeof deliverableKindSchema>;
export const DELIVERABLE_KIND_LABELS: Record<DeliverableKind, string> = {
  report: "Rapport",
  document: "Document",
  analysis: "Analyse",
  action_plan: "Plan d'action",
};

export const DELIVERABLE_STATUSES = ["submitted", "approved", "revision_requested"] as const;
export const deliverableStatusSchema = z.enum(DELIVERABLE_STATUSES);
export type DeliverableStatus = z.infer<typeof deliverableStatusSchema>;
export const DELIVERABLE_STATUS_META: Record<
  DeliverableStatus,
  { label: string; tone: "warning" | "success" | "danger" }
> = {
  submitted: { label: "À examiner", tone: "warning" },
  approved: { label: "Validé", tone: "success" },
  revision_requested: { label: "Reprise demandée", tone: "danger" },
};

export const missionDeliverableSchema = z
  .object({
    id: z.uuid(),
    missionId: z.uuid(),
    version: z.number().int().min(1),
    kind: deliverableKindSchema,
    title: z.string(),
    content: z.string(),
    status: deliverableStatusSchema,
    authorName: z.string().nullable(),
    submittedByName: z.string().nullable(),
    reviewNote: z.string().nullable(),
    reviewedByName: z.string().nullable(),
    reviewedAt: isoDateTime.nullable(),
    createdAt: isoDateTime,
  })
  .meta({ id: "MissionDeliverable" });
export type MissionDeliverable = z.infer<typeof missionDeliverableSchema>;

export const missionDeliverableSubmitSchema = z
  .object({
    kind: deliverableKindSchema,
    title: z.string().trim().min(1, "Le titre est obligatoire.").max(300),
    content: z.string().trim().min(1, "Le contenu est obligatoire.").max(100_000),
    /** Résumé affiché sur la mission (par défaut : le titre). */
    summary: z.string().trim().max(1000).nullish(),
    /** Agent auteur du livrable (doit être assigné à la mission). */
    agentId: z.uuid().nullish(),
  })
  .meta({ id: "MissionDeliverableSubmit" });
export type MissionDeliverableSubmit = z.infer<typeof missionDeliverableSubmitSchema>;

export const DELIVERABLE_DECISIONS = ["approve", "revise"] as const;
export const missionDeliverableReviewSchema = z
  .object({
    decision: z.enum(DELIVERABLE_DECISIONS),
    /** Obligatoire pour demander une reprise. */
    note: z.string().trim().max(4000).nullish(),
  })
  .refine((value) => value.decision === "approve" || Boolean(value.note), {
    message: "Indiquez ce qui doit être repris.",
    path: ["note"],
  })
  .meta({ id: "MissionDeliverableReview" });
export type MissionDeliverableReview = z.infer<typeof missionDeliverableReviewSchema>;

// ---------------------------------------------------------------------------
// Fils de discussion
// ---------------------------------------------------------------------------
export const missionThreadCommentSchema = z
  .object({
    id: z.uuid(),
    missionId: z.uuid(),
    parentId: z.uuid().nullable(),
    authorType: z.enum(["user", "agent"]),
    authorName: z.string(),
    authorAgentId: z.uuid().nullable(),
    body: z.string(),
    createdAt: isoDateTime,
  })
  .meta({ id: "MissionThreadComment" });
export type MissionThreadComment = z.infer<typeof missionThreadCommentSchema>;

export const missionThreadCommentCreateSchema = z
  .object({
    body: z.string().trim().min(1, "Le commentaire est vide.").max(4000),
    /** Commentaire d'origine auquel on répond (un seul niveau de réponses). */
    parentId: z.uuid().nullish(),
    /** Publie au nom d'un agent assigné à la mission. */
    agentId: z.uuid().nullish(),
  })
  .meta({ id: "MissionThreadCommentCreate" });
export type MissionThreadCommentCreate = z.infer<typeof missionThreadCommentCreateSchema>;

export interface CommentThread {
  root: MissionThreadComment;
  replies: MissionThreadComment[];
}

/** Regroupe les commentaires en fils : racines par date croissante, réponses sous leur racine. */
export function groupCommentThreads(comments: readonly MissionThreadComment[]): CommentThread[] {
  const byTime = (a: MissionThreadComment, b: MissionThreadComment) =>
    a.createdAt.localeCompare(b.createdAt);
  const roots = comments.filter((c) => c.parentId === null).sort(byTime);
  return roots.map((root) => ({
    root,
    replies: comments.filter((c) => c.parentId === root.id).sort(byTime),
  }));
}
