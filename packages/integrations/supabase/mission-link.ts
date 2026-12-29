/**
 * Pont d'exécution réelle entre les missions du Command Center et Primeo Link (OpenCode).
 *
 * Le fondateur ou le DG IA ne sont jamais contournés : le dispatch produit un vrai prompt
 * vers `dg-ia`, et le retour réel (rapport ou motif de blocage) est enregistré en base
 * de manière idempotente, avec transitions légales et notification fondateur en cas de blocage.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { OpenCodeStore } from "./opencode";

export interface MissionDispatchInput {
  id: string;
  reference: string;
  title: string;
  description?: string | null;
  status?: string | null;
  assignees?: Array<{ agentId: string; displayName: string; role: string }>;
}

export function buildMissionBrief(mission: MissionDispatchInput): string {
  const assignees =
    mission.assignees && mission.assignees.length > 0
      ? mission.assignees.map((a) => `- ${a.displayName} (${a.role})`).join("\n")
      : "- Aucun directeur assigné : coordonne directement les directions compétentes";
  return [
    "[PRIMEO — EXÉCUTION RÉELLE DE MISSION]",
    `Référence : ${mission.reference}`,
    `Mission : ${mission.title}`,
    `Statut : ${mission.status ?? "in_progress"}`,
    `Identifiant de suivi : missionId=${mission.id} ; reference=${mission.reference}`,
    "",
    "Objectif :",
    mission.description?.trim() || mission.title,
    "",
    "Directeurs assignés :",
    assignees,
    "",
    "Consignes obligatoires :",
    "1. Délègue réellement aux directeurs concernés par l'outil subagent (jamais de description d'actions non exécutées).",
    "2. Vérifie chaque résultat et cite les chemins/fichiers/chiffres réellement obtenus.",
    "3. Termine par un rapport final structuré : objectif, actions réellement exécutées, livrables vérifiés, blocages avec cause exacte, recommandations.",
    "4. En cas de limite gratuite (HTTP 429 / provider.free-limit), ne masque pas l'erreur : indique la cause et l'heure de fin (retryAfterMs), et ne relance qu'au-delà de cette échéance (au maximum deux relances).",
    "5. N'invente aucun livrable ni aucune validation fondateur ; l'outil question est interdit, formule toute question en texte simple.",
  ].join("\n");
}

export async function dispatchMissionToOpenCode(
  store: OpenCodeStore,
  mission: MissionDispatchInput,
): Promise<{ threadId: string; messageId: string }> {
  const agents = await store.listAgents();
  const dg = agents.find((agent) => agent.opencodeId === "dg-ia");
  if (!dg) {
    throw new Error("DG IA introuvable dans le pont OpenCode : exécution impossible.");
  }
  const thread = await store.ensureThread(dg.id);
  const sent = await store.sendMessage(thread.id, buildMissionBrief(mission), {
    missionId: mission.id,
    missionReference: mission.reference,
  });
  return { threadId: thread.id, messageId: sent.message.id };
}

interface MissionExecutionResultInput {
  missionId: string;
  opencodeMessageId: string | null;
  status: "done" | "error";
  content: string;
  metadata: Record<string, unknown>;
}

const LEGAL_TRANSITIONS: Record<string, string[]> = {
  pending: ["in_progress"],
  in_progress: ["awaiting_approval", "blocked"],
  blocked: ["in_progress", "awaiting_approval"],
};

/** Phrases annonçant un retour différé : ce n'est pas encore la synthèse finale de la mission. */
const PENDING_SYNTHESIS =
  /j'attends (?:sa|leur|votre) réponse|en attente (?:de|du|des) (?:sa|leur|votre|retour|résultat)|je vous rends|je reviens vers vous|dès (?:le|leur|son) retour|une fois (?:les|le|la|leur)[^.]{0,80}(?:terminé|terminés|terminée)/i;

/**
 * Enregistre le retour réel d'une mission exécutée via Primeo Link.
 * Idempotent par `opencodeMessageId` présent dans `mission_events.note`.
 * Ne lève jamais d'exception : une erreur d'enregistrement ne doit pas casser la sync des messages.
 */
export async function recordMissionExecutionResult(
  client: SupabaseClient,
  input: MissionExecutionResultInput,
): Promise<boolean> {
  const db = client;
  const marker = input.opencodeMessageId
    ? `[primeo-link:${input.opencodeMessageId}]`
    : `[primeo-link:${input.missionId}:${input.content.length}]`;
  try {
    const existing = await db.from("mission_events").select("id").ilike("note", `%${marker}%`);
    if (existing.error) throw new Error(existing.error.message);
    if ((existing.data ?? []).length > 0) return false;

    const missionResult = await db
      .from("missions")
      .select("*")
      .eq("id", input.missionId)
      .maybeSingle();
    if (missionResult.error) throw new Error(missionResult.error.message);
    const mission = missionResult.data as {
      id: string;
      reference: string;
      title: string;
      status: string;
    } | null;
    if (!mission) return false;
    if (!LEGAL_TRANSITIONS[mission.status]) return false;

    const dgResult = await db.from("agents").select("id").eq("slug", "dg-ia").maybeSingle();
    if (dgResult.error) throw new Error(dgResult.error.message);
    const dgAgentId = (dgResult.data as { id: string } | null)?.id ?? null;

    const reportTitle = `Rapport d'exécution IA — ${mission.reference}`.slice(0, 300);
    const reportContent = input.content.slice(0, 100_000);
    const errorInfo =
      input.metadata.error && typeof input.metadata.error === "object"
        ? (input.metadata.error as Record<string, unknown>)
        : {};
    const cause =
      typeof errorInfo.message === "string" && errorInfo.message.trim()
        ? errorInfo.message.trim()
        : typeof input.metadata.connectorNotice === "string"
          ? input.metadata.connectorNotice
          : "L'agent n'a pas produit de rapport exploitable.";

    const to = input.status === "done" ? "awaiting_approval" : "blocked";
    // Une seule conclusion par cycle d'exécution : évite les livrables dupliqués et les
    // transitions qui ne seraient pas légales au regard de la machine d'états.
    if (!LEGAL_TRANSITIONS[mission.status]?.includes(to)) return false;

    // Un message annonçant le retour différé d'un sous-agent n'est pas une conclusion vérifiée.
    if (input.status === "done" && PENDING_SYNTHESIS.test(input.content)) return false;

    if (input.status === "done") {
      const versionResult = await db
        .from("mission_deliverables")
        .select("version")
        .eq("mission_id", mission.id)
        .order("version", { ascending: false })
        .limit(1);
      if (versionResult.error) throw new Error(versionResult.error.message);
      const version =
        ((versionResult.data as Array<{ version: number }> | null)?.[0]?.version ?? 0) + 1;
      const insertDeliverable = await db.from("mission_deliverables").insert({
        mission_id: mission.id,
        version,
        kind: "report",
        title: reportTitle,
        content: reportContent,
        status: "submitted",
        author_agent_id: dgAgentId,
        reviewed_at: null,
      });
      if (insertDeliverable.error) throw new Error(insertDeliverable.error.message);

      if (dgAgentId) {
        const insertExchange = await db.from("mission_exchanges").insert({
          mission_id: mission.id,
          from_agent_id: dgAgentId,
          to_agent_id: null,
          kind: "report",
          subject: reportTitle.slice(0, 200),
          content: reportContent.slice(0, 1500),
          depth: 0,
        });
        if (insertExchange.error) {
          console.warn(
            "[primeo-link] échange de mission non enregistré :",
            insertExchange.error.message,
          );
        }
      }

      const updated = await db
        .from("missions")
        .update({
          status: to,
          result_summary: reportContent.slice(0, 1000),
          submitted_at: new Date().toISOString(),
        })
        .eq("id", mission.id)
        .eq("status", mission.status);
      if (updated.error) throw new Error(updated.error.message);
      const log = await db.from("mission_events").insert({
        mission_id: mission.id,
        event_type: "submitted",
        from_status: mission.status,
        to_status: to,
        note: `Rapport réel reçu de Primeo Link (DG IA). ${marker}`,
        actor_type: "integration",
      });
      if (log.error) throw new Error(log.error.message);
      return true;
    }

    // Échec réel : blocage motivé + notification fondateur, jamais de statut muet.
    const note = `Exécution IA bloquée : ${cause}`.slice(0, 4000);
    const updated = await db
      .from("missions")
      .update({ status: to })
      .eq("id", mission.id)
      .eq("status", mission.status);
    if (updated.error) throw new Error(updated.error.message);
    const log = await db.from("mission_events").insert({
      mission_id: mission.id,
      event_type: "blocked",
      from_status: mission.status,
      to_status: to,
      note: `${note} ${marker}`,
      actor_type: "integration",
    });
    if (log.error) throw new Error(log.error.message);
    const users = await db.from("users").select("id").eq("role", "executive").limit(5);
    if (!users.error && users.data) {
      for (const user of users.data as Array<{ id: string }>) {
        const notification = await db.from("notifications").insert({
          user_id: user.id,
          type: "alert",
          severity: "warning",
          title: `Mission ${mission.reference} bloquée`,
          body: note.slice(0, 1000),
          link_path: `/missions/${mission.id}`,
          entity_type: "mission",
          entity_id: mission.id,
          dedupe_key: `mission-blocked:${mission.id}:${input.opencodeMessageId ?? "unknown"}`.slice(
            0,
            200,
          ),
        });
        if (notification.error) {
          console.warn(
            "[primeo-link] notification fondateur impossible :",
            notification.error.message,
          );
        }
      }
    }
    return true;
  } catch (error) {
    console.warn("[primeo-link] enregistrement du résultat de mission impossible :", error);
    return false;
  }
}

/**
 * Watchdog : aucune mission « en cours » ne doit rester sans activité réelle indéfiniment.
 * Une mission sans événement ni commande Primeo Link récente est passée en « bloquée » avec
 * une cause explicite et une notification fondateur, pour une relance contrôlée.
 */
export async function flagStalledMissions(
  client: SupabaseClient,
  maxIdleMinutes = 30,
): Promise<number> {
  const db = client;
  const cutoff = new Date(Date.now() - maxIdleMinutes * 60_000).toISOString();
  try {
    const active = await db
      .from("missions")
      .select("id, reference, status, updated_at")
      .eq("status", "in_progress")
      .lt("updated_at", cutoff)
      .limit(50);
    if (active.error) throw new Error(active.error.message);
    const rows = (active.data ?? []) as Array<{
      id: string;
      reference: string;
      status: string;
      updated_at: string;
    }>;
    if (rows.length === 0) return 0;

    const users = await db.from("users").select("id").eq("role", "executive").limit(5);
    const executives = (users.data ?? []) as Array<{ id: string }>;
    let flagged = 0;

    for (const mission of rows) {
      const events = await db
        .from("mission_events")
        .select("created_at")
        .eq("mission_id", mission.id)
        .order("created_at", { ascending: false })
        .limit(1);
      if (events.error) throw new Error(events.error.message);
      const lastEvent = (events.data as Array<{ created_at: string }> | null)?.[0]?.created_at;
      if (lastEvent && lastEvent > cutoff) continue;

      const commands = await db
        .from("opencode_commands")
        .select("created_at, status, payload")
        .gt("created_at", cutoff)
        .limit(100);
      if (commands.error) throw new Error(commands.error.message);
      const recentDispatch = (commands.data as Array<{ payload?: unknown }> | null)?.some(
        (command) =>
          typeof command.payload === "object" &&
          command.payload !== null &&
          (command.payload as Record<string, unknown>).missionId === mission.id,
      );
      if (recentDispatch) continue;

      const note = `Watchdog : aucune activité ni exécution IA vérifiée depuis ${maxIdleMinutes} minutes. Relance contrôlée requise.`;
      const updated = await db
        .from("missions")
        .update({ status: "blocked" })
        .eq("id", mission.id)
        .eq("status", "in_progress");
      if (updated.error) throw new Error(updated.error.message);
      const log = await db.from("mission_events").insert({
        mission_id: mission.id,
        event_type: "blocked",
        from_status: "in_progress",
        to_status: "blocked",
        note,
        actor_type: "integration",
      });
      if (log.error) throw new Error(log.error.message);
      for (const user of executives) {
        const notification = await db.from("notifications").insert({
          user_id: user.id,
          type: "alert",
          severity: "warning",
          title: `Mission ${mission.reference} sans activité`,
          body: note,
          link_path: `/missions/${mission.id}`,
          entity_type: "mission",
          entity_id: mission.id,
          dedupe_key: `mission-stalled:${mission.id}:${note}`.slice(0, 200),
        });
        if (notification.error) {
          console.warn(
            "[primeo-link] notification watchdog impossible :",
            notification.error.message,
          );
        }
      }
      flagged += 1;
    }
    return flagged;
  } catch (error) {
    console.warn("[primeo-link] watchdog des missions impossible :", error);
    return 0;
  }
}
