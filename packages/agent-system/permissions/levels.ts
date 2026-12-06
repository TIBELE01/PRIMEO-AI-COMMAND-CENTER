import type { ToolGrant } from "../tools/registry";

/**
 * Permissions à trois niveaux (P61).
 *   1 — Autonome : l'agent exécute seul (action journalisée, bornée, coupable à tout moment).
 *   2 — Validation du PDG requise : simulation, demande, exécution APRÈS approbation.
 *   3 — Décision humaine obligatoire : comme 2, avec une décision motivée d'une personne identifiée.
 * Le niveau d'une action est celui de la capacité accordée à l'agent, relevé au besoin par le plancher
 * déclaré par l'outil lui-même : un agent n'est jamais plus autonome que ce que l'outil permet.
 */
export type PermissionLevel = 1 | 2 | 3;

export const PERMISSION_LEVEL_NAMES: Record<PermissionLevel, string> = {
  1: "autonome",
  2: "validation du PDG",
  3: "décision humaine",
};

export interface LevelDecision {
  /** Niveau finalement appliqué. */
  level: PermissionLevel;
  /** `execute` : exécution directe ; `approval` : validation humaine préalable obligatoire. */
  gate: "execute" | "approval";
  /** Le niveau 3 exige une justification écrite de la personne qui décide. */
  requiresJustification: boolean;
  /** D'où vient le niveau (pour le journal et les messages). */
  source: "grant" | "tool_floor" | "read_only";
}

const clamp = (value: number): PermissionLevel => (value >= 3 ? 3 : value >= 2 ? 2 : 1);

/**
 * Détermine le niveau appliqué à un appel d'outil. Règles :
 *  - un outil de lecture ne modifie rien : niveau 1, sauf plancher explicite (`minLevel`) ;
 *  - une écriture applique le niveau accordé à l'agent, jamais en dessous du plancher de l'outil ;
 *  - tout niveau ≥ 2 impose la validation préalable.
 */
export function resolveLevel(
  tool: { effect: "read" | "write"; minLevel?: PermissionLevel | undefined },
  grant: Pick<ToolGrant, "authorizationLevel">,
): LevelDecision {
  const floor = tool.minLevel ?? 1;
  let level: PermissionLevel;
  let source: LevelDecision["source"];
  if (tool.effect === "read") {
    level = clamp(floor);
    source = "read_only";
  } else {
    level = clamp(Math.max(grant.authorizationLevel, floor));
    source = floor > grant.authorizationLevel ? "tool_floor" : "grant";
  }
  return {
    level,
    gate: level >= 2 ? "approval" : "execute",
    requiresJustification: level >= 3,
    source,
  };
}
