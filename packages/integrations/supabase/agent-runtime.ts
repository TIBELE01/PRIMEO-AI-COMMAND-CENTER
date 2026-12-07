import {
  QUERYABLE_DATASETS,
  type AgentTemplate,
  type AttachmentRef,
  type AgentTemplateCreate,
  type DatasetName,
  type Subordinate,
} from "@primeo/shared";
import type { TypedSupabaseClient } from "./clients";
import type { Json } from "./database.types";
import { DatabaseError } from "./errors";
import { unwrap } from "./query";

type Outcome = "success" | "failed" | "denied" | "pending_approval";
type Level = 1 | 2 | 3;

export interface RuntimeMission {
  id: string;
  reference: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  progress: number;
  dueAt: string | null;
}

export interface RuntimeMessage {
  id: string;
  senderType: "user" | "agent" | "system" | "integration";
  senderAgentId: string | null;
  senderName: string | null;
  content: string;
  createdAt: string;
  attachments: AttachmentRef[];
}

/** Pièce jointe chargée pour le modèle (structure identique à `LoadedAttachment` du moteur). */
export type RuntimeAttachment =
  | { kind: "text"; ref: AttachmentRef; text: string; truncated: boolean }
  | {
      kind: "binary";
      ref: AttachmentRef;
      attachment: { kind: "image" | "document"; mimeType: string; name: string; data: string };
    }
  | { kind: "unsupported"; ref: AttachmentRef };

/**
 * Exécution des agents : conversations, messages, consommation d'IA, journal d'activité,
 * missions et validations. Les écritures passent par des fonctions SECURITY DEFINER qui
 * exigent la permission `agents.invoke` (voir la migration 2500) ; les lectures sont sous RLS.
 */
/** Action approuvée prête à être exécutée (renvoyée par `approval_execution_claim`). */
export type ApprovedActionClaim =
  | { alreadyExecuted: true }
  | {
      alreadyExecuted: false;
      agentId: string;
      missionId: string | null;
      level: 2 | 3;
      reference: string;
      title: string;
      capability: string | null;
      tool: string | null;
      input: Record<string, unknown>;
    };

export interface AgentRuntimeStore {
  startConversation(input: {
    agentId: string;
    title: string;
    missionId: string | null;
  }): Promise<string>;
  recordMessage(input: {
    conversationId: string;
    sender: "user" | "agent";
    agentId?: string | undefined;
    content: string;
    metadata?: Record<string, unknown>;
    attachments?: AttachmentRef[];
    replyTo?: string | undefined;
  }): Promise<string>;
  loadAttachment(fileId: string): Promise<RuntimeAttachment | null>;
  publishDeliverable(input: {
    agentId: string;
    missionId: string;
    title: string;
    summary: string;
    content: string;
  }): Promise<string>;
  setGeneratedTitle(conversationId: string, title: string): Promise<boolean>;
  listMessages(conversationId: string, limit: number): Promise<RuntimeMessage[]>;
  getMission(id: string): Promise<RuntimeMission | null>;
  recordUsage(input: {
    agentId: string;
    missionId: string | null;
    provider: string;
    model: string;
    operation?: string | undefined;
    inputTokens: number;
    outputTokens: number;
    latencyMs: number;
    succeeded: boolean;
    errorCode?: string;
  }): Promise<void>;
  recordEvent(input: {
    agentId: string;
    action: string;
    outcome: Outcome;
    entityType?: string;
    entityId?: string;
    missionId?: string | null;
    capability?: string;
    details?: Record<string, unknown>;
  }): Promise<void>;
  getGrants(
    agentId: string,
  ): Promise<
    { capability: string; authorizationLevel: Level; constraints: Record<string, unknown> }[]
  >;
  queryDataset(request: {
    dataset: string;
    filters: Record<string, string>;
    limit: number;
  }): Promise<Record<string, unknown>[]>;
  readFileText(
    fileId: string,
    maxChars: number,
  ): Promise<{ name: string; text: string; truncated: boolean } | null>;
  createMission(input: {
    agentId: string;
    title: string;
    description: string | null;
    priority: "low" | "normal" | "high" | "critical";
    dueAt: string | null;
  }): Promise<{ id: string; reference: string | null }>;
  requestApproval(input: {
    agentId: string;
    missionId: string | null;
    capability: string;
    level: Level;
    title: string;
    summary: string;
    rationale: string | null;
    proposedAction: Record<string, unknown>;
    recommendation?: string | null | undefined;
    recommendedDecision?: "approve" | "reject" | "changes" | null | undefined;
    recommendationSource?: "agent" | "simulation" | undefined;
    urgency?: "critical" | "high" | "normal" | "low" | null | undefined;
  }): Promise<{ id: string }>;
  /** Exécution après approbation (P63) : réservé au moteur (clé de service). */
  claimApprovedAction(approvalId: string): Promise<ApprovedActionClaim>;
  finishApprovedAction(input: {
    approvalId: string;
    ok: boolean;
    summary: string;
    output?: unknown;
  }): Promise<void>;
  /** Journal et limites des appels d'outils (P56). */
  toolJournal(): RuntimeToolJournal;
  raiseBlocker(input: {
    agentId: string;
    missionId: string | null;
    kind: string;
    title: string;
    description: string;
    question: string;
    options: string[];
    blockMission: boolean;
  }): Promise<{
    approvalId: string;
    reference: string;
    duplicate: boolean;
    missionBlocked: boolean;
  }>;
  /** Remonte une alerte au PDG (limite : 10 nouvelles alertes par heure et par agent). */
  raiseAlert(input: {
    agentId: string;
    severity: string;
    category: string;
    title: string;
    description: string;
    missionId: string | null;
    dedupeKey: string | null;
  }): Promise<{ id: string; reference: string; created: boolean }>;
  getDecisionFeedback(
    agentId: string,
    missionId: string | null,
  ): Promise<RuntimeDecisionFeedback[]>;
  /** `embedding` : littéral pgvector « [0.1,…] » calculé par l'appelant. */
  searchKnowledge(input: {
    agentId: string | null;
    query: string;
    embedding: string;
    limit: number;
    types?: string[] | undefined;
  }): Promise<RuntimeKnowledgeHit[]>;
  postMissionExchange(input: {
    agentId: string;
    missionId: string;
    kind: string;
    toAgent: string | null;
    subject: string;
    content: string;
    replyToId: number | null;
  }): Promise<{ id: number; remaining: number }>;
  getCoordination(missionId: string, agentId: string | null): Promise<RuntimeCoordination | null>;
  // --- Hiérarchie (directeurs → sous-agents) : les règles sont portées par la base.
  listSubordinates(agentId: string): Promise<Subordinate[]>;
  delegateMission(input: {
    agentId: string;
    parentMissionId: string;
    assigneeId: string;
    title: string;
    description: string | null;
    priority: "low" | "normal" | "high" | "critical";
    dueAt: string | null;
  }): Promise<{ missionId: string; reference: string; level: number; assignee: string }>;
  submitMissionResult(input: {
    agentId: string;
    missionId: string;
    summary: string;
    result: Record<string, unknown> | null;
  }): Promise<{ missionId: string; status: string; level: number }>;
  reviewMissionResult(input: {
    agentId: string;
    missionId: string;
    decision: "approve" | "revise";
    note: string | null;
  }): Promise<{ missionId: string; status: string }>;
  missionReport(input: { agentId: string; missionId: string }): Promise<Record<string, unknown>>;
  budgetStatus(): Promise<RuntimeBudgetStatus>;
  /** Interrupteur d'urgence + quotas (P67/P68) : à appeler avant un appel au modèle ou à un outil. */
  safeguardCheck(input: {
    agentId: string;
    missionId: string | null;
    purpose: "model_call" | "tool_call";
  }): Promise<RuntimeSafeguardVerdict>;
  /** Signale un dépassement de quota constaté hors base (ex. missions actives). */
  reportQuotaViolation(input: {
    agentId: string;
    code: string;
    limit: number | null;
    current: number | null;
    missionId: string | null;
  }): Promise<void>;
  /** Réglages des contrôles de sortie (P69). */
  outputRules(): Promise<
    Array<{ rule: string; mode: "block" | "warn" | "off"; params: Record<string, unknown> }>
  >;
  recordOutputValidation(input: {
    agentId: string | null;
    missionId: string | null;
    surface: "tool_input" | "message" | "deliverable";
    subject: string;
    verdict: "warn" | "block";
    findings: unknown[];
    excerpt: string | null;
  }): Promise<void>;
}

export interface RuntimeSafeguardVerdict {
  allowed: boolean;
  code?: string;
  scope?: string;
  message?: string;
  limit?: number | null;
  current?: number | null;
}

export interface RuntimeToolJournalEntry {
  agentId: string;
  missionId: string | null;
  conversationId: string | null;
  tool: string;
  capability: string;
  effect: "read" | "write";
  input: unknown;
}

export interface RuntimeToolJournal {
  begin(
    entry: RuntimeToolJournalEntry & { mode: "dry_run" | "real" },
  ): Promise<{ allowed: true; id: number } | { allowed: false; id: number | null; reason: string }>;
  finish(
    id: number,
    result: {
      status: "ok" | "error" | "denied" | "pending_approval" | "simulated" | "simulation_failed";
      summary: string;
      error?: string | undefined;
      durationMs: number;
      approvalId?: string | undefined;
    },
  ): Promise<void>;
  denied(
    entry: RuntimeToolJournalEntry & { status: "denied" | "error"; message: string },
  ): Promise<void>;
}

export interface RuntimeDecisionFeedback {
  reference: string;
  title: string;
  status: string;
  escalation: boolean;
  question: string | null;
  comment: string | null;
  decidedAt: string;
}

export interface RuntimeKnowledgeHit {
  id: number;
  sourceType: string;
  sourceId: string;
  title: string;
  content: string;
  score: number;
}

export interface RuntimeCoordination {
  limits: Record<string, number>;
  team: {
    agentId: string;
    name: string;
    title: string;
    role: "lead" | "contributor" | "reviewer";
    sent: number;
  }[];
  total: number;
  exchanges: {
    id: number;
    kind: string;
    subject: string;
    content: string;
    depth: number;
    replyToId: number | null;
    createdAt: string;
    from: { id: string; name: string };
    to: { id: string; name: string } | null;
  }[];
}

export interface RuntimeBudgetStatus {
  monthStart: string;
  budgetUsd: number;
  spentUsd: number;
  percent: number | null;
  alertPercent: number;
  hardStop: boolean;
  warning: boolean;
  exceeded: boolean;
}

type UntypedRpc = {
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
};

/** Appel RPC non typé : les fonctions P56–P60 sont absentes des types générés tant qu'on ne les régénère pas. */
export async function callRpc<T>(
  client: TypedSupabaseClient,
  fn: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const result = await (client as unknown as UntypedRpc).rpc(fn, args);
  return unwrap(result as never) as T;
}

const TEXT_MIME = /^(text\/|application\/(json|xml|x-ndjson|csv))/;
const MAX_ATTACHMENT_BYTES = 8_000_000;
const MAX_ATTACHMENT_CHARS = 20_000;

function mimeKind(mimeType: string): "image" | "document" | null {
  if (/^image\/(png|jpeg|gif|webp)$/.test(mimeType)) return "image";
  if (mimeType === "application/pdf") return "document";
  return null;
}

/** Relit les pièces jointes stockées en JSON en ignorant tout ce qui n'a pas la bonne forme. */
export function parseAttachments(value: unknown): AttachmentRef[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): AttachmentRef[] => {
    if (typeof item !== "object" || item === null) return [];
    const { fileId, name, mimeType, sizeBytes } = item as Record<string, unknown>;
    return typeof fileId === "string" &&
      typeof name === "string" &&
      typeof mimeType === "string" &&
      typeof sizeBytes === "number"
      ? [{ fileId, name, mimeType, sizeBytes }]
      : [];
  });
}
const MAX_READABLE_BYTES = 2_000_000;
const level = (value: number): Level => (value === 1 || value === 3 ? value : 2);

export function createAgentRuntimeStore(client: TypedSupabaseClient): AgentRuntimeStore {
  return {
    async startConversation({ agentId, title, missionId }) {
      const id = unwrap(
        await client.rpc("agent_start_conversation", {
          p_agent_id: agentId,
          p_title: title,
          ...(missionId ? { p_mission_id: missionId } : {}),
        }),
      );
      return id as string;
    },

    async recordMessage({
      conversationId,
      sender,
      agentId,
      content,
      metadata,
      attachments,
      replyTo,
    }) {
      const id = unwrap(
        await client.rpc("agent_record_message", {
          p_conversation_id: conversationId,
          p_sender: sender,
          p_content: content,
          p_metadata: (metadata ?? {}) as Json,
          p_attachments: (attachments ?? []) as unknown as Json,
          ...(agentId ? { p_agent_id: agentId } : {}),
          ...(replyTo ? { p_reply_to: replyTo } : {}),
        }),
      );
      return id as string;
    },

    async loadAttachment(fileId) {
      const row = unwrap(
        await client
          .from("files")
          .select("id, original_name, mime_type, size_bytes, storage_path")
          .eq("id", fileId)
          .maybeSingle(),
      );
      if (!row) return null;
      const ref: AttachmentRef = {
        fileId: row.id,
        name: row.original_name,
        mimeType: row.mime_type,
        sizeBytes: row.size_bytes,
      };
      if (row.size_bytes > MAX_ATTACHMENT_BYTES) return { kind: "unsupported", ref };
      const binaryKind = mimeKind(row.mime_type);
      if (!binaryKind && !TEXT_MIME.test(row.mime_type)) return { kind: "unsupported", ref };
      const { data, error } = await client.storage.from("files").download(row.storage_path);
      if (error || !data) return null;
      if (binaryKind) {
        const bytes = Buffer.from(await data.arrayBuffer());
        return {
          kind: "binary",
          ref,
          attachment: {
            kind: binaryKind,
            mimeType: row.mime_type,
            name: row.original_name,
            data: bytes.toString("base64"),
          },
        };
      }
      const text = await data.text();
      return {
        kind: "text",
        ref,
        text: text.slice(0, MAX_ATTACHMENT_CHARS),
        truncated: text.length > MAX_ATTACHMENT_CHARS,
      };
    },

    async publishDeliverable(input) {
      const id = unwrap(
        await client.rpc("agent_publish_deliverable", {
          p_agent_id: input.agentId,
          p_mission_id: input.missionId,
          p_title: input.title,
          p_summary: input.summary,
          p_content: input.content,
        }),
      );
      return id as string;
    },

    async setGeneratedTitle(conversationId, title) {
      const applied = unwrap(
        await client.rpc("conversation_set_generated_title", {
          p_id: conversationId,
          p_title: title,
        }),
      );
      return applied === true;
    },

    async listMessages(conversationId, limit) {
      const rows = unwrap(
        await client
          .from("messages")
          .select(
            "id, sender_type, sender_agent_id, content, created_at, attachments, agents:sender_agent_id(display_name)",
          )
          .eq("conversation_id", conversationId)
          .is("superseded_at", null)
          .order("created_at", { ascending: false })
          .limit(limit),
      );
      return (rows ?? [])
        .map((row) => ({
          id: row.id,
          senderType: row.sender_type,
          senderAgentId: row.sender_agent_id,
          senderName: row.agents?.display_name ?? null,
          content: row.content,
          createdAt: new Date(row.created_at).toISOString(),
          attachments: parseAttachments(row.attachments),
        }))
        .reverse();
    },

    async getMission(id) {
      const row = unwrap(
        await client
          .from("missions")
          .select("id, reference, title, description, status, priority, progress, due_at")
          .eq("id", id)
          .maybeSingle(),
      );
      return row
        ? {
            id: row.id,
            reference: row.reference,
            title: row.title,
            description: row.description,
            status: row.status,
            priority: row.priority,
            progress: row.progress,
            dueAt: row.due_at ? new Date(row.due_at).toISOString() : null,
          }
        : null;
    },

    async recordUsage(input) {
      await callRpc(client, "ai_record_usage", {
        p_agent_id: input.agentId,
        p_mission_id: input.missionId,
        p_provider: input.provider,
        p_model: input.model,
        p_operation: input.operation ?? "agent_invocation",
        p_input_tokens: input.inputTokens,
        p_output_tokens: input.outputTokens,
        p_latency_ms: input.latencyMs,
        p_succeeded: input.succeeded,
        p_error_code: input.errorCode ?? null,
        p_cost_usd: null,
      });
    },

    async recordEvent(input) {
      unwrap(
        await client.rpc("agent_record_event", {
          p_agent_id: input.agentId,
          p_action: input.action,
          p_outcome: input.outcome,
          ...(input.entityType ? { p_entity_type: input.entityType } : {}),
          ...(input.entityId ? { p_entity_id: input.entityId } : {}),
          ...(input.missionId ? { p_mission_id: input.missionId } : {}),
          ...(input.capability ? { p_capability: input.capability } : {}),
          p_details: (input.details ?? {}) as Json,
        }),
      );
    },

    async getGrants(agentId) {
      const rows = unwrap(
        await client
          .from("agent_permissions")
          .select("authorization_level, constraints, expires_at, capabilities(slug, is_enabled)")
          .eq("agent_id", agentId)
          .is("revoked_at", null),
      );
      const now = Date.now();
      return (rows ?? []).flatMap((row) =>
        row.capabilities &&
        row.capabilities.is_enabled &&
        (!row.expires_at || Date.parse(row.expires_at) > now)
          ? [
              {
                capability: row.capabilities.slug,
                authorizationLevel: level(row.authorization_level),
                constraints:
                  row.constraints !== null &&
                  typeof row.constraints === "object" &&
                  !Array.isArray(row.constraints)
                    ? (row.constraints as Record<string, unknown>)
                    : {},
              },
            ]
          : [],
      );
    },

    async queryDataset({ dataset, filters, limit }) {
      const config = QUERYABLE_DATASETS[dataset as DatasetName];
      if (!config) throw new DatabaseError({ message: `Jeu de données inconnu : ${dataset}.` });
      // Les noms de table et de colonnes viennent de la liste blanche ci-dessus, jamais du modèle.
      const loose = client as unknown as {
        from(table: string): {
          select(columns: string): {
            eq(column: string, value: unknown): unknown;
            order(column: string, options: { ascending: boolean }): unknown;
          };
        };
      };
      type Query = {
        eq(column: string, value: unknown): Query;
        order(column: string, options: { ascending: boolean }): Query;
        limit(
          count: number,
        ): PromiseLike<{ data: Record<string, unknown>[] | null; error: unknown }>;
      };
      let query = loose.from(config.table).select(config.columns) as unknown as Query;
      for (const [column, value] of Object.entries(filters)) {
        query = query.eq(column, value === "true" ? true : value === "false" ? false : value);
      }
      const { data, error } = await query.order(config.orderBy, { ascending: false }).limit(limit);
      if (error) throw new DatabaseError({ message: "Lecture impossible." });
      return data ?? [];
    },

    async readFileText(fileId, maxChars) {
      const row = unwrap(
        await client
          .from("files")
          .select("original_name, mime_type, size_bytes, storage_path")
          .eq("id", fileId)
          .maybeSingle(),
      );
      if (!row || !TEXT_MIME.test(row.mime_type) || row.size_bytes > MAX_READABLE_BYTES)
        return null;
      const { data, error } = await client.storage.from("files").download(row.storage_path);
      if (error || !data) return null;
      const text = await data.text();
      return {
        name: row.original_name,
        text: text.slice(0, maxChars),
        truncated: text.length > maxChars,
      };
    },

    async createMission(input) {
      const id = unwrap(
        await client.rpc("agent_create_mission", {
          p_agent_id: input.agentId,
          p_title: input.title,
          ...(input.description ? { p_description: input.description } : {}),
          p_priority: input.priority,
          ...(input.dueAt ? { p_due_at: input.dueAt } : {}),
        }),
      ) as string;
      const mission = unwrap(
        await client.from("missions").select("reference").eq("id", id).maybeSingle(),
      );
      return { id, reference: mission?.reference ?? null };
    },

    async requestApproval(input) {
      const id = await callRpc<string>(client, "agent_request_approval", {
        p_agent_id: input.agentId,
        p_title: input.title,
        p_summary: input.summary,
        p_rationale: input.rationale ?? "",
        p_proposed_action: input.proposedAction as Json,
        p_level: input.level,
        ...(input.missionId ? { p_mission_id: input.missionId } : {}),
        p_capability: input.capability,
        ...(input.recommendation ? { p_recommendation: input.recommendation } : {}),
        ...(input.recommendedDecision ? { p_recommended_decision: input.recommendedDecision } : {}),
        ...(input.recommendationSource
          ? { p_recommendation_source: input.recommendationSource }
          : {}),
        ...(input.urgency ? { p_urgency: input.urgency } : {}),
      });
      return { id };
    },

    async claimApprovedAction(approvalId) {
      return callRpc<ApprovedActionClaim>(client, "approval_execution_claim", {
        p_id: approvalId,
      });
    },

    async finishApprovedAction({ approvalId, ok, summary, output }) {
      await callRpc(client, "approval_execution_finish", {
        p_id: approvalId,
        p_ok: ok,
        p_summary: summary.slice(0, 2000),
        p_result: (output ?? null) as Json,
      });
    },

    toolJournal() {
      const entry = (e: RuntimeToolJournalEntry) => ({
        p_agent_id: e.agentId,
        p_mission_id: e.missionId,
        p_conversation_id: e.conversationId,
        p_tool: e.tool,
        p_capability: e.capability,
        p_effect: e.effect,
      });
      return {
        async begin(e) {
          const r = await callRpc<{ allowed: boolean; id?: number; reason?: string }>(
            client,
            "tool_begin",
            { ...entry(e), p_mode: e.mode, p_input: (e.input ?? {}) as Json },
          );
          return r.allowed && typeof r.id === "number"
            ? { allowed: true as const, id: r.id }
            : { allowed: false as const, id: r.id ?? null, reason: r.reason ?? "Appel refusé." };
        },
        async finish(id, result) {
          await callRpc(client, "tool_finish", {
            p_id: id,
            p_status: result.status,
            p_summary: result.summary,
            p_error: result.error ?? null,
            p_duration_ms: Math.max(0, Math.round(result.durationMs)),
            p_approval_id: result.approvalId ?? null,
          });
        },
        async denied(e) {
          await callRpc(client, "tool_log_denied", {
            ...entry(e),
            p_input: (e.input ?? {}) as Json,
            p_status: e.status,
            p_message: e.message,
          });
        },
      };
    },

    raiseBlocker: (input) =>
      callRpc(client, "agent_raise_blocker", {
        p_agent_id: input.agentId,
        p_mission_id: input.missionId,
        p_kind: input.kind,
        p_title: input.title,
        p_description: input.description,
        p_question: input.question,
        p_options: input.options,
        p_block_mission: input.blockMission,
      }),

    raiseAlert: (input) =>
      callRpc(client, "agent_alert_raise", {
        p_agent_id: input.agentId,
        p_severity: input.severity,
        p_category: input.category,
        p_title: input.title,
        p_description: input.description,
        p_mission_id: input.missionId,
        p_dedupe_key: input.dedupeKey,
      }),

    getDecisionFeedback: (agentId, missionId) =>
      callRpc<RuntimeDecisionFeedback[]>(client, "agent_decision_feedback", {
        p_agent_id: agentId,
        p_mission_id: missionId,
      }),

    searchKnowledge: (input) =>
      callRpc<RuntimeKnowledgeHit[]>(client, "knowledge_search", {
        p_agent_id: input.agentId,
        p_query: input.query,
        p_embedding: input.embedding,
        p_limit: input.limit,
        p_types: input.types ?? null,
      }),

    async postMissionExchange(input) {
      const r = await callRpc<{ id: number; remainingForAgent: number }>(
        client,
        "agent_mission_exchange",
        {
          p_agent_id: input.agentId,
          p_mission_id: input.missionId,
          p_kind: input.kind,
          p_to_agent_id: input.toAgent,
          p_subject: input.subject,
          p_content: input.content,
          p_reply_to_id: input.replyToId,
        },
      );
      return { id: r.id, remaining: r.remainingForAgent };
    },

    getCoordination: (missionId, agentId) =>
      callRpc<RuntimeCoordination | null>(client, "mission_coordination", {
        p_mission_id: missionId,
        p_agent_id: agentId,
      }),

    listSubordinates: async (agentId) =>
      (
        await callRpc<{ items: Subordinate[] }>(client, "agent_subordinates", {
          p_agent_id: agentId,
        })
      ).items,
    delegateMission: (input) =>
      callRpc(client, "mission_delegate", {
        p_agent_id: input.agentId,
        p_parent: input.parentMissionId,
        p_assignee: input.assigneeId,
        p_title: input.title,
        p_description: input.description,
        p_priority: input.priority,
        p_due_at: input.dueAt,
      }),
    submitMissionResult: (input) =>
      callRpc(client, "mission_submit_result", {
        p_agent_id: input.agentId,
        p_mission: input.missionId,
        p_summary: input.summary,
        p_result: input.result,
      }),
    reviewMissionResult: (input) =>
      callRpc(client, "mission_review_result", {
        p_agent_id: input.agentId,
        p_mission: input.missionId,
        p_decision: input.decision,
        p_note: input.note,
      }),
    missionReport: (input) =>
      callRpc(client, "mission_report", { p_agent_id: input.agentId, p_mission: input.missionId }),

    budgetStatus: () => callRpc<RuntimeBudgetStatus>(client, "ai_budget_status"),
    safeguardCheck: (input) =>
      callRpc<RuntimeSafeguardVerdict>(client, "agent_safeguard_check", {
        p_agent_id: input.agentId,
        p_mission_id: input.missionId,
        p_purpose: input.purpose,
      }),
    reportQuotaViolation: async (input) => {
      await callRpc(client, "quota_violation_report", {
        p_agent_id: input.agentId,
        p_code: input.code,
        p_limit: input.limit,
        p_current: input.current,
        p_mission_id: input.missionId,
      });
    },
    outputRules: async () => {
      const rows = await callRpc<
        Array<{ rule: string; mode: "block" | "warn" | "off"; params: Record<string, unknown> }>
      >(client, "output_rules_get");
      return Array.isArray(rows) ? rows : [];
    },
    recordOutputValidation: async (input) => {
      await callRpc(client, "output_validation_record", {
        p_agent_id: input.agentId,
        p_mission_id: input.missionId,
        p_surface: input.surface,
        p_subject: input.subject.slice(0, 120),
        p_verdict: input.verdict,
        p_findings: input.findings,
        p_excerpt: input.excerpt,
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Modèles du PDG (personnalités et instructions personnalisées)
// ---------------------------------------------------------------------------
export interface AgentTemplateStore {
  list(kind?: "personality" | "instructions"): Promise<AgentTemplate[]>;
  create(input: AgentTemplateCreate): Promise<AgentTemplate>;
  remove(id: string): Promise<boolean>;
}

const TEMPLATE_COLUMNS = "id, kind, name, description, content";

export function createAgentTemplateStore(
  client: TypedSupabaseClient,
  userId: string,
): AgentTemplateStore {
  const toTemplate = (row: {
    id: string;
    kind: "personality" | "instructions";
    name: string;
    description: string | null;
    content: string;
  }): AgentTemplate => ({ ...row, builtin: false, behavior: null });
  return {
    async list(kind) {
      let query = client.from("agent_templates").select(TEMPLATE_COLUMNS);
      if (kind) query = query.eq("kind", kind);
      return (unwrap(await query.order("name")) ?? []).map(toTemplate);
    },
    async create(input) {
      const row = unwrap(
        await client
          .from("agent_templates")
          .insert({
            kind: input.kind,
            name: input.name,
            description: input.description ?? null,
            content: input.content,
            created_by_user_id: userId,
          })
          .select(TEMPLATE_COLUMNS)
          .single(),
      );
      if (!row) throw new DatabaseError({ message: "Modèle introuvable après création." });
      return toTemplate(row);
    },
    async remove(id) {
      const rows = unwrap(await client.from("agent_templates").delete().eq("id", id).select("id"));
      return (rows ?? []).length > 0;
    },
  };
}
