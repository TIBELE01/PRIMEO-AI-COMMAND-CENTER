import type { ChatMessage, StreamEvent } from "@primeo/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initialLiveState, reduceStream } from "@/components/communication/live-state";
import {
  parseSseChunk,
  streamRequest,
  StreamRequestError,
} from "@/components/communication/stream";
import { extractMentions } from "@/components/communication/composer";
import { latestResponses } from "@/components/communication/synthesis-panel";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const result = (reply: string, skipped = false) => ({
  messageId: skipped ? null : C,
  reply,
  model: "anthropic/claude-test",
  finishReason: "stop",
  rounds: 1,
  usage: { inputTokens: 10, outputTokens: 4 },
  durationMs: 120,
  toolCalls: [],
  skipped,
});
const sse = (event: StreamEvent) => `data: ${JSON.stringify(event)}\n\n`;

describe("parseSseChunk", () => {
  it("découpe les événements, garde le reste incomplet et ignore commentaires et blocs invalides", () => {
    const first = sse({ type: "turn_start", agentId: A, agentName: "Alice" });
    const second = sse({ type: "delta", agentId: A, text: "Bon" });
    const cut = second.slice(0, 20);
    let parsed = parseSseChunk("", `: ouvert\n\n${first}${cut}`);
    expect(parsed.events.map((e) => e.type)).toEqual(["turn_start"]);
    expect(parsed.rest).toBe(cut);
    parsed = parseSseChunk(
      parsed.rest,
      `${second.slice(20)}data: {pas du json}\n\ndata: {"type":"inconnu"}\n\n: ping\n\n`,
    );
    expect(parsed.events).toEqual([{ type: "delta", agentId: A, text: "Bon" }]);
    expect(parsed.rest).toBe("");
  });
});

describe("reduceStream", () => {
  const play = (events: StreamEvent[]) => events.reduce(reduceStream, initialLiveState());

  it("construit en parallèle la réponse de chaque directeur, avec outils et métadonnées", () => {
    const state = play([
      {
        type: "room",
        conversationId: C,
        missionId: null,
        reference: "M-1",
        agents: [
          { id: A, name: "Alice" },
          { id: B, name: "Bob" },
        ],
      },
      { type: "start", conversationId: C, userMessageId: B },
      { type: "turn_start", agentId: A, agentName: "Alice" },
      { type: "turn_start", agentId: B, agentName: "Bob" },
      { type: "delta", agentId: A, text: "La tréso" },
      { type: "delta", agentId: B, text: "Les ventes" },
      { type: "delta", agentId: A, text: "rerie va bien." },
      {
        type: "tool",
        agentId: A,
        report: { tool: "database_query", status: "ok", summary: "3 lignes" },
      },
      { type: "turn_end", agentId: A, result: result("La trésorerie va bien.") },
      { type: "turn_end", agentId: B, result: result("", true) },
      { type: "title", conversationId: C, title: "Point du jour" },
      { type: "done" },
    ]);
    expect(state.order).toEqual([A, B]);
    expect(state.turns[A]).toMatchObject({
      text: "La trésorerie va bien.",
      status: "done",
      tools: [{ tool: "database_query" }],
    });
    expect(state.turns[A]!.result?.usage).toEqual({ inputTokens: 10, outputTokens: 4 });
    expect(state.turns[B]).toMatchObject({ text: "", status: "skipped" });
    expect(state).toMatchObject({
      title: "Point du jour",
      done: true,
      reference: "M-1",
      userMessageId: B,
    });
  });

  it("une erreur d'un directeur n'efface pas les autres ; une erreur globale est conservée", () => {
    const state = play([
      { type: "turn_start", agentId: A, agentName: "Alice" },
      { type: "delta", agentId: A, text: "ok" },
      { type: "turn_start", agentId: B, agentName: "Bob" },
      { type: "error", agentId: B, code: "internal_error", message: "Bob n'a pas pu répondre." },
      { type: "error", agentId: null, code: "forbidden", message: "Refusé." },
    ]);
    expect(state.turns[B]).toMatchObject({ status: "error", error: "Bob n'a pas pu répondre." });
    expect(state.turns[A]).toMatchObject({ status: "running", text: "ok" });
    expect(state.error).toBe("Refusé.");
  });

  it("un nouveau tour de modèle (après un outil) remplace le texte intermédiaire", () => {
    const state = play([
      { type: "turn_start", agentId: A, agentName: "Alice" },
      { type: "delta", agentId: A, text: "Je consulte les données…" },
      { type: "round", agentId: A, round: 2 },
      { type: "delta", agentId: A, text: "Voici le résultat." },
    ]);
    expect(state.turns[A]!.text).toBe("Voici le résultat.");
  });

  it("consignes les consultations entre directeurs et le livrable", () => {
    const state = play([
      { type: "consult", fromAgentId: A, toAgentId: B, status: "asked", detail: "Budget ?" },
      { type: "consult", fromAgentId: A, toAgentId: B, status: "answered", detail: "120 k€" },
      { type: "deliverable", reportId: C, title: "Plan 2027" },
    ]);
    expect(state.consults.map((c) => c.status)).toEqual(["asked", "answered"]);
    expect(state.deliverable).toEqual({ reportId: C, title: "Plan 2027" });
  });
});

describe("streamRequest", () => {
  afterEach(() => vi.unstubAllGlobals());

  const bodyOf = (chunks: string[]) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    });

  it("relaie les événements au fil de l'eau, même coupés en morceaux", async () => {
    const full =
      sse({ type: "turn_start", agentId: A, agentName: "Alice" }) + sse({ type: "done" });
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(bodyOf([full.slice(0, 15), full.slice(15)]), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const seen: string[] = [];
    await streamRequest(`agents/${A}`, { message: "Bonjour" }, (event) => seen.push(event.type));
    expect(seen).toEqual(["turn_start", "done"]);
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/stream/agents/${A}`,
      expect.objectContaining({ method: "POST", body: JSON.stringify({ message: "Bonjour" }) }),
    );
  });

  it("une erreur avant l'ouverture du flux devient une erreur lisible", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ error: "forbidden", message: "Pas le droit." }, { status: 403 }),
        ),
    );
    await expect(streamRequest("missions", {}, () => undefined)).rejects.toMatchObject({
      name: "StreamRequestError",
      status: 403,
      message: "Pas le droit.",
    });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("réseau")));
    await expect(streamRequest("missions", {}, () => undefined)).rejects.toBeInstanceOf(
      StreamRequestError,
    );
  });
});

describe("composer et synthèse : fonctions pures", () => {
  it("extractMentions ne garde que les directeurs présents, sans doublon", () => {
    expect(
      extractMentions("@directeur-financier et @inconnu puis @directeur-financier @cto", [
        "directeur-financier",
        "cto",
      ]),
    ).toEqual(["directeur-financier", "cto"]);
    expect(extractMentions("mail a@b.fr", ["b"])).toEqual(["b"]);
  });

  it("latestResponses : dernière réponse ordinaire de chaque directeur après la dernière demande", () => {
    const base: Omit<ChatMessage, "id" | "senderType" | "senderAgentId" | "content" | "kind"> = {
      replyToId: null,
      attachments: [],
      model: null,
      inputTokens: null,
      outputTokens: null,
      durationMs: null,
      toolCalls: [],
      createdAt: "2027-01-01T00:00:00.000Z",
      senderName: null,
    };
    const msg = (
      id: string,
      senderType: "user" | "agent",
      senderAgentId: string | null,
      content: string,
      kind: string | null = null,
    ) => ({ ...base, id, senderType, senderAgentId, content, kind });
    const { request, replies } = latestResponses([
      msg("1", "user", null, "Ancienne demande"),
      msg("2", "agent", A, "Vieille réponse"),
      msg("3", "user", null, "Nouvelle demande"),
      msg("4", "agent", A, "Réponse A v1"),
      msg("5", "agent", B, "Réponse B"),
      msg("6", "agent", A, "Réponse A v2"),
      msg("7", "agent", B, "Question à A", "consultation"),
      msg("8", "agent", A, "Synthèse", "synthesis"),
    ]);
    expect(request?.content).toBe("Nouvelle demande");
    expect(replies.map((r) => r.content)).toEqual(["Réponse A v2", "Réponse B"]);
    expect(latestResponses([]).request).toBeNull();
  });
});
