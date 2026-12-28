// @primeo/integrations/supabase — accès à Supabase partagé par l'API, les workers et le frontend.
export type { Database, Enums, Json, Tables, TablesInsert, TablesUpdate } from "./database.types";
export { Constants } from "./database.types";
export { createServiceClient, createUserClient, type TypedSupabaseClient } from "./clients";
export { DatabaseError, NotFoundError } from "./errors";
export { unwrap, unwrapOne } from "./query";
export {
  createExecutiveDirectory,
  createNotificationReader,
  createNotificationWriter,
  decodeCursor,
  encodeCursor,
  InvalidCursorError,
  type ExecutiveDirectory,
  type NotificationPage,
  type NotificationReader,
  type NotificationRow,
  type NotificationWriter,
} from "./notifications";
export { createProfileStore, type ProfileStore } from "./profile";
export { createAccessStore, type AccessStore } from "./access";
export { createAppSettingsStore, type AppSettingsStore } from "./app-settings";
export {
  createFileStore,
  SIGNED_URL_SECONDS,
  type FileListFilter,
  type FileStore,
  type NewFile,
} from "./files";
export { createAgentStore, type AgentStore } from "./agents";
export {
  createAgentMemoryStore,
  estimateEntryTokens,
  type AgentMemoryStore,
  type SummaryDraft,
} from "./agent-memory";
export * from "./agent-runtime";
export { createConversationStore, type ConversationStore } from "./conversations";
export { createWorkspaceStore, type WorkspaceStore } from "./workspace";
export { createMissionStore, type MissionStore } from "./missions";
export { createMissionOperationsStore, type MissionOperationsStore } from "./mission-operations";
export {
  createJobStore,
  createToolMatrixStore,
  ENGINE_ALIVE_SECONDS,
  toJob,
  type JobStore,
  type ToolInfo,
  type ToolMatrixStore,
} from "./jobs";
export { createGovernanceStore, toApproval, type GovernanceStore } from "./governance";
export {
  createKnowledgeIndexStore,
  type KnowledgeIndexStore,
  type PendingKnowledgeSource,
} from "./knowledge";
export {
  createSafeguardsStore,
  createSecretVault,
  type SafeguardsStore,
  type SavedOutputRule,
  type SecretVault,
} from "./safeguards";
export type { RuntimeSafeguardVerdict } from "./agent-runtime";
export {
  createExecutiveJobStore,
  createExecutiveStore,
  type ExecutiveJobStore,
  type ExecutiveStore,
  type PeriodFacts,
} from "./executive";
export {
  createConnectorStore,
  createConnectorJobStore,
  type ConnectorStore,
  type ConnectorJobStore,
  type WorkflowRunBegin,
} from "./connectors";
export {
  CONNECTOR_ONLINE_MS,
  HEARTBEAT_SECONDS,
  POLL_SECONDS,
  SYNC_SECONDS,
  createOpenCodeStore,
  hashConnectorToken,
  type ConnectorIdentity,
  type OpenCodeStore,
} from "./opencode";
export {
  buildMissionBrief,
  dispatchMissionToOpenCode,
  flagStalledMissions,
  recordMissionExecutionResult,
  type MissionDispatchInput,
} from "./mission-link";
