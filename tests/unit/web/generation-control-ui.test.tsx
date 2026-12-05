// @vitest-environment jsdom
import type { ChatMessage, ConversationDetail, Participant, StreamEvent } from "@primeo/shared";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  ConversationView,
  type ConversationActions,
} from "../../../apps/web/src/components/communication/conversation-view";
import type { Streamer } from "../../../apps/web/src/components/communication/use-turn-runner";

afterEach(cleanup);
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
});

const A = "11111111-1111-4111-8111-111111111111";
const CONV = "33333333-3333-4333-8333-333333333333";
const alice: Participant = {
  agentId: A,
  slug: "directeur-financier",
  displayName: "Alice Finance",
  title: "Directeur financier",
  departmentName: "Finance",
  active: true,
};
const message = (over: Partial<ChatMessage>): ChatMessage => ({
  id: "m",
  senderType: "agent",
  senderAgentId: A,
  senderName: "Alice Finance",
  content: "",
  createdAt: "2027-01-01T10:00:00.000Z",
  replyToId: null,
  attachments: [],
  model: null,
  inputTokens: null,
  outputTokens: null,
  durationMs: null,
  toolCalls: [],
  kind: null,
  ...over,
});
const user = (id: string, content: string) =>
  message({ id, senderType: "user", senderAgentId: null, senderName: null, content });
const agent = (id: string, content: string) => message({ id, content });

const detailOf = (
  messages: ChatMessage[],
  status: "open" | "archived" = "open",
): ConversationDetail => ({
  conversation: {
    id: CONV,
    kind: "direct",
    title: "Point",
    titleSource: "manual",
    status,
    missionId: null,
    lastMessageAt: null,
    createdAt: "2027-01-01T09:00:00.000Z",
    archivedAt: null,
    pinnedAt: null,
    folderId: null,
    participants: [alice],
  },
  messages,
  missionReference: null,
});

const resultOf = (reply: string) => ({
  messageId: "x",
  reply,
  model: "m",
  finishReason: "stop",
  rounds: 1,
  usage: { inputTokens: 1, outputTokens: 1 },
  durationMs: 10,
  toolCalls: [],
  skipped: false,
});

const actionsOf = (detail: ConversationDetail): ConversationActions => ({
  load: vi.fn(async () => ({ ok: true as const, data: detail })),
  update: vi.fn(async () => ({ ok: true as const, data: detail })),
  setParticipants: vi.fn(async () => ({ ok: true as const, data: detail.conversation })),
  upload: vi.fn(),
});

const base = [
  user("u1", "Question A"),
  agent("a1", "Réponse A"),
  user("u2", "Question B"),
  agent("a2", "Réponse B"),
];

describe("Contrôle de la génération — interface", () => {
  it("régénérer : appelle la route dédiée et recharge l'historique remplacé", async () => {
    const reloaded = detailOf([...base.slice(0, 3), agent("a3", "Réponse B bis")]);
    const calls: { path: string; body: unknown }[] = [];
    const streamer: Streamer = async (path, body, onEvent) => {
      calls.push({ path, body });
      const events: StreamEvent[] = [
        { type: "turn_start", agentId: A, agentName: "Alice Finance" },
        { type: "delta", agentId: A, text: "Réponse B bis" },
        { type: "turn_end", agentId: A, result: resultOf("Réponse B bis") },
        { type: "done" },
      ];
      for (const event of events) {
        await Promise.resolve();
        onEvent(event);
      }
    };
    const actions = actionsOf(reloaded);
    render(
      <ConversationView
        detail={detailOf(base)}
        canInvoke
        directors={[alice]}
        actions={actions}
        streamer={streamer}
      />,
    );
    const person = userEvent.setup();
    await person.click(screen.getByRole("button", { name: "Régénérer la réponse" }));
    expect(calls).toEqual([{ path: `conversations/${CONV}/regenerate`, body: {} }]);
    expect(await screen.findByText("Réponse B bis")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Réponse B")).toBeNull());
    expect(actions.load).toHaveBeenCalledWith(CONV);
  });

  it("modifier : éditeur en ligne, la suite est écartée et la nouvelle version part vers la route d'édition", async () => {
    const reloaded = detailOf([
      ...base.slice(0, 2),
      user("u9", "Question B reformulée"),
      agent("a9", "Nouvelle réponse"),
    ]);
    const calls: { path: string; body: unknown }[] = [];
    const streamer: Streamer = async (path, body, onEvent) => {
      calls.push({ path, body });
      onEvent({ type: "done" });
    };
    const actions = actionsOf(reloaded);
    render(
      <ConversationView
        detail={detailOf(base)}
        canInvoke
        directors={[alice]}
        actions={actions}
        streamer={streamer}
      />,
    );
    const person = userEvent.setup();
    const edits = screen.getAllByRole("button", { name: "Modifier" });
    expect(edits).toHaveLength(2);
    await person.click(edits[1]!);
    const box = screen.getByLabelText("Nouvelle formulation");
    expect((box as HTMLTextAreaElement).value).toBe("Question B");
    await person.clear(box);
    await person.type(box, "Question B reformulée");
    await person.click(screen.getByRole("button", { name: "Envoyer la nouvelle version" }));
    expect(calls).toEqual([
      {
        path: `conversations/${CONV}/edit`,
        body: { messageId: "u2", message: "Question B reformulée" },
      },
    ]);
    expect(await screen.findByText("Nouvelle réponse")).toBeTruthy();
    expect(screen.queryByText("Réponse B")).toBeNull();
  });

  it("annuler l'édition ne change rien", async () => {
    const streamer = vi.fn();
    render(
      <ConversationView
        detail={detailOf(base)}
        canInvoke
        directors={[alice]}
        actions={actionsOf(detailOf(base))}
        streamer={streamer}
      />,
    );
    const person = userEvent.setup();
    await person.click(screen.getAllByRole("button", { name: "Modifier" })[0]!);
    await person.click(screen.getByRole("button", { name: "Annuler" }));
    expect(screen.queryByLabelText("Nouvelle formulation")).toBeNull();
    expect(streamer).not.toHaveBeenCalled();
  });

  it("arrêter en cours de génération interrompt le flux et rend la main", async () => {
    let aborted = false;
    const streamer: Streamer = (_path, _body, onEvent, signal) =>
      new Promise<void>((resolve) => {
        onEvent({ type: "turn_start", agentId: A, agentName: "Alice Finance" });
        onEvent({ type: "delta", agentId: A, text: "Début de répon" });
        signal?.addEventListener("abort", () => {
          aborted = true;
          resolve();
        });
      });
    render(
      <ConversationView
        detail={detailOf(base)}
        canInvoke
        directors={[alice]}
        actions={actionsOf(detailOf(base))}
        streamer={streamer}
      />,
    );
    const person = userEvent.setup();
    await person.click(screen.getByRole("button", { name: "Régénérer la réponse" }));
    expect(await screen.findByText(/Début de répon/)).toBeTruthy();
    // Pendant la génération : pas de régénération ni d'édition possibles.
    expect(screen.queryByRole("button", { name: "Régénérer la réponse" })).toBeNull();
    expect(screen.queryAllByRole("button", { name: "Modifier" })).toHaveLength(0);
    await person.click(screen.getByRole("button", { name: "Arrêter" }));
    await waitFor(() => expect(aborted).toBe(true));
    await waitFor(() => expect(screen.queryByTestId("live-area")).toBeNull());
    expect(screen.getByRole("button", { name: "Régénérer la réponse" })).toBeTruthy();
  });

  it("pas de régénération ni d'édition sur une conversation archivée ou sans droit d'invoquer", () => {
    const { rerender } = render(
      <ConversationView
        detail={detailOf(base, "archived")}
        canInvoke
        directors={[alice]}
        actions={actionsOf(detailOf(base))}
      />,
    );
    expect(screen.queryByRole("button", { name: "Régénérer la réponse" })).toBeNull();
    expect(screen.queryAllByRole("button", { name: "Modifier" })).toHaveLength(0);
    rerender(
      <ConversationView
        detail={detailOf(base)}
        canInvoke={false}
        directors={[alice]}
        actions={actionsOf(detailOf(base))}
      />,
    );
    expect(screen.queryByRole("button", { name: "Régénérer la réponse" })).toBeNull();
  });

  it("épingler et classer la conversation affichée", async () => {
    const detail = detailOf(base);
    const folder = {
      id: "66666666-6666-4666-8666-666666666666",
      name: "Finance Q1",
      color: "green" as const,
      position: 0,
      conversationCount: 0,
    };
    const organize = vi.fn(
      async (_id: string, change: { pinned?: boolean; folderId?: string | null }) => ({
        ok: true as const,
        data: {
          ...detail.conversation,
          pinnedAt: change.pinned ? "2027-01-02T00:00:00.000Z" : null,
          folderId: change.folderId ?? null,
        },
      }),
    );
    render(
      <ConversationView
        detail={detail}
        canInvoke
        directors={[alice]}
        folders={[folder]}
        actions={{ ...actionsOf(detail), organize }}
      />,
    );
    const person = userEvent.setup();
    await person.click(screen.getByRole("button", { name: "Épingler" }));
    await waitFor(() => expect(organize).toHaveBeenCalledWith(CONV, { pinned: true }));
    expect(await screen.findByRole("button", { name: "Désépingler" })).toBeTruthy();
    await person.selectOptions(screen.getByLabelText("Dossier de la conversation"), folder.id);
    await waitFor(() => expect(organize).toHaveBeenCalledWith(CONV, { folderId: folder.id }));
  });
});
