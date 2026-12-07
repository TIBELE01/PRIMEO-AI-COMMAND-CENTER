import type { AIEngine } from "@primeo/ai-engine";
import {
  invokeAgent,
  runConsolidation,
  runDeliverable,
  runParallelRound,
  runSequentialRound,
  titleConversation,
  toTurnResult,
  type EventSink,
  type InvocationPorts,
  type InvocationRequest,
  type RoomContext,
  type ToolRegistry,
  type ToolServices,
} from "@primeo/agent-system";
import type {
  AgentMemoryStore,
  AgentRuntimeStore,
  AgentStore,
  ConversationStore,
} from "@primeo/integrations/supabase";
import {
  AppError,
  conversationDetailSchema,
  conversationListQuerySchema,
  conversationPageSchema,
  conversationSearchQuerySchema,
  conversationSearchResultSchema,
  conversationUpdateSchema,
  conversationOrganizeSchema,
  editMessageRequestSchema,
  regenerateRequestSchema,
  consolidateRequestSchema,
  deliverableRequestSchema,
  idParamsSchema,
  participantsUpdateSchema,
  roomCreateSchema,
  roomCreatedSchema,
  roomMessageRequestSchema,
  teamMissionRequestSchema,
  invokeRequestSchema,
  type Agent,
  type AttachmentRef,
  type ChatMessage,
  type StreamEvent,
} from "@primeo/shared";
import { z } from "zod";
import type { ApiModule } from "../../core/module";
import { privateErrorResponses } from "../../core/responses";
import { openSse } from "../../core/sse";
import { createInvocationPorts } from "../agents/runtime-ports";
import type { MemoryStoreFactory } from "../agents/agent-memory.routes";
import type { AgentStoreFactory } from "../agents/agents.routes";
import type { RuntimeStoreFactory } from "../agents/agent-runtime.routes";

export type ConversationStoreFactory = (accessToken: string) => ConversationStore;

/** Durée maximale d'un flux : un tour de salle peut enchaîner plusieurs directeurs et consultations. */
const STREAM_TIMEOUT_MS = 5 * 60_000;

/** Documentation seulement : la réponse est un flux `text/event-stream` (réponse détournée). */
const eventStream = z
  .string()
  .describe(
    "Flux `text/event-stream` : un événement `data: {json}` par message (type StreamEvent).",
  );

const roomNotFound = () =>
  new AppError("not_found", "Conversation introuvable.", {
    userMessage: "Cette conversation est introuvable.",
  });

/**
 * Communication avec les directeurs : conversation directe en streaming (SSE), historique,
 * recherche, archivage, salles partagées (groupes et réunions), missions multi-directeurs,
 * synthèse et livrable commun. Voir docs/architecture/agent-collaboration.md.
 */
export const registerCommunicationRoutes: ApiModule<{
  createStore: AgentStoreFactory;
  createMemoryStore: MemoryStoreFactory;
  createRuntimeStore: RuntimeStoreFactory;
  createConversationStore: ConversationStoreFactory;
  engine: AIEngine;
  registry: ToolRegistry;
  createIntegrationServices?: (accessToken: string) => Partial<ToolServices>;
}> = (
  app,
  { requireUser, requirePermission },
  {
    createStore,
    createMemoryStore,
    createRuntimeStore,
    createConversationStore,
    engine,
    registry,
    createIntegrationServices,
  },
) => {
  const security = [{ bearerAuth: [] }];
  const tags = ["Communication"];
  const read = [requireUser, requirePermission("agents.read")];
  const invoke = [requireUser, requirePermission("agents.invoke")];

  const session = (request: { currentUser: { accessToken: string; id: string } | null }) => {
    const user = request.currentUser!;
    const store: AgentStore = createStore(user.accessToken, user.id);
    const memory: AgentMemoryStore = createMemoryStore(user.accessToken);
    const runtime: AgentRuntimeStore = createRuntimeStore(user.accessToken);
    const conversations = createConversationStore(user.accessToken);
    const ports: InvocationPorts = createInvocationPorts({
      store,
      memory,
      runtime,
      engine,
      registry,
      ...(createIntegrationServices
        ? { extraServices: createIntegrationServices(user.accessToken) }
        : {}),
    });
    return { store, runtime, conversations, ports };
  };

  /** Salle partagée : conversation ouverte + directeurs actifs présents. */
  const loadRoom = async (
    conversations: ConversationStore,
    store: AgentStore,
    id: string,
  ): Promise<RoomContext & { titleSource: string; reference: string | null }> => {
    const detail = await conversations.get(id, 1);
    if (!detail) throw roomNotFound();
    const { conversation } = detail;
    if (conversation.kind === "direct") {
      throw new AppError("validation_error", "Ce n'est pas une salle partagée.", {
        userMessage: "Cette conversation est directe : utilisez la discussion avec le directeur.",
      });
    }
    if (conversation.status === "archived") {
      throw new AppError("conflict", "Conversation archivée.", {
        userMessage: "Cette conversation est archivée : désarchivez-la pour la poursuivre.",
      });
    }
    const agents = (
      await Promise.all(
        conversation.participants.filter((p) => p.active).map((p) => store.get(p.agentId)),
      )
    ).filter((agent): agent is Agent => agent !== null && agent.status === "active");
    if (agents.length === 0) {
      throw new AppError("conflict", "Aucun directeur actif dans la salle.", {
        userMessage: "Aucun directeur actif ne participe à cette conversation.",
      });
    }
    return {
      conversationId: conversation.id,
      missionId: conversation.missionId,
      kind: conversation.kind as RoomContext["kind"],
      agents,
      titleSource: conversation.titleSource,
      reference: detail.missionReference,
    };
  };

  const roomEvent = (
    room: RoomContext & { reference: string | null },
  ): Extract<StreamEvent, { type: "room" }> => ({
    type: "room",
    conversationId: room.conversationId,
    missionId: room.missionId,
    reference: room.reference,
    agents: room.agents.map((agent) => ({ id: agent.id, name: agent.displayName })),
  });

  /** Pièces jointes d'un message : références seulement (les directeurs lisent via `read_file`). */
  const refsOf = async (
    runtime: AgentRuntimeStore,
    ids: string[] = [],
  ): Promise<AttachmentRef[]> => {
    const refs: AttachmentRef[] = [];
    for (const id of ids) {
      const loaded = await runtime.loadAttachment(id);
      if (!loaded) {
        throw new AppError("not_found", "Pièce jointe introuvable.", {
          userMessage: "Une pièce jointe est introuvable ou inaccessible.",
        });
      }
      refs.push(loaded.ref);
    }
    return refs;
  };

  /** Exécute `work` dans un flux SSE : erreur → événement `error`, toujours `done` à la fin. */
  const streamRun = async (
    reply: Parameters<typeof openSse>[0],
    work: (emit: EventSink, signal: AbortSignal) => Promise<void>,
  ): Promise<void> => {
    const stream = openSse(reply, STREAM_TIMEOUT_MS);
    const emit: EventSink = (event) => stream.send(event);
    try {
      await work(emit, stream.signal);
    } catch (error) {
      emit({
        type: "error",
        agentId: null,
        code: error instanceof AppError ? error.code : "internal_error",
        message:
          error instanceof AppError
            ? error.userMessage
            : "Une erreur est survenue. Réessayez dans un instant.",
      });
    } finally {
      emit({ type: "done" });
      stream.end();
    }
  };

  /** Titre automatique après le premier échange, sans jamais bloquer ni échouer la réponse. */
  const autoTitle = async (
    ports: InvocationPorts,
    emit: EventSink,
    input: { agent: Agent; conversationId: string; userText: string; replyText: string },
  ) => {
    const title = await titleConversation(ports, input);
    if (title) emit({ type: "title", conversationId: input.conversationId, title });
  };

  /**
   * Un tour de conversation directe : le directeur répond en streaming. `titleText` : texte du PDG
   * servant au titre automatique (seulement si la conversation vient d'être créée).
   */
  const runDirectTurn = async (
    ports: InvocationPorts,
    emit: EventSink,
    signal: AbortSignal,
    agent: Agent,
    input: { request: InvocationRequest; titleText: string },
  ) => {
    emit({ type: "turn_start", agentId: agent.id, agentName: agent.displayName });
    try {
      const outcome = await invokeAgent(ports, input.request, {
        signal,
        onEvent: (event) => {
          if (event.type === "start") {
            emit({
              type: "start",
              conversationId: event.conversationId,
              userMessageId: event.userMessageId,
            });
          } else if (event.type === "delta") {
            emit({ type: "delta", agentId: agent.id, text: event.text });
          } else if (event.type === "round") {
            emit({ type: "round", agentId: agent.id, round: event.round });
          } else if (event.type === "tool") {
            emit({ type: "tool", agentId: agent.id, report: event.report });
          }
        },
      });
      emit({ type: "turn_end", agentId: agent.id, result: toTurnResult(outcome) });
      if (outcome.conversationCreated && !outcome.skipped) {
        await autoTitle(ports, emit, {
          agent,
          conversationId: outcome.conversationId,
          userText: input.titleText,
          replyText: outcome.reply,
        });
      }
    } catch (error) {
      emit({
        type: "error",
        agentId: agent.id,
        code: error instanceof AppError ? error.code : "internal_error",
        message:
          error instanceof AppError
            ? error.userMessage
            : "Cet agent n'a pas pu répondre. Réessayez dans un instant.",
      });
    }
  };

  // ---------------------------------------------------------------------------
  // Conversation directe (streaming)
  // ---------------------------------------------------------------------------
  app.post(
    "/agents/:id/invoke/stream",
    {
      onRequest: invoke,
      schema: {
        tags,
        summary: "Converser avec un directeur (flux SSE)",
        description:
          "Même contrat que `/agents/{id}/invoke`, mais la réponse arrive au fil de l'eau : événements `start`, `turn_start`, `delta` (texte), `tool`, `turn_end` (modèle, tokens, durée), `title`, `done`. Une erreur arrive comme événement `error`.",
        security,
        params: idParamsSchema,
        body: invokeRequestSchema,
        response: { 200: eventStream, ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request, reply) => {
      const { store, ports } = session(request);
      const agent = await store.get(request.params.id);
      if (!agent) {
        throw new AppError("not_found", "Agent introuvable.", {
          userMessage: "Cet agent est introuvable.",
        });
      }
      await streamRun(reply, async (emit, signal) => {
        await runDirectTurn(ports, emit, signal, agent, {
          request: {
            agentId: agent.id,
            message: request.body.message,
            conversationId: request.body.conversationId,
            missionId: request.body.missionId,
            attachmentIds: request.body.attachmentIds,
          },
          titleText: request.body.message,
        });
      });
    },
  );

  // ---------------------------------------------------------------------------
  // Historique, recherche, archivage
  // ---------------------------------------------------------------------------
  app.get(
    "/conversations",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Historique des conversations",
        description:
          "Conversations ouvertes (ou archivées, ou toutes), de la plus récente à la plus ancienne ; filtre par type et par directeur ; pagination par curseur (`before` = `nextBefore`).",
        security,
        querystring: conversationListQuerySchema,
        response: { 200: conversationPageSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) => session(request).conversations.list(request.query),
  );

  app.get(
    "/conversations/search",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Rechercher dans l'historique",
        description:
          "Recherche plein texte (français) dans les messages et les titres. Les mots trouvés sont encadrés par « << » et « >> » dans l'extrait.",
        security,
        querystring: conversationSearchQuerySchema,
        response: { 200: conversationSearchResultSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) => ({ items: await session(request).conversations.search(request.query) }),
  );

  app.get(
    "/conversations/:id",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Reprendre une conversation",
        description:
          "Métadonnées, participants et messages (avec modèle, tokens, durée, pièces jointes).",
        security,
        params: idParamsSchema,
        response: { 200: conversationDetailSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request) => {
      const detail = await session(request).conversations.get(request.params.id);
      if (!detail) throw roomNotFound();
      return detail;
    },
  );

  app.patch(
    "/conversations/:id",
    {
      onRequest: invoke,
      schema: {
        tags,
        summary: "Renommer ou archiver une conversation",
        description:
          "Un titre choisi par le PDG est définitif : le titre automatique ne l'écrase plus. L'archivage est réversible.",
        security,
        params: idParamsSchema,
        body: conversationUpdateSchema,
        response: { 200: conversationDetailSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request) => {
      const { conversations } = session(request);
      await conversations.update(request.params.id, {
        ...(request.body.title !== undefined ? { title: request.body.title } : {}),
        ...(request.body.status !== undefined ? { status: request.body.status } : {}),
      });
      const detail = await conversations.get(request.params.id);
      if (!detail) throw roomNotFound();
      return detail;
    },
  );

  // ---------------------------------------------------------------------------
  // Salles : groupes et réunions
  // ---------------------------------------------------------------------------
  app.post(
    "/conversations/rooms",
    {
      onRequest: invoke,
      schema: {
        tags,
        summary: "Créer une conversation de groupe ou une réunion",
        description: "Réunit 2 à 12 directeurs actifs avec le PDG.",
        security,
        body: roomCreateSchema,
        response: { 201: roomCreatedSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request, reply) => {
      const { conversations } = session(request);
      const id = await conversations.createRoom(request.body);
      const conversation = await conversations.summary(id);
      if (!conversation) throw roomNotFound();
      return reply.code(201).send({ conversation });
    },
  );

  app.put(
    "/conversations/:id/participants",
    {
      onRequest: invoke,
      schema: {
        tags,
        summary: "Modifier les directeurs d'une salle",
        security,
        params: idParamsSchema,
        body: participantsUpdateSchema,
        response: { 200: roomCreatedSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request) => {
      const { conversations } = session(request);
      await conversations.setParticipants(request.params.id, request.body.agentIds);
      const conversation = await conversations.summary(request.params.id);
      if (!conversation) throw roomNotFound();
      return { conversation };
    },
  );

  /**
   * Un tour de salle : le PDG s'exprime, puis les directeurs répondent — en parallèle dans une
   * mission, à tour de rôle (avec possibilité de passer) dans un groupe ou une réunion.
   */
  const runRoomTurn = async (
    room: RoomContext & { titleSource: string },
    ports: InvocationPorts,
    emit: EventSink,
    signal: AbortSignal,
    trigger: { replyTo: string; mentions?: string[] | undefined; userText: string },
  ) => {
    // Premier directeur ayant réellement répondu : il sert à titrer la conversation.
    let firstReply: { agent: Agent; text: string } | undefined;
    const tracking: EventSink = (event) => {
      if (event.type === "turn_end" && !event.result.skipped && !firstReply) {
        const agent = room.agents.find((candidate) => candidate.id === event.agentId);
        if (agent) firstReply = { agent, text: event.result.reply };
      }
      emit(event);
    };
    if (room.kind === "mission") {
      await runParallelRound(ports, room, { replyTo: trigger.replyTo }, tracking, { signal });
    } else {
      await runSequentialRound(
        ports,
        room,
        {
          replyTo: trigger.replyTo,
          ...(trigger.mentions ? { mentions: trigger.mentions } : {}),
        },
        tracking,
        { signal },
      );
    }
    if (firstReply && room.titleSource === "fallback") {
      await autoTitle(ports, emit, {
        agent: firstReply.agent,
        conversationId: room.conversationId,
        userText: trigger.userText,
        replyText: firstReply.text,
      });
    }
  };

  app.post(
    "/conversations/:id/messages",
    {
      onRequest: invoke,
      schema: {
        tags,
        summary: "Parler dans une salle (flux SSE)",
        description:
          "Le message du PDG est enregistré, puis les directeurs répondent : tous en parallèle dans une mission, à tour de rôle dans un groupe ou une réunion (un directeur peut passer son tour ; `mentions` limite la parole aux directeurs cités). Chaque événement du flux porte l'identifiant du directeur concerné.",
        security,
        params: idParamsSchema,
        body: roomMessageRequestSchema,
        response: { 200: eventStream, ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request, reply) => {
      const { store, conversations, runtime, ports } = session(request);
      const room = await loadRoom(conversations, store, request.params.id);
      await streamRun(reply, async (emit, signal) => {
        emit(roomEvent(room));
        const attachments = await refsOf(runtime, request.body.attachmentIds);
        const userMessageId = await runtime.recordMessage({
          conversationId: room.conversationId,
          sender: "user",
          content: request.body.message,
          attachments,
        });
        emit({ type: "start", conversationId: room.conversationId, userMessageId });
        await runRoomTurn(room, ports, emit, signal, {
          replyTo: userMessageId,
          mentions: request.body.mentions,
          userText: request.body.message,
        });
      });
    },
  );

  // ---------------------------------------------------------------------------
  // Contrôle de la génération : régénérer la dernière réponse, modifier un message du PDG
  // Les messages remplacés sont conservés en base mais n'apparaissent plus (non destructif).
  // ---------------------------------------------------------------------------
  /** Conversation ouverte et son directeur (conversation directe) ou sa salle. */
  const loadRewritable = async (
    conversations: ConversationStore,
    store: AgentStore,
    id: string,
  ) => {
    const detail = await conversations.get(id);
    if (!detail) throw roomNotFound();
    if (detail.conversation.status === "archived") {
      throw new AppError("conflict", "Conversation archivée.", {
        userMessage: "Cette conversation est archivée : désarchivez-la pour la poursuivre.",
      });
    }
    if (detail.conversation.kind === "direct") {
      const participant = detail.conversation.participants.find((p) => p.active);
      const agent = participant ? await store.get(participant.agentId) : null;
      if (!agent || agent.status !== "active") {
        throw new AppError("conflict", "Directeur indisponible.", {
          userMessage: "Le directeur de cette conversation n'est plus actif.",
        });
      }
      return { detail, agent, room: null };
    }
    return { detail, agent: null, room: await loadRoom(conversations, store, id) };
  };

  const lastTurnOf = (messages: ChatMessage[]) => {
    let index = messages.length - 1;
    while (index >= 0 && messages[index]?.senderType !== "user") index -= 1;
    const user = messages[index];
    if (!user) {
      throw new AppError("validation_error", "Aucun message à régénérer.", {
        userMessage: "Il n'y a pas encore de réponse à régénérer.",
      });
    }
    return { user, firstReply: messages[index + 1] ?? null };
  };

  app.post(
    "/conversations/:id/regenerate",
    {
      onRequest: invoke,
      schema: {
        tags,
        summary: "Régénérer la dernière réponse (flux SSE)",
        description:
          "Remplace la dernière réponse (ou, dans une salle, les réponses du dernier tour) par une nouvelle génération à partir du même message du PDG. L'ancienne réponse est conservée en base mais n'apparaît plus. Même flux d'événements que l'envoi d'un message.",
        security,
        params: idParamsSchema,
        body: regenerateRequestSchema,
        response: { 200: eventStream, ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request, reply) => {
      const { store, conversations, ports } = session(request);
      const { detail, agent, room } = await loadRewritable(conversations, store, request.params.id);
      const { user, firstReply } = lastTurnOf(detail.messages);
      await streamRun(reply, async (emit, signal) => {
        if (firstReply) await conversations.rewind(detail.conversation.id, firstReply.id);
        if (agent) {
          await runDirectTurn(ports, emit, signal, agent, {
            request: {
              agentId: agent.id,
              conversationId: detail.conversation.id,
              missionId: detail.conversation.missionId ?? undefined,
              regenerate: true,
            },
            titleText: user.content,
          });
        } else if (room) {
          emit(roomEvent(room));
          emit({ type: "start", conversationId: room.conversationId, userMessageId: user.id });
          await runRoomTurn(room, ports, emit, signal, {
            replyTo: user.id,
            mentions: request.body.mentions,
            userText: user.content,
          });
        }
      });
    },
  );

  app.post(
    "/conversations/:id/edit",
    {
      onRequest: invoke,
      schema: {
        tags,
        summary: "Modifier un message du PDG et relancer (flux SSE)",
        description:
          "Remplace un message du PDG par une nouvelle formulation : ce message et tout ce qui le suit sont écartés de l'historique (conservés en base), puis les directeurs répondent à la nouvelle version.",
        security,
        params: idParamsSchema,
        body: editMessageRequestSchema,
        response: { 200: eventStream, ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request, reply) => {
      const { store, conversations, runtime, ports } = session(request);
      const { detail, agent, room } = await loadRewritable(conversations, store, request.params.id);
      await streamRun(reply, async (emit, signal) => {
        await conversations.rewind(detail.conversation.id, request.body.messageId, "user");
        if (agent) {
          await runDirectTurn(ports, emit, signal, agent, {
            request: {
              agentId: agent.id,
              message: request.body.message,
              conversationId: detail.conversation.id,
              missionId: detail.conversation.missionId ?? undefined,
              attachmentIds: request.body.attachmentIds,
            },
            titleText: request.body.message,
          });
        } else if (room) {
          emit(roomEvent(room));
          const attachments = await refsOf(runtime, request.body.attachmentIds);
          const userMessageId = await runtime.recordMessage({
            conversationId: room.conversationId,
            sender: "user",
            content: request.body.message,
            attachments,
          });
          emit({ type: "start", conversationId: room.conversationId, userMessageId });
          await runRoomTurn(room, ports, emit, signal, {
            replyTo: userMessageId,
            mentions: request.body.mentions,
            userText: request.body.message,
          });
        }
      });
    },
  );

  app.put(
    "/conversations/:id/organization",
    {
      onRequest: invoke,
      schema: {
        tags,
        summary: "Épingler ou classer une conversation",
        description:
          "Épingle / désépingle (`pinned`) et/ou range la conversation dans un dossier (`folderId`, `null` pour la sortir du dossier).",
        security,
        params: idParamsSchema,
        body: conversationOrganizeSchema,
        response: { 200: roomCreatedSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request) => {
      const { conversations } = session(request);
      await conversations.organize(request.params.id, {
        ...(request.body.pinned !== undefined ? { pinned: request.body.pinned } : {}),
        ...(request.body.folderId !== undefined ? { folderId: request.body.folderId } : {}),
      });
      const conversation = await conversations.summary(request.params.id);
      if (!conversation) throw roomNotFound();
      return { conversation };
    },
  );

  // ---------------------------------------------------------------------------
  // Mission multi-directeurs
  // ---------------------------------------------------------------------------
  app.post(
    "/missions/team",
    {
      onRequest: invoke,
      schema: {
        tags,
        summary: "Lancer une mission multi-directeurs (flux SSE)",
        description:
          "Crée la mission (affectations : un pilote et des contributeurs) et sa salle, enregistre la demande du PDG et fait répondre tous les directeurs en parallèle, chacun selon son périmètre. Le premier événement `room` donne l'identifiant de la conversation à ouvrir.",
        security,
        body: teamMissionRequestSchema,
        response: { 200: eventStream, ...privateErrorResponses(400, 404) },
      },
    },
    async (request, reply) => {
      const { store, conversations, runtime, ports } = session(request);
      const lead = request.body.leadAgentId ?? request.body.agentIds[0]!;
      const title = request.body.title?.trim() || request.body.message.slice(0, 80);
      const created = await conversations.createTeamMission({
        title,
        message: request.body.message,
        agentIds: request.body.agentIds,
        leadAgentId: lead,
        priority: request.body.priority,
      });
      const room = await loadRoom(conversations, store, created.conversationId);
      await streamRun(reply, async (emit, signal) => {
        emit(roomEvent({ ...room, reference: created.reference }));
        const attachments = await refsOf(runtime, request.body.attachmentIds);
        const userMessageId = await runtime.recordMessage({
          conversationId: room.conversationId,
          sender: "user",
          content: request.body.message,
          attachments,
        });
        emit({ type: "start", conversationId: room.conversationId, userMessageId });
        await runRoomTurn(room, ports, emit, signal, {
          replyTo: userMessageId,
          userText: request.body.message,
        });
      });
    },
  );

  // ---------------------------------------------------------------------------
  // Synthèse et livrable commun
  // ---------------------------------------------------------------------------
  const leadOf = async (
    conversations: ConversationStore,
    room: RoomContext,
    requested: string | undefined,
  ): Promise<Agent> => {
    if (requested) {
      const agent = room.agents.find((candidate) => candidate.id === requested);
      if (!agent) {
        throw new AppError("validation_error", "Ce directeur ne participe pas à la salle.", {
          userMessage: "Ce directeur ne participe pas à cette conversation.",
        });
      }
      return agent;
    }
    if (room.missionId) {
      const lead = await conversations.missionLead(room.missionId);
      const agent = lead ? room.agents.find((candidate) => candidate.id === lead) : undefined;
      if (agent) return agent;
    }
    return room.agents[0]!;
  };

  app.post(
    "/conversations/:id/consolidate",
    {
      onRequest: invoke,
      schema: {
        tags,
        summary: "Consolider les réponses des directeurs (flux SSE)",
        description:
          "Le directeur pilote (par défaut celui de la mission) rédige une synthèse : accords, divergences, recommandation, prochaines étapes.",
        security,
        params: idParamsSchema,
        body: consolidateRequestSchema,
        response: { 200: eventStream, ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request, reply) => {
      const { store, conversations, ports } = session(request);
      const room = await loadRoom(conversations, store, request.params.id);
      const lead = await leadOf(conversations, room, request.body.agentId);
      await streamRun(reply, async (emit, signal) => {
        emit(roomEvent(room));
        await runConsolidation(ports, room, lead, request.body.instruction, emit, { signal });
      });
    },
  );

  app.post(
    "/conversations/:id/deliverable",
    {
      onRequest: invoke,
      schema: {
        tags,
        summary: "Produire le livrable commun (flux SSE)",
        description:
          "Le directeur pilote rédige le livrable à partir de la discussion (et consulte ses collègues si besoin). Dans une mission, il est publié comme rapport rattaché à la mission.",
        security,
        params: idParamsSchema,
        body: deliverableRequestSchema,
        response: { 200: eventStream, ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request, reply) => {
      const { store, conversations, ports } = session(request);
      const room = await loadRoom(conversations, store, request.params.id);
      const lead = await leadOf(conversations, room, request.body.agentId);
      await streamRun(reply, async (emit, signal) => {
        emit(roomEvent(room));
        await runDeliverable(ports, room, lead, request.body.instruction, emit, { signal });
      });
    },
  );
};
