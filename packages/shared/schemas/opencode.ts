import { z } from "zod";

/**
 * Primeo Link — pont entre le Command Center et l'équipe OpenCode locale (Termux).
 * Le navigateur ne parle jamais à OpenCode : il parle à l'API, qui dépose des commandes
 * et lit l'état remonté par le connecteur sortant.
 */

export const opencodeAgentRoleSchema = z.enum(["dg", "direction", "operationnel"]);
export type OpenCodeAgentRole = z.infer<typeof opencodeAgentRoleSchema>;

export const OPENCODE_ROLE_LABELS: Record<OpenCodeAgentRole, string> = {
  dg: "Direction générale",
  direction: "Direction",
  operationnel: "Opérationnel",
};

export const opencodeMessageRoleSchema = z.enum(["user", "assistant", "system"]);
export const opencodeMessageStatusSchema = z.enum(["queued", "sent", "streaming", "done", "error"]);
export const opencodePermissionStatusSchema = z.enum([
  "pending",
  "approved",
  "rejected",
  "expired",
]);
export const opencodePermissionDecisionSchemaValue = z.enum(["once", "reject"]);
export type OpenCodePermissionDecisionValue = z.infer<typeof opencodePermissionDecisionSchemaValue>;
export const teamDecisionValueSchema = z.enum(["approved", "refused"]);
export const opencodeCommandKindSchema = z.enum([
  "prompt",
  "permission_reply",
  "interrupt",
  "sync",
  "decision_write",
]);

/** Objet JSON libre (métadonnées). */
export const opencodeJsonSchema = z.record(z.string(), z.unknown());

// ----------------------------------------------------------------------------- Connecteur
export const opencodeConnectorSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    version: z.string().nullable(),
    lastSeenAt: z.string().nullable(),
    online: z.boolean(),
    metadata: opencodeJsonSchema,
  })
  .meta({ id: "OpenCodeConnector" });
export type OpenCodeConnector = z.infer<typeof opencodeConnectorSchema>;

export const opencodeConnectorCreateSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._ -]*$/, {
      message: "Nom invalide : lettres, chiffres, espaces, points, tirets et underscores.",
    }),
});
export type OpenCodeConnectorCreate = z.infer<typeof opencodeConnectorCreateSchema>;
export const opencodeConnectorCreatedSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    token: z.string(),
  })
  .meta({ id: "OpenCodeConnectorCreated" });
export type OpenCodeConnectorCreated = z.infer<typeof opencodeConnectorCreatedSchema>;

// ----------------------------------------------------------------------------- Agents
export const opencodeAgentSchema = z
  .object({
    id: z.uuid(),
    opencodeId: z.string(),
    name: z.string(),
    displayName: z.string(),
    description: z.string().nullable(),
    role: opencodeAgentRoleSchema,
    direction: z.string().nullable(),
    mode: z.string().nullable(),
    modelProvider: z.string().nullable(),
    modelName: z.string().nullable(),
    color: z.string().nullable(),
    sortOrder: z.number().int(),
    isPrimary: z.boolean(),
    metadata: opencodeJsonSchema,
    syncedAt: z.string(),
  })
  .meta({ id: "OpenCodeAgent" });
export type OpenCodeAgent = z.infer<typeof opencodeAgentSchema>;

export const opencodeAgentListSchema = z.object({ items: z.array(opencodeAgentSchema) });
export type OpenCodeAgentList = z.infer<typeof opencodeAgentListSchema>;

// ----------------------------------------------------------------------------- Conversations
export const opencodeThreadSchema = z
  .object({
    id: z.uuid(),
    agentId: z.uuid(),
    agentOpenCodeId: z.string(),
    agentDisplayName: z.string(),
    agentRole: opencodeAgentRoleSchema,
    agentDirection: z.string().nullable(),
    title: z.string(),
    opencodeSessionId: z.string().nullable(),
    directory: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    lastMessageAt: z.string().nullable(),
  })
  .meta({ id: "OpenCodeThread" });
export type OpenCodeThread = z.infer<typeof opencodeThreadSchema>;

export const opencodeThreadListSchema = z.object({ items: z.array(opencodeThreadSchema) });

export const opencodeMessageSchema = z
  .object({
    id: z.uuid(),
    threadId: z.uuid(),
    role: opencodeMessageRoleSchema,
    content: z.string(),
    status: opencodeMessageStatusSchema,
    opencodeMessageId: z.string().nullable(),
    metadata: opencodeJsonSchema,
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: "OpenCodeMessage" });
export type OpenCodeMessage = z.infer<typeof opencodeMessageSchema>;

export const opencodePermissionRequestSchema = z
  .object({
    id: z.uuid(),
    requestId: z.string(),
    sessionId: z.string(),
    threadId: z.uuid().nullable(),
    agentOpenCodeId: z.string().nullable(),
    agentDisplayName: z.string().nullable(),
    action: z.string(),
    resources: z.array(z.string()),
    message: z.string().nullable(),
    status: opencodePermissionStatusSchema,
    createdAt: z.string(),
    decidedAt: z.string().nullable(),
  })
  .meta({ id: "OpenCodePermissionRequest" });
export type OpenCodePermissionRequest = z.infer<typeof opencodePermissionRequestSchema>;

export const opencodeThreadDetailSchema = z
  .object({
    thread: opencodeThreadSchema,
    messages: z.array(opencodeMessageSchema),
    pendingPermissions: z.array(opencodePermissionRequestSchema),
  })
  .meta({ id: "OpenCodeThreadDetail" });
export type OpenCodeThreadDetail = z.infer<typeof opencodeThreadDetailSchema>;

export const opencodeThreadCreateSchema = z.object({ agentId: z.uuid() });
export const opencodeThreadCreatedSchema = z.object({ thread: opencodeThreadSchema });

export const opencodeMessageCreateSchema = z.object({
  content: z.string().trim().min(1).max(12_000),
});
export const opencodeMessageCreatedSchema = z.object({
  thread: opencodeThreadSchema,
  message: opencodeMessageSchema,
});

// ----------------------------------------------------------------------------- Permissions
export const opencodePermissionListSchema = z.object({
  items: z.array(opencodePermissionRequestSchema),
});
export const opencodePermissionDecisionSchema = z
  .object({
    decision: opencodePermissionDecisionSchemaValue,
    message: z.string().trim().max(1000).optional(),
  })
  .meta({ id: "OpenCodePermissionDecision" });
export type OpenCodePermissionDecision = z.infer<typeof opencodePermissionDecisionSchema>;

// ----------------------------------------------------------------------------- Validations
export const teamDecisionSummarySchema = z
  .object({
    id: z.uuid(),
    decision: teamDecisionValueSchema,
    comment: z.string().nullable(),
    fileName: z.string(),
    filePath: z.string().nullable(),
    status: z.enum(["queued", "written", "error"]),
    error: z.string().nullable(),
    createdAt: z.string(),
    writtenAt: z.string().nullable(),
  })
  .meta({ id: "TeamDecisionSummary" });
export type TeamDecisionSummary = z.infer<typeof teamDecisionSummarySchema>;

export const teamRequestSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    description: z.string().nullable(),
    category: z.string().nullable(),
    priority: z.string().nullable(),
    status: z.enum(["pending", "approved", "refused"]),
    sourceFile: z.string().nullable(),
    metadata: opencodeJsonSchema,
    createdAt: z.string(),
    updatedAt: z.string(),
    latestDecision: teamDecisionSummarySchema.nullable(),
  })
  .meta({ id: "TeamRequest" });
export type TeamRequest = z.infer<typeof teamRequestSchema>;

export const teamRequestListSchema = z.object({ items: z.array(teamRequestSchema) });

export const teamRequestDecisionSchema = z
  .object({
    decision: teamDecisionValueSchema,
    comment: z.string().trim().max(4000).optional(),
  })
  .meta({ id: "TeamRequestDecision" });
export type TeamRequestDecision = z.infer<typeof teamRequestDecisionSchema>;

export const teamRequestDecisionResultSchema = z.object({
  ok: z.literal(true),
  decisionId: z.uuid(),
});

// ----------------------------------------------------------------------------- Instantané
export const opencodeSnapshotSchema = z
  .object({
    generatedAt: z.string().nullable(),
    missions: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        status: z.string().nullable(),
        updatedAt: z.string().nullable(),
      }),
    ),
    reports: z.object({
      count: z.number().int(),
      recent: z.array(
        z.object({
          title: z.string(),
          path: z.string().nullable(),
          updatedAt: z.string().nullable(),
        }),
      ),
    }),
    syntheses: z.object({
      count: z.number().int(),
      items: z.array(z.string()),
    }),
    journal: z.object({
      lines: z.number().int(),
      lastEntryAt: z.string().nullable(),
    }),
    automations: z.array(
      z.object({
        id: z.string(),
        name: z.string().nullable(),
        status: z.string().nullable(),
      }),
    ),
    mcp: z.array(
      z.object({
        name: z.string(),
        status: z.string().nullable(),
      }),
    ),
    decisions: z.object({
      count: z.number().int(),
      latest: z.string().nullable(),
    }),
  })
  .meta({ id: "OpenCodeSnapshot" });
export type OpenCodeSnapshot = z.infer<typeof opencodeSnapshotSchema>;

export const opencodeCountsSchema = z.object({
  agents: z.number().int(),
  directions: z.number().int(),
  operational: z.number().int(),
  activeThreads: z.number().int(),
  queuedCommands: z.number().int(),
  pendingPermissions: z.number().int(),
  pendingRequests: z.number().int(),
  missionsActive: z.number().int(),
  reports: z.number().int(),
  syntheses: z.number().int(),
  journalLines: z.number().int(),
  decisions: z.number().int(),
});

export const opencodeOverviewSchema = z
  .object({
    generatedAt: z.string(),
    connector: opencodeConnectorSchema.nullable(),
    counts: opencodeCountsSchema,
    snapshot: opencodeSnapshotSchema,
  })
  .meta({ id: "OpenCodeOverview" });
export type OpenCodeOverview = z.infer<typeof opencodeOverviewSchema>;

export const opencodeOkSchema = z.object({ ok: z.literal(true) });

// ----------------------------------------------------------------------------- Connecteur ↔ API
export const connectorHeartbeatSchema = z.object({
  version: z.string().trim().max(80).optional(),
  metadata: opencodeJsonSchema.optional(),
});
export const connectorHeartbeatResponseSchema = z.object({
  connectorId: z.uuid(),
  name: z.string(),
  serverTime: z.string(),
  heartbeatSeconds: z.number().int(),
  pollSeconds: z.number().int(),
  syncSeconds: z.number().int(),
});

export const connectorClaimSchema = z.object({
  limit: z.number().int().min(1).max(10).optional(),
});

export const connectorCommandSchema = z.object({
  id: z.uuid(),
  kind: opencodeCommandKindSchema,
  payload: opencodeJsonSchema,
  createdAt: z.string(),
});
export type ConnectorCommand = z.infer<typeof connectorCommandSchema>;

export const connectorClaimResponseSchema = z.object({
  commands: z.array(connectorCommandSchema),
});

export const connectorCompleteSchema = z.object({
  status: z.enum(["done", "error"]),
  result: opencodeJsonSchema.optional(),
  error: z.string().max(4000).optional(),
});

export const connectorAgentInputSchema = z.object({
  opencodeId: z.string().min(1).max(120),
  name: z.string().min(1).max(120),
  displayName: z.string().min(1).max(160),
  description: z.string().nullable().optional(),
  role: opencodeAgentRoleSchema,
  direction: z.string().nullable().optional(),
  mode: z.string().nullable().optional(),
  modelProvider: z.string().nullable().optional(),
  modelName: z.string().nullable().optional(),
  color: z.string().nullable().optional(),
  sortOrder: z.number().int().optional(),
  isPrimary: z.boolean().optional(),
  metadata: opencodeJsonSchema.optional(),
});

export const connectorAgentsSyncSchema = z.object({
  agents: z.array(connectorAgentInputSchema).max(100),
  snapshot: opencodeSnapshotSchema,
});

export const connectorRequestInputSchema = z.object({
  id: z.string().min(1).max(200),
  title: z.string().min(1).max(500),
  description: z.string().max(50_000).nullable().optional(),
  category: z.string().max(80).nullable().optional(),
  priority: z.string().max(40).nullable().optional(),
  sourceFile: z.string().max(500).nullable().optional(),
  metadata: opencodeJsonSchema.optional(),
});
export const connectorRequestsSyncSchema = z.object({
  requests: z.array(connectorRequestInputSchema).max(200),
});

export const connectorPermissionInputSchema = z.object({
  requestId: z.string().min(1).max(200),
  sessionId: z.string().min(1).max(200),
  action: z.string().min(1).max(500),
  resources: z.array(z.string()).max(50),
  message: z.string().max(2000).nullable().optional(),
  agentOpencodeId: z.string().max(120).nullable().optional(),
  metadata: opencodeJsonSchema.optional(),
});
export const connectorPermissionsSyncSchema = z.object({
  permissions: z.array(connectorPermissionInputSchema).max(100),
});

export const connectorMessageInputSchema = z.object({
  id: z.uuid().nullable().optional(),
  opencodeMessageId: z.string().max(200).nullable().optional(),
  role: opencodeMessageRoleSchema,
  content: z.string().max(200_000),
  status: opencodeMessageStatusSchema,
  metadata: opencodeJsonSchema.optional(),
});
export const connectorMessagesSchema = z.object({
  threadId: z.uuid(),
  sessionId: z.string().max(200).nullable().optional(),
  messages: z.array(connectorMessageInputSchema).min(1).max(50),
});
export const connectorMessagesResponseSchema = z.object({
  ok: z.literal(true),
  ids: z.array(z.uuid()),
});

/** Conversations déjà reliées à une session OpenCode (reprise après redémarrage du connecteur). */
export const connectorThreadListSchema = z.object({
  items: z.array(
    z.object({
      threadId: z.uuid(),
      sessionId: z.string(),
      agentOpenCodeId: z.string(),
      lastMessageAt: z.string().nullable(),
    }),
  ),
});
