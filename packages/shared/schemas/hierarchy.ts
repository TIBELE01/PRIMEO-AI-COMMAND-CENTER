import { z } from "zod";
import { agentKindSchema, agentStatusSchema } from "./agents";
import { missionStatusSchema } from "./missions";

// ---------------------------------------------------------------------------
// Hiérarchie : PDG → Directeur Général → directeurs de département → sous-agents.
// Les niveaux de mission suivent la pyramide : 1 stratégique, 2 direction, 3 opérationnelle.
// ---------------------------------------------------------------------------
export const MISSION_LEVELS = [1, 2, 3] as const;
export const missionLevelSchema = z.union([z.literal(1), z.literal(2), z.literal(3)]);
export type MissionLevel = z.infer<typeof missionLevelSchema>;
export const MISSION_LEVEL_LABELS: Record<MissionLevel, string> = {
  1: "Stratégique",
  2: "Direction",
  3: "Opérationnelle",
};

export const AVAILABILITIES = ["available", "busy", "unavailable"] as const;
export const availabilitySchema = z.enum(AVAILABILITIES);
export type Availability = z.infer<typeof availabilitySchema>;
export const AVAILABILITY_LABELS: Record<Availability, string> = {
  available: "Disponible",
  busy: "En cours de tâche",
  unavailable: "Indisponible",
};

const isoDateTime = z.string();

export const orgNodeSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    title: z.string(),
    kind: agentKindSchema,
    status: agentStatusSchema,
    departmentName: z.string(),
    supervisorId: z.uuid().nullable(),
    availability: availabilitySchema,
    openTasks: z.number().int().nonnegative(),
    completedTasks: z.number().int().nonnegative(),
  })
  .meta({ id: "OrgNode" });
export type OrgNode = z.infer<typeof orgNodeSchema>;

export const orgChartSchema = z
  .object({ generalDirectorId: z.uuid().nullable(), items: z.array(orgNodeSchema) })
  .meta({ id: "OrgChart" });
export type OrgChart = z.infer<typeof orgChartSchema>;

export const agentTaskSchema = z
  .object({
    id: z.uuid(),
    reference: z.string(),
    title: z.string(),
    level: missionLevelSchema.nullable(),
    status: missionStatusSchema,
    progress: z.number().int(),
    role: z.string(),
    resultSummary: z.string().nullable(),
    result: z.unknown().nullable(),
    parentReference: z.string().nullable(),
    assignedBy: z.string(),
    createdAt: isoDateTime,
    completedAt: isoDateTime.nullable(),
  })
  .meta({ id: "AgentTask" });
export type AgentTask = z.infer<typeof agentTaskSchema>;

export const agentTaskListSchema = z
  .object({ items: z.array(agentTaskSchema) })
  .meta({ id: "AgentTaskList" });
export type AgentTaskList = z.infer<typeof agentTaskListSchema>;

export const missionTreeNodeSchema = z
  .object({
    id: z.uuid(),
    reference: z.string(),
    title: z.string(),
    level: missionLevelSchema.nullable(),
    status: missionStatusSchema,
    progress: z.number().int(),
    parentId: z.uuid().nullable(),
    resultSummary: z.string().nullable(),
    assignee: z.string().nullable(),
    assigneeId: z.uuid().nullable(),
  })
  .meta({ id: "MissionTreeNode" });
export type MissionTreeNode = z.infer<typeof missionTreeNodeSchema>;

export const missionTreeSchema = z
  .object({ items: z.array(missionTreeNodeSchema) })
  .meta({ id: "MissionTree" });
export type MissionTree = z.infer<typeof missionTreeSchema>;

/** Sous-agent tel que listé pour un agent (outil `list_subordinates`). */
export interface Subordinate {
  id: string;
  name: string;
  title: string;
  kind: "director" | "specialist";
  availability: Availability;
  openTasks: number;
}
