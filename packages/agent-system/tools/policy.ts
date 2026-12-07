import { toolConstraintsSchema } from "@primeo/shared";
import type { AgentTool } from "./types";

export interface PolicyDecision {
  allowed: boolean;
  /** Raison de refus, lisible par le modèle comme par le PDG. */
  message?: string;
}

const PRIORITY_RANK = { low: 0, normal: 1, high: 2, critical: 3 } as const;

/** Un domaine autorisé couvre lui-même et ses sous-domaines (`api.exemple.fr` ⊂ `exemple.fr`). */
export function hostAllowed(hostname: string, allowed: readonly string[]): boolean {
  const host = hostname.toLowerCase();
  return allowed.some((entry) => {
    const rule = entry.toLowerCase().replace(/^\*\./, "");
    return host === rule || host.endsWith(`.${rule}`);
  });
}

/**
 * Contraintes de périmètre d'un agent pour un outil (`agent_permissions.constraints`), vérifiées
 * AVANT chaque exécution. Fermé par défaut : des contraintes illisibles bloquent l'outil, et un outil
 * qui sort du réseau sans domaine autorisé est refusé.
 */
export function evaluateToolPolicy(
  tool: Pick<AgentTool, "name" | "capability">,
  input: unknown,
  rawConstraints: Record<string, unknown> | undefined,
  callsSoFar: number,
): PolicyDecision {
  const parsed = toolConstraintsSchema.safeParse(rawConstraints ?? {});
  if (!parsed.success) {
    return {
      allowed: false,
      message: `Le périmètre de « ${tool.name} » est mal configuré : l'outil est bloqué par précaution.`,
    };
  }
  const constraints = parsed.data;
  const args = (input ?? {}) as Record<string, unknown>;

  if (constraints.maxCallsPerRun !== undefined && callsSoFar >= constraints.maxCallsPerRun) {
    return {
      allowed: false,
      message: `Limite atteinte : « ${tool.name} » ne peut être appelé que ${constraints.maxCallsPerRun} fois par exécution.`,
    };
  }

  if (tool.capability === "database.query" && constraints.datasets) {
    const dataset = String(args.dataset ?? "");
    if (!constraints.datasets.includes(dataset)) {
      return {
        allowed: false,
        message: `Tu n'as pas accès au jeu de données « ${dataset} ». Accessibles : ${constraints.datasets.join(", ") || "aucun"}.`,
      };
    }
  }

  if (tool.capability === "tasks.create" && constraints.maxPriority) {
    const requested = (args.priority as keyof typeof PRIORITY_RANK | undefined) ?? "normal";
    if (PRIORITY_RANK[requested] > PRIORITY_RANK[constraints.maxPriority]) {
      return {
        allowed: false,
        message: `Priorité « ${requested} » refusée : ton périmètre est limité à « ${constraints.maxPriority} ».`,
      };
    }
  }

  if (tool.capability === "http.fetch") {
    const hosts = constraints.allowedHosts ?? [];
    if (hosts.length === 0) {
      return {
        allowed: false,
        message:
          "Aucun domaine n'est autorisé pour tes appels externes : demande au PDG de le configurer.",
      };
    }
    let hostname: string;
    try {
      hostname = new URL(String(args.url ?? "")).hostname;
    } catch {
      return { allowed: false, message: "Adresse invalide." };
    }
    if (!hostAllowed(hostname, hosts)) {
      return {
        allowed: false,
        message: `Le domaine « ${hostname} » n'est pas autorisé pour toi. Autorisés : ${hosts.join(", ")}.`,
      };
    }
  }

  if (tool.capability === "workflows.run") {
    const slug = String(args.workflow ?? "");
    const allowed = constraints.workflows ?? [];
    if (allowed.length === 0) {
      return {
        allowed: false,
        message: "Aucun workflow n'est autorisé pour toi : demande au PDG de le configurer.",
      };
    }
    if (!allowed.includes(slug)) {
      return {
        allowed: false,
        message: `Le workflow « ${slug} » n'est pas autorisé pour toi. Autorisés : ${allowed.join(", ")}.`,
      };
    }
  }

  if (
    tool.capability === "mcp.read" ||
    tool.capability === "mcp.act" ||
    tool.capability === "mcp.discover"
  ) {
    const server = String(args.server ?? "");
    const allowed = constraints.mcpServers ?? [];
    if (allowed.length === 0) {
      return {
        allowed: false,
        message: "Aucun serveur MCP n'est autorisé pour toi : demande au PDG de le configurer.",
      };
    }
    if (!allowed.includes(server)) {
      return {
        allowed: false,
        message: `Le serveur MCP « ${server} » n'est pas autorisé pour toi. Autorisés : ${allowed.join(", ")}.`,
      };
    }
  }

  if (
    (tool.capability === "zoho.read" || tool.capability === "zoho.write") &&
    constraints.zohoModules
  ) {
    const module = String(args.module ?? "");
    if (!constraints.zohoModules.includes(module)) {
      return {
        allowed: false,
        message: `Le module Zoho « ${module} » n'est pas autorisé pour toi. Autorisés : ${constraints.zohoModules.join(", ") || "aucun"}.`,
      };
    }
  }

  return { allowed: true };
}
