import type { AIEngine } from "@primeo/ai-engine";
import {
  createRuntimeExtensions,
  executeApprovedAction,
  invokeAgent,
  runSequentialRound,
  type InvocationPorts,
  type RoomContext,
  type ToolRegistry,
  type ToolServices,
} from "@primeo/agent-system";
import {
  createAgentMemoryStore,
  createAgentRuntimeStore,
  createAgentStore,
  createConnectorJobStore,
  createExecutiveDirectory,
  createExecutiveJobStore,
  createJobStore,
  createKnowledgeIndexStore,
  createMissionStore,
  createNotificationWriter,
  type AgentMemoryStore,
  type AgentRuntimeStore,
  type AgentStore,
  type JobStore,
  type TypedSupabaseClient,
} from "@primeo/integrations/supabase";
import { NotificationPublisher } from "../event-manager/notification-publisher";
import { Orchestrator, type OrchestratorPorts } from "../engine/orchestrator";
import { createJobHandlers, type MeetingRoundPort } from "../jobs/handlers";
import { JobRunner, type RunnerLogger } from "../jobs/runner";
import { createBackgroundToolServices } from "./tool-services";
import {
  createIntegrationToolServices,
  createWorkflowExecutor,
  type IntegrationConfig,
} from "./integration-services";

/**
 * Assemble les ports d'invocation d'un agent à partir de ses magasins. Partagé par l'API (jeton du PDG)
 * et par le moteur de traitement (clé de service).
 */
export function createInvocationPorts(deps: {
  store: AgentStore;
  memory: AgentMemoryStore;
  runtime: AgentRuntimeStore;
  engine: AIEngine;
  registry: ToolRegistry;
  extraServices?: Partial<ToolServices>;
}): InvocationPorts {
  const { store, memory, runtime, engine, registry } = deps;
  const extensions = createRuntimeExtensions(runtime);
  return {
    getAgent: (id) => store.get(id),
    getGrants: (agentId) => runtime.getGrants(agentId),
    listMemory: (agentId) => memory.listLive(agentId),
    runtime,
    engine,
    registry,
    knowledge: extensions.knowledge,
    budget: extensions.budget,
    safeguards: extensions.safeguards,
    outputs: extensions.outputs,
    services: {
      ...extensions.services,
      queryDataset: (query) => runtime.queryDataset(query),
      readFileText: (fileId, max) => runtime.readFileText(fileId, max),
      createMission: (input) => runtime.createMission(input),
      requestApproval: (input) => runtime.requestApproval(input),
      listSubordinates: (agentId) => runtime.listSubordinates(agentId),
      delegateMission: (input) => runtime.delegateMission(input),
      submitMissionResult: (input) => runtime.submitMissionResult(input),
      reviewMissionResult: (input) => runtime.reviewMissionResult(input),
      missionReport: (input) => runtime.missionReport(input),
      saveMemory: async (agentId, input) => {
        const entry = await memory.add(agentId, input);
        return { id: entry.id };
      },
      ...deps.extraServices,
    },
  };
}

export interface JobRuntime {
  jobs: JobStore;
  orchestrator: Orchestrator;
  runner: JobRunner;
  publisher: NotificationPublisher;
}

/** Moteur complet (client de service) : file, exécuteur, orchestrateur, tâches de fond. */
export function createJobRuntime(deps: {
  client: TypedSupabaseClient;
  engine: AIEngine;
  registry: ToolRegistry;
  workerId: string;
  logger: RunnerLogger;
  concurrency?: number;
  /** Connecteurs externes (n8n, Zoho, MCP) : configuration issue de l'environnement. */
  integrations?: IntegrationConfig;
  onError?: (error: unknown, context: { title: string }) => void;
}): JobRuntime {
  const { client, engine, registry, logger } = deps;
  const jobs = createJobStore(client);
  const connectorStore = createConnectorJobStore(client);
  const publisher = new NotificationPublisher({
    writer: createNotificationWriter(client),
    directory: createExecutiveDirectory(client),
    ...(deps.onError ? { onError: deps.onError } : {}),
  });
  // Le moteur agit avec la clé de service : le rôle « service » est reconnu côté base comme le
  // dirigeant système ; le compte passé ici ne sert qu'aux lectures d'agents.
  const agentStore = createAgentStore(client, "00000000-0000-0000-0000-000000000000");
  const missions = createMissionStore(client);
  const runtimeStore = createAgentRuntimeStore(client);
  const memory = createAgentMemoryStore(client);
  const ports = createInvocationPorts({
    store: agentStore,
    memory,
    runtime: runtimeStore,
    engine,
    registry,
    extraServices: {
      ...createBackgroundToolServices({ client, publisher }),
      ...createIntegrationToolServices({
        store: connectorStore,
        config: deps.integrations ?? {},
      }),
    },
  });

  const orchestratorPorts: OrchestratorPorts = {
    listAgents: () => agentStore.list(),
    async getMission(id) {
      const mission = await missions.get(id);
      return mission
        ? {
            id: mission.id,
            reference: mission.reference,
            title: mission.title,
            description: mission.description,
            status: mission.status,
            priority: mission.priority,
            dueAt: mission.dueAt,
            level: mission.level,
            assignees: mission.assignees.map((a) => ({ agentId: a.agentId, role: a.role })),
          }
        : null;
    },
    invoke: (request, options) => invokeAgent(ports, request, options),
  };
  const orchestrator = new Orchestrator(orchestratorPorts);
  const executive = createExecutiveJobStore(client);
  // Réunions de direction : les directeurs présents parlent à tour de rôle (ou passent leur tour).
  const meetings: MeetingRoundPort = {
    async loadRoom(meetingId) {
      const meeting = await executive.getMeeting(meetingId);
      const agents = (
        await Promise.all(meeting.participants.map((p) => agentStore.get(p.agentId)))
      ).filter(
        (agent): agent is NonNullable<typeof agent> => agent !== null && agent.status === "active",
      );
      if (agents.length === 0) return null;
      const room: RoomContext = {
        conversationId: meeting.conversationId,
        missionId: null,
        kind: "meeting",
        agents,
      };
      return room;
    },
    async runRound(room, trigger, options) {
      const outcomes = await runSequentialRound(
        ports,
        room as RoomContext,
        trigger,
        () => undefined,
        options,
      );
      return {
        spoke: outcomes.filter((outcome) => !outcome.skipped).length,
        passed: outcomes.filter((outcome) => outcome.skipped).length,
      };
    },
  };
  const handlers = createJobHandlers({
    jobs,
    orchestrator,
    executive,
    meetings,
    runWorkflow: createWorkflowExecutor({
      store: connectorStore,
      config: deps.integrations ?? {},
    }),
    invokeAgent: async (request, options) => {
      const outcome = await invokeAgent(ports, request, options);
      return { reply: outcome.reply };
    },
    raiseAlert: (input) => executive.raiseAlert(input),
    publishReportNotifies: true,
    listAgents: () => agentStore.list(),
    notify: async (draft) => {
      const result = await publisher.publish(draft);
      return { recipients: result.recipients };
    },
    publishReport: async (input) => {
      const published = await executive.publishReport({
        agentId: input.agentId,
        title: input.title,
        summary: input.summary,
        content: input.content,
        type: input.reportType,
        source: "system",
      });
      return { id: published.id };
    },
    knowledge: createKnowledgeIndexStore(client),
    readDocument: async (fileId, maxChars) => runtimeStore.readFileText(fileId, maxChars),
    budgetStatus: () => runtimeStore.budgetStatus(),
    executeApproval: (approvalId) =>
      executeApprovedAction(
        {
          registry,
          getGrants: (agentId) => runtimeStore.getGrants(agentId),
          runtime: runtimeStore,
          services: ports.services,
        },
        approvalId,
      ),
  });
  const runner = new JobRunner(jobs, handlers, {
    workerId: deps.workerId,
    logger,
    ...(deps.concurrency ? { concurrency: deps.concurrency } : {}),
    onFinalFailure: async (job, error) => {
      await publisher.publish({
        type: "alert",
        severity: "warning",
        title: `Traitement en échec : ${job.title}`,
        body: error.slice(0, 500),
        linkPath: `/operations/${job.id}`,
        dedupeKey: `job-failed:${job.id}`,
      });
    },
  });
  return { jobs, orchestrator, runner, publisher };
}
