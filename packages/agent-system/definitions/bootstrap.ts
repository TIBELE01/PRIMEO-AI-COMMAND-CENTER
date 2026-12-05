import type { AgentCreateInput, BootstrapReport } from "@primeo/shared";
import { DIRECTOR_BLUEPRINTS, personalityOf, type DirectorBlueprint } from "./directors";

export interface BootstrapPorts {
  departments(): Promise<{ id: string; slug: string; name: string }[]>;
  capabilities(): Promise<{ id: string; slug: string }[]>;
  /** Agents existants (tous statuts) : sert à ne jamais créer de doublon. */
  agents(): Promise<{ departmentId: string; kind: string; status: string }[]>;
  createAgent(input: AgentCreateInput): Promise<{ id: string; displayName: string }>;
}

/** Trimestre civil en cours : bornes `YYYY-MM-DD` des objectifs initiaux. */
export function quarterPeriod(now: Date): { start: string; end: string } {
  const quarter = Math.floor(now.getUTCMonth() / 3);
  const start = new Date(Date.UTC(now.getUTCFullYear(), quarter * 3, 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), quarter * 3 + 3, 0));
  const fmt = (date: Date) => date.toISOString().slice(0, 10);
  return { start: fmt(start), end: fmt(end) };
}

/**
 * Crée les directeurs IA des 7 directions de Primeo avec leur configuration par défaut.
 * Idempotent : une direction qui a déjà un directeur (non retiré) est laissée intacte, donc
 * relancer la commande ne touche jamais à ce que le PDG a personnalisé.
 */
export async function bootstrapDirectors(
  ports: BootstrapPorts,
  options: { now?: Date; blueprints?: readonly DirectorBlueprint[] } = {},
): Promise<BootstrapReport> {
  const blueprints = options.blueprints ?? DIRECTOR_BLUEPRINTS;
  const { start, end } = quarterPeriod(options.now ?? new Date());
  const [departments, capabilities, agents] = await Promise.all([
    ports.departments(),
    ports.capabilities(),
    ports.agents(),
  ]);
  const departmentBySlug = new Map(departments.map((department) => [department.slug, department]));
  const capabilityBySlug = new Map(capabilities.map((capability) => [capability.slug, capability]));
  const report: BootstrapReport = { created: [], skipped: [], failed: [] };

  for (const blueprint of blueprints) {
    const department = departmentBySlug.get(blueprint.departmentSlug);
    if (!department) {
      report.failed.push({
        slug: blueprint.slug,
        reason: `Direction « ${blueprint.departmentSlug} » introuvable (appliquez database/seeds/001_departments.sql).`,
      });
      continue;
    }
    const hasDirector = agents.some(
      (agent) =>
        agent.departmentId === department.id &&
        agent.kind === "director" &&
        agent.status !== "retired",
    );
    if (hasDirector) {
      report.skipped.push({ slug: blueprint.slug, reason: "La direction a déjà un directeur." });
      continue;
    }
    const missing = blueprint.tools.filter((tool) => !capabilityBySlug.has(tool.capability));
    if (missing.length > 0) {
      report.failed.push({
        slug: blueprint.slug,
        reason: `Capacités absentes : ${missing.map((tool) => tool.capability).join(", ")} (migrations 2500 et 2600 appliquées ?).`,
      });
      continue;
    }
    try {
      const created = await ports.createAgent({
        kind: "director",
        departmentId: department.id,
        displayName: blueprint.displayName,
        title: blueprint.title,
        personality: personalityOf(blueprint),
        systemInstructions: blueprint.instructions,
        responsibilities: blueprint.responsibilities,
        autonomyLevel: blueprint.autonomyLevel,
        behavior: blueprint.behavior,
        status: "active",
        objectives: blueprint.objectives.map((objective) => ({
          title: objective.title,
          description: objective.description,
          periodStart: start,
          periodEnd: end,
        })),
        tools: blueprint.tools.map((tool) => ({
          capabilityId: capabilityBySlug.get(tool.capability)!.id,
          ...(tool.level ? { authorizationLevel: tool.level } : {}),
        })),
      });
      report.created.push({
        slug: blueprint.slug,
        displayName: created.displayName,
        department: department.name,
      });
    } catch (error) {
      report.failed.push({
        slug: blueprint.slug,
        reason: error instanceof Error ? error.message : "Erreur inconnue.",
      });
    }
  }
  return report;
}
