// @vitest-environment jsdom
import type { ChatMessage, ConversationDetail, Participant } from "@primeo/shared";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  ConversationView,
  type ConversationActions,
} from "../../../apps/web/src/components/communication/conversation-view";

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

const actionsOf = (detail: ConversationDetail): ConversationActions => ({
  load: vi.fn(async () => ({ ok: true as const, data: detail })),
  update: vi.fn(async () => ({ ok: true as const, data: detail })),
  setParticipants: vi.fn(async () => ({ ok: true as const, data: detail.conversation })),
  upload: vi.fn(),
});

const recording = (blob = new Blob(["audio"], { type: "audio/webm" })) => {
  const cancel = vi.fn();
  return { cancel, record: vi.fn(async () => ({ stop: async () => blob, cancel })) };
};

describe("Voix — interface", () => {
  it("sans voix configurée : ni micro ni bouton « Écouter »", () => {
    render(
      <ConversationView
        detail={detailOf([user("u1", "Bonjour"), agent("a1", "Réponse")])}
        canInvoke
        directors={[alice]}
        actions={actionsOf(detailOf([]))}
      />,
    );
    expect(screen.queryByRole("button", { name: "Dicter un message vocal" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Écouter la réponse" })).toBeNull();
  });

  it("message vocal : enregistre, transcrit et remet le texte à relire dans la saisie", async () => {
    const mic = recording();
    const transcribe = vi.fn(async () => "Fais-moi le point sur la trésorerie");
    render(
      <ConversationView
        detail={detailOf([])}
        canInvoke
        directors={[alice]}
        actions={actionsOf(detailOf([]))}
        voice={{ record: mic.record, transcribe }}
      />,
    );
    const person = userEvent.setup();
    await person.click(screen.getByRole("button", { name: "Dicter un message vocal" }));
    await person.click(await screen.findByRole("button", { name: /Terminer l.enregistrement/ }));
    const box = screen.getByLabelText("Votre message") as HTMLTextAreaElement;
    await waitFor(() => expect(box.value).toBe("Fais-moi le point sur la trésorerie"));
    expect(transcribe).toHaveBeenCalledOnce();
    expect((transcribe.mock.calls[0] as unknown as [Blob])[0].type).toBe("audio/webm");
  });

  it("« Envoyer directement » : la transcription part comme message", async () => {
    const mic = recording();
    const streamer = vi.fn(async (_path: string, _body: unknown, onEvent: (e: never) => void) => {
      onEvent({ type: "done" } as never);
    });
    render(
      <ConversationView
        detail={detailOf([user("u1", "Avant"), agent("a1", "Réponse")])}
        canInvoke
        directors={[alice]}
        actions={actionsOf(detailOf([]))}
        streamer={streamer}
        voice={{ record: mic.record, transcribe: async () => "Message dicté" }}
      />,
    );
    const person = userEvent.setup();
    await person.click(screen.getByLabelText(/Envoyer directement/));
    await person.click(screen.getByRole("button", { name: "Dicter un message vocal" }));
    await person.click(await screen.findByRole("button", { name: /Terminer l.enregistrement/ }));
    await waitFor(() => expect(streamer).toHaveBeenCalled());
    expect(streamer.mock.calls[0]?.[1]).toMatchObject({ message: "Message dicté" });
  });

  it("micro refusé, transcription vide ou en échec : message clair, rien n'est envoyé", async () => {
    const person = userEvent.setup();
    const denied = vi.fn(async () => {
      throw new Error("Accès au micro refusé. Autorisez le micro dans votre navigateur.");
    });
    const { rerender } = render(
      <ConversationView
        detail={detailOf([])}
        canInvoke
        directors={[alice]}
        actions={actionsOf(detailOf([]))}
        voice={{ record: denied }}
      />,
    );
    await person.click(screen.getByRole("button", { name: "Dicter un message vocal" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Accès au micro refusé");

    const mic = recording();
    rerender(
      <ConversationView
        detail={detailOf([])}
        canInvoke
        directors={[alice]}
        actions={actionsOf(detailOf([]))}
        voice={{
          record: mic.record,
          transcribe: async () => {
            throw new Error("Le service vocal est momentanément indisponible.");
          },
        }}
      />,
    );
    await person.click(screen.getByRole("button", { name: "Dicter un message vocal" }));
    await person.click(await screen.findByRole("button", { name: /Terminer l.enregistrement/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("indisponible");
    expect((screen.getByLabelText("Votre message") as HTMLTextAreaElement).value).toBe("");
  });

  it("Écouter : lit la réponse sans Markdown, puis permet d'arrêter la lecture", async () => {
    const speak = vi.fn(async () => new Blob(["mp3"], { type: "audio/mpeg" }));
    let stopped = false;
    let finish: () => void = () => {};
    const play = vi.fn(() => ({
      done: new Promise<void>((resolve) => {
        finish = resolve;
      }),
      stop: () => {
        stopped = true;
        finish();
      },
    }));
    render(
      <ConversationView
        detail={detailOf([
          user("u1", "Q"),
          agent("a1", "## Bilan\nLe **cash** est [stable](http://x)."),
        ])}
        canInvoke
        directors={[alice]}
        actions={actionsOf(detailOf([]))}
        voice={{ speak, play }}
      />,
    );
    const person = userEvent.setup();
    await person.click(screen.getByRole("button", { name: "Écouter la réponse" }));
    expect(speak).toHaveBeenCalledWith("Bilan Le cash est stable.");
    await person.click(await screen.findByRole("button", { name: "Arrêter la lecture" }));
    expect(stopped).toBe(true);
    expect(await screen.findByRole("button", { name: "Écouter la réponse" })).toBeTruthy();
    // Aucun bouton « Écouter » sur les messages du PDG.
    expect(screen.getAllByRole("button", { name: "Écouter la réponse" })).toHaveLength(1);
  });

  it("Écouter : l'échec du service s'affiche sans casser la conversation", async () => {
    render(
      <ConversationView
        detail={detailOf([user("u1", "Q"), agent("a1", "Réponse")])}
        canInvoke
        directors={[alice]}
        actions={actionsOf(detailOf([]))}
        voice={{
          speak: async () => {
            throw new Error("Le quota du service vocal est atteint.");
          },
        }}
      />,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "Écouter la réponse" }));
    expect((await screen.findByRole("alert")).textContent).toContain("quota");
  });
});
