// @vitest-environment jsdom
import type {
  ChatMessage,
  ConversationDetail,
  Participant,
  StreamEvent,
  StoredFile,
} from "@primeo/shared";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  ConversationView,
  type ConversationActions,
} from "../../../apps/web/src/components/communication/conversation-view";
import { ConversationList } from "../../../apps/web/src/components/communication/conversation-list";
import { NewConversation } from "../../../apps/web/src/components/communication/new-conversation";
import type { Streamer } from "../../../apps/web/src/components/communication/use-turn-runner";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

afterEach(cleanup);

// jsdom ne gère pas encore l'élément <dialog> : on simule showModal() et close().
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const CONV = "33333333-3333-4333-8333-333333333333";
const MSG = "44444444-4444-4444-8444-444444444444";

const alice: Participant = {
  agentId: A,
  slug: "directeur-financier",
  displayName: "Alice Finance",
  title: "Directeur financier",
  departmentName: "Finance",
  active: true,
};
const bob: Participant = {
  agentId: B,
  slug: "directeur-commercial",
  displayName: "Bob Ventes",
  title: "Directeur commercial",
  departmentName: "Commercial",
  active: true,
};

const message = (over: Partial<ChatMessage>): ChatMessage => ({
  id: MSG,
  senderType: "agent",
  senderAgentId: A,
  senderName: "Alice Finance",
  content: "Réponse",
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

const detailOf = (
  kind: "direct" | "mission" | "meeting" | "group",
  messages: ChatMessage[],
  over: Partial<ConversationDetail["conversation"]> = {},
): ConversationDetail => ({
  conversation: {
    id: CONV,
    kind,
    title: "Point trésorerie",
    titleSource: "generated",
    status: "open",
    missionId: kind === "mission" ? "55555555-5555-4555-8555-555555555555" : null,
    lastMessageAt: null,
    createdAt: "2027-01-01T09:00:00.000Z",
    archivedAt: null,
    pinnedAt: null,
    folderId: null,
    participants: kind === "direct" ? [alice] : [alice, bob],
    ...over,
  },
  messages,
  missionReference: kind === "mission" ? "M-2027-000001" : null,
});

const result = (reply: string, skipped = false) => ({
  messageId: skipped ? null : MSG,
  reply,
  model: "anthropic/claude-test",
  finishReason: "stop",
  rounds: 1,
  usage: { inputTokens: 120, outputTokens: 30 },
  durationMs: 1500,
  toolCalls: [],
  skipped,
});

/** Flux simulé : rend la main entre chaque événement, comme un vrai réseau. */
function streamerOf(events: StreamEvent[]) {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const streamer: Streamer = async (path, body, onEvent) => {
    calls.push({ path, body: body as Record<string, unknown> });
    for (const event of events) {
      await Promise.resolve();
      onEvent(event);
    }
  };
  return { streamer, calls };
}

const upload = vi.fn(async (form: FormData) => {
  const file = form.get("file") as File;
  return {
    ok: true as const,
    data: {
      id: "66666666-6666-4666-8666-666666666666",
      name: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
    } as StoredFile,
  };
});

function actionsOf(
  detail: ConversationDetail | null,
  extra: Partial<ConversationActions> = {},
): ConversationActions {
  return {
    load: vi.fn(async () => ({ ok: true as const, data: detail! })),
    update: vi.fn(async () => ({ ok: true as const, data: detail! })),
    setParticipants: vi.fn(async () => ({ ok: true as const, data: detail!.conversation })),
    upload,
    ...extra,
  };
}

describe("Conversation directe — streaming, métadonnées, pièces jointes", () => {
  it("affiche la réponse au fil de l'eau puis l'historique avec modèle, jetons et durée", async () => {
    const stored = detailOf("direct", [
      message({
        id: "a1",
        senderType: "user",
        senderAgentId: null,
        senderName: null,
        content: "Où en est la trésorerie ?",
      }),
      message({
        id: "a2",
        content: "La trésorerie est saine.",
        model: "anthropic/claude-test",
        inputTokens: 120,
        outputTokens: 30,
        durationMs: 1500,
      }),
    ]);
    const { streamer, calls } = streamerOf([
      { type: "turn_start", agentId: A, agentName: "Alice Finance" },
      { type: "start", conversationId: CONV, userMessageId: B },
      { type: "delta", agentId: A, text: "La trésorerie " },
      { type: "delta", agentId: A, text: "est saine." },
      { type: "turn_end", agentId: A, result: result("La trésorerie est saine.") },
      { type: "done" },
    ]);
    const actions = actionsOf(stored);
    const onCreated = vi.fn();
    render(
      <ConversationView
        detail={null}
        newAgent={alice}
        canInvoke
        directors={[alice, bob]}
        actions={actions}
        streamer={streamer}
        onCreated={onCreated}
      />,
    );

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Votre message"), "Où en est la trésorerie ?{Enter}");

    expect(calls).toEqual([
      { path: `agents/${A}`, body: { message: "Où en est la trésorerie ?" } },
    ]);
    await waitFor(() => expect(actions.load).toHaveBeenCalledWith(CONV));
    expect(await screen.findByText("La trésorerie est saine.")).toBeTruthy();
    const meta = await screen.findByTestId("reply-meta");
    expect(meta.textContent).toContain("anthropic/claude-test");
    expect(meta.textContent).toContain("150 jetons");
    expect(meta.textContent).toContain("1,5 s");
    expect(onCreated).toHaveBeenCalledWith(CONV);
    // Le champ est vidé et l'état en direct effacé.
    expect((screen.getByLabelText("Votre message") as HTMLTextAreaElement).value).toBe("");
    expect(screen.queryByTestId("live-area")).toBeNull();
  });

  it("joint des fichiers : déposés dès le choix, transmis par identifiant, retirables", async () => {
    const stored = detailOf("direct", []);
    const { streamer, calls } = streamerOf([{ type: "done" }]);
    render(
      <ConversationView
        detail={stored}
        canInvoke
        directors={[alice]}
        actions={actionsOf(stored)}
        streamer={streamer}
      />,
    );
    const user = userEvent.setup();

    await user.upload(
      screen.getByLabelText("Joindre des fichiers"),
      new File(["x"], "budget.pdf", { type: "application/pdf" }),
    );
    expect(await screen.findByText(/budget\.pdf/)).toBeTruthy();
    await user.type(screen.getByLabelText("Votre message"), "Analyse ce budget{Enter}");

    expect(calls[0]!.body).toEqual({
      message: "Analyse ce budget",
      conversationId: CONV,
      attachmentIds: ["66666666-6666-4666-8666-666666666666"],
    });
    expect(screen.queryByText(/budget\.pdf/)).toBeNull();
  });

  it("Maj + Entrée passe à la ligne sans envoyer ; un message vide n'est pas envoyé", async () => {
    const stored = detailOf("direct", []);
    const { streamer, calls } = streamerOf([{ type: "done" }]);
    render(
      <ConversationView
        detail={stored}
        canInvoke
        directors={[alice]}
        actions={actionsOf(stored)}
        streamer={streamer}
      />,
    );
    const user = userEvent.setup();
    const box = screen.getByLabelText("Votre message");
    await user.type(box, "Ligne 1{Shift>}{Enter}{/Shift}Ligne 2");
    expect(calls).toHaveLength(0);
    expect((box as HTMLTextAreaElement).value).toBe("Ligne 1\nLigne 2");
    expect((screen.getByRole("button", { name: "Envoyer" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it("montre une erreur claire si le flux ne s'ouvre pas, sans perdre la conversation", async () => {
    const stored = detailOf("direct", [message({ content: "Bonjour" })]);
    const { StreamRequestError } =
      await import("../../../apps/web/src/components/communication/stream");
    const streamer: Streamer = async () => {
      throw new StreamRequestError(403, "Vous n'avez pas la permission d'effectuer cette action.");
    };
    render(
      <ConversationView
        detail={stored}
        canInvoke
        directors={[alice]}
        actions={actionsOf(stored)}
        streamer={streamer}
      />,
    );
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Votre message"), "Salut{Enter}");
    expect(
      await screen.findByText("Vous n'avez pas la permission d'effectuer cette action."),
    ).toBeTruthy();
    expect(screen.getByText("Bonjour")).toBeTruthy();
  });

  it("sans droit d'invoquer : consultation seule", () => {
    const stored = detailOf("direct", []);
    render(
      <ConversationView
        detail={stored}
        canInvoke={false}
        directors={[alice]}
        actions={actionsOf(stored)}
      />,
    );
    expect((screen.getByLabelText("Votre message") as HTMLTextAreaElement).disabled).toBe(true);
    expect(screen.getByText(/mais pas y participer/)).toBeTruthy();
  });
});

describe("Titre et archivage", () => {
  it("renomme (titre définitif) puis archive : la saisie est bloquée, le désarchivage la rouvre", async () => {
    const stored = detailOf("direct", []);
    const renamed = detailOf("direct", [], { title: "Budget 2027", titleSource: "manual" });
    const archived = detailOf("direct", [], {
      status: "archived",
      archivedAt: "2027-01-02T00:00:00.000Z",
    });
    const update = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, data: renamed })
      .mockResolvedValueOnce({ ok: true, data: archived })
      .mockResolvedValueOnce({ ok: true, data: renamed });
    render(
      <ConversationView
        detail={stored}
        canInvoke
        directors={[alice]}
        actions={actionsOf(stored, { update })}
      />,
    );
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Renommer" }));
    const field = screen.getByLabelText("Titre");
    await user.clear(field);
    await user.type(field, "Budget 2027");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(update).toHaveBeenLastCalledWith(CONV, { title: "Budget 2027" });
    expect(await screen.findByRole("heading", { name: "Budget 2027" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Archiver" }));
    expect(update).toHaveBeenLastCalledWith(CONV, { status: "archived" });
    expect(await screen.findByText(/est archivée/)).toBeTruthy();
    expect((screen.getByLabelText("Votre message") as HTMLTextAreaElement).disabled).toBe(true);

    await user.click(screen.getByRole("button", { name: "Désarchiver" }));
    expect(update).toHaveBeenLastCalledWith(CONV, { status: "open" });
    await waitFor(() =>
      expect((screen.getByLabelText("Votre message") as HTMLTextAreaElement).disabled).toBe(false),
    );
  });
});

describe("Mission multi-directeurs et groupes", () => {
  const request = message({
    id: "m1",
    senderType: "user",
    senderAgentId: null,
    senderName: null,
    content: "Quel est notre principal risque ?",
  });
  const replies = [
    message({
      id: "m2",
      senderAgentId: A,
      senderName: "Alice Finance",
      content: "Le risque est la trésorerie.",
    }),
    message({
      id: "m3",
      senderAgentId: B,
      senderName: "Bob Ventes",
      content: "Le risque est le carnet de commandes.",
    }),
  ];

  it("les directeurs répondent côte à côte, chacun avec sa réponse en direct", async () => {
    const stored = detailOf("mission", [request, ...replies]);
    // Le flux reste ouvert (porte fermée) pour observer les réponses pendant qu'elles arrivent.
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const inner = streamerOf([
      {
        type: "room",
        conversationId: CONV,
        missionId: stored.conversation.missionId,
        reference: "M-2027-000001",
        agents: [
          { id: A, name: "Alice Finance" },
          { id: B, name: "Bob Ventes" },
        ],
      },
      { type: "turn_start", agentId: A, agentName: "Alice Finance" },
      { type: "turn_start", agentId: B, agentName: "Bob Ventes" },
      { type: "delta", agentId: A, text: "Réponse A en cours" },
      { type: "delta", agentId: B, text: "Réponse B en cours" },
      {
        type: "consult",
        fromAgentId: A,
        toAgentId: B,
        status: "asked",
        detail: "Quel est le carnet ?",
      },
      { type: "turn_end", agentId: A, result: result("Réponse A finale") },
      { type: "turn_end", agentId: B, result: result("Réponse B finale") },
    ]);
    const calls = inner.calls;
    const streamer: Streamer = async (path, body, onEvent, signal) => {
      await inner.streamer(path, body, onEvent, signal);
      await gate;
      onEvent({ type: "done" });
    };
    const actions = actionsOf(stored);
    render(
      <ConversationView
        detail={stored}
        canInvoke
        directors={[alice, bob]}
        actions={actions}
        streamer={streamer}
      />,
    );
    expect(screen.getByText("M-2027-000001")).toBeTruthy();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Votre message"), "Et ensuite ?{Enter}");

    expect(calls[0]).toEqual({
      path: `conversations/${CONV}/messages`,
      body: { message: "Et ensuite ?" },
    });
    const live = await screen.findByTestId("live-area");
    await waitFor(() => expect(live.textContent).toContain("Réponse B finale"));
    expect(live.textContent).toContain("Réponse A finale");
    expect(within(live).getByTestId(`live-turn-${A}`).getAttribute("data-status")).toBe("done");
    expect(live.textContent).toContain("interroge");
    expect(live.textContent).toContain("150 jetons");
    // Pendant le flux, le bouton « Arrêter » remplace « Envoyer ».
    expect(screen.getByRole("button", { name: "Arrêter" })).toBeTruthy();
    release();
    await waitFor(() => expect(actions.load).toHaveBeenCalledWith(CONV));
    await waitFor(() => expect(screen.queryByTestId("live-area")).toBeNull());
  });

  it("la vue de synthèse compare les réponses, consolide et produit le livrable via le directeur pilote", async () => {
    const stored = detailOf("mission", [request, ...replies]);
    const { streamer, calls } = streamerOf([{ type: "done" }]);
    render(
      <ConversationView
        detail={stored}
        canInvoke
        directors={[alice, bob]}
        actions={actionsOf(stored)}
        streamer={streamer}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("tab", { name: "Synthèse" }));

    const synthesis = await screen.findByTestId("synthesis");
    expect(within(synthesis).getByText("Quel est notre principal risque ?")).toBeTruthy();
    expect(within(synthesis).getByText("Le risque est la trésorerie.")).toBeTruthy();
    expect(within(synthesis).getByText("Le risque est le carnet de commandes.")).toBeTruthy();
    expect(within(synthesis).getByText(/Réponses \(2 sur 2\)/)).toBeTruthy();

    await user.selectOptions(within(synthesis).getByLabelText("Directeur pilote"), B);
    await user.type(
      within(synthesis).getByLabelText("Précision (facultatif)"),
      "Insiste sur le cash",
    );
    await user.click(within(synthesis).getByRole("button", { name: "Consolider les réponses" }));
    expect(calls[0]).toEqual({
      path: `conversations/${CONV}/consolidate`,
      body: { agentId: B, instruction: "Insiste sur le cash" },
    });

    await waitFor(() =>
      expect(
        (
          within(screen.getByTestId("synthesis")).getByRole("button", {
            name: "Produire le livrable commun",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    );
    await user.click(
      within(screen.getByTestId("synthesis")).getByRole("button", {
        name: "Produire le livrable commun",
      }),
    );
    expect(calls[1]!.path).toBe(`conversations/${CONV}/deliverable`);
  });

  it("n'offre la consolidation qu'à partir de deux réponses", async () => {
    const stored = detailOf("mission", [request, replies[0]!]);
    render(
      <ConversationView
        detail={stored}
        canInvoke
        directors={[alice, bob]}
        actions={actionsOf(stored)}
      />,
    );
    await userEvent.setup().click(screen.getByRole("tab", { name: "Synthèse" }));
    const synthesis = await screen.findByTestId("synthesis");
    expect(within(synthesis).getByText(/Sans réponse : Bob Ventes/)).toBeTruthy();
    expect(
      (
        within(synthesis).getByRole("button", {
          name: "Consolider les réponses",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("réunion : les directeurs cités reçoivent la parole (mentions) ; synthèse et livrables apparaissent dans la discussion", async () => {
    const synthesisMessage = message({
      id: "s1",
      content: "Synthèse consolidée",
      kind: "synthesis",
    });
    const stored = detailOf("meeting", [request, synthesisMessage]);
    const { streamer, calls } = streamerOf([{ type: "done" }]);
    render(
      <ConversationView
        detail={stored}
        canInvoke
        directors={[alice, bob]}
        actions={actionsOf(stored)}
        streamer={streamer}
      />,
    );
    expect(screen.getByText("Synthèse consolidée")).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "@directeur-commercial" }));
    await user.type(screen.getByLabelText("Votre message"), "votre avis ?{Enter}");
    expect(calls[0]!.body).toEqual({
      message: "@directeur-commercial votre avis ?",
      mentions: ["directeur-commercial"],
    });
  });

  it("modifie les participants d'une salle (2 au moins)", async () => {
    const stored = detailOf("group", []);
    const setParticipants = vi.fn(async () => ({ ok: true as const, data: stored.conversation }));
    render(
      <ConversationView
        detail={stored}
        canInvoke
        directors={[alice, bob]}
        actions={actionsOf(stored, { setParticipants })}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Participants" }));
    const dialog = await screen.findByRole("dialog", { hidden: true });
    await user.click(within(dialog).getByLabelText(/Bob Ventes/));
    expect(
      (within(dialog).getByRole("button", { name: "Enregistrer" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await user.click(within(dialog).getByLabelText(/Bob Ventes/));
    await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
    expect(setParticipants).toHaveBeenCalledWith(CONV, [A, B]);
  });
});

describe("Historique et recherche", () => {
  const summary = (id: string, title: string, kind: "direct" | "mission" = "direct") => ({
    id,
    kind,
    title,
    titleSource: "generated" as const,
    status: "open" as const,
    missionId: null,
    lastMessageAt: "2027-01-01T10:00:00.000Z",
    createdAt: "2027-01-01T09:00:00.000Z",
    archivedAt: null,
    pinnedAt: null,
    folderId: null,
    participants: [alice],
  });

  it("liste, filtre par état et par type, recherche avec extrait mis en évidence, charge la suite", async () => {
    // Chaque filtre lance deux lectures : épinglées (`pinned: true`) puis le reste.
    const list = vi.fn(async (query: { pinned?: boolean; kind?: string; before?: string }) => ({
      ok: true as const,
      data: {
        items: query.pinned
          ? []
          : query.before
            ? [summary(B, "Page 2")]
            : query.kind === "mission"
              ? [summary(MSG, "Mission plan", "mission")]
              : [summary(CONV, "Archive Q3")],
        nextBefore: null,
      },
    }));
    const search = vi.fn().mockResolvedValue({
      ok: true,
      data: [
        {
          conversationId: CONV,
          title: "Budget",
          kind: "direct",
          status: "open",
          lastMessageAt: null,
          messageId: null,
          snippet: "la <<trésorerie>> est saine",
        },
      ],
    });
    render(
      <ConversationList
        initial={{ items: [summary(A, "Point du jour")], nextBefore: "2027-01-01T10:00:00.000Z" }}
        actions={{ list, search }}
      />,
    );
    const user = userEvent.setup();
    expect(screen.getByText("Point du jour")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Point du jour/ }).getAttribute("href")).toBe(
      `/communications/${A}`,
    );

    await user.selectOptions(screen.getByLabelText("État"), "archived");
    await waitFor(() => expect(list).toHaveBeenCalledWith({ status: "archived", pinned: false }));
    expect(await screen.findByText("Archive Q3")).toBeTruthy();

    await user.selectOptions(screen.getByLabelText("Type"), "mission");
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith({
        status: "archived",
        kind: "mission",
        pinned: true,
        limit: 50,
      }),
    );
    expect(await screen.findByText("Mission plan")).toBeTruthy();

    await user.type(screen.getByLabelText("Rechercher dans l'historique"), "trésorerie{Enter}");
    await waitFor(() =>
      expect(search).toHaveBeenCalledWith({ q: "trésorerie", status: "archived", kind: "mission" }),
    );
    const mark = await screen.findByText("trésorerie", { selector: "mark" });
    expect(mark).toBeTruthy();
    expect(screen.getByRole("link", { name: /Budget/ }).getAttribute("href")).toBe(
      `/communications/${CONV}`,
    );
  });

  it("charge la page suivante et affiche un état vide explicite", async () => {
    const list = vi
      .fn()
      .mockResolvedValue({ ok: true, data: { items: [summary(B, "Page 2")], nextBefore: null } });
    const { unmount } = render(
      <ConversationList
        initial={{ items: [summary(A, "Page 1")], nextBefore: "2027-01-01T10:00:00.000Z" }}
        actions={{ list, search: vi.fn() }}
      />,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "Charger plus" }));
    expect(await screen.findByText("Page 2")).toBeTruthy();
    expect(list).toHaveBeenCalledWith({
      status: "open",
      before: "2027-01-01T10:00:00.000Z",
      pinned: false,
    });
    expect(screen.queryByRole("button", { name: "Charger plus" })).toBeNull();
    unmount();
    render(
      <ConversationList
        initial={{ items: [], nextBefore: null }}
        actions={{ list, search: vi.fn() }}
      />,
    );
    expect(screen.getByText("Aucune conversation")).toBeTruthy();
  });
});

describe("Nouvelle conversation", () => {
  it("groupe : au moins deux directeurs, puis ouverture de la salle créée", async () => {
    const createRoom = vi.fn(async () => ({
      ok: true as const,
      data: detailOf("group", []).conversation,
    }));
    const onOpen = vi.fn();
    render(
      <NewConversation
        directors={[alice, bob]}
        canInvoke
        createRoom={createRoom}
        onOpen={onOpen}
        onDirect={vi.fn()}
      />,
    );
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText("Type"), "group");
    await user.click(screen.getByLabelText(/Alice Finance/));
    await user.click(screen.getByRole("button", { name: "Créer la conversation" }));
    expect(await screen.findByText("Choisissez au moins deux directeurs.")).toBeTruthy();
    expect(createRoom).not.toHaveBeenCalled();
    await user.click(screen.getByLabelText(/Bob Ventes/));
    await user.type(screen.getByLabelText("Titre (facultatif)"), "Comité de pilotage");
    await user.click(screen.getByRole("button", { name: "Créer la conversation" }));
    expect(createRoom).toHaveBeenCalledWith({
      kind: "group",
      agentIds: [A, B],
      title: "Comité de pilotage",
    });
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith(CONV));
  });

  it("directeur : un seul choix possible, ouverture de la conversation directe", async () => {
    const onDirect = vi.fn();
    render(
      <NewConversation
        directors={[alice, bob]}
        canInvoke
        createRoom={vi.fn()}
        onOpen={vi.fn()}
        onDirect={onDirect}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByLabelText(/Alice Finance/));
    await user.click(screen.getByLabelText(/Bob Ventes/));
    expect((screen.getByLabelText(/Alice Finance/) as HTMLInputElement).checked).toBe(false);
    await user.click(screen.getByRole("button", { name: "Ouvrir la conversation" }));
    expect(onDirect).toHaveBeenCalledWith(B);
  });

  it("mission : la demande part aux directeurs choisis et les réponses arrivent en direct", async () => {
    const { streamer, calls } = streamerOf([
      {
        type: "room",
        conversationId: CONV,
        missionId: MSG,
        reference: "M-2027-000002",
        agents: [
          { id: A, name: "Alice Finance" },
          { id: B, name: "Bob Ventes" },
        ],
      },
      { type: "turn_start", agentId: A, agentName: "Alice Finance" },
      { type: "delta", agentId: A, text: "Je m'en occupe." },
      { type: "turn_end", agentId: A, result: result("Je m'en occupe.") },
      { type: "done" },
    ]);
    const onOpen = vi.fn();
    render(
      <NewConversation
        directors={[alice, bob]}
        canInvoke
        createRoom={vi.fn()}
        onOpen={onOpen}
        onDirect={vi.fn()}
        streamer={streamer}
      />,
    );
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText("Type"), "mission");
    await user.click(screen.getByLabelText(/Alice Finance/));
    await user.click(screen.getByLabelText(/Bob Ventes/));
    await user.type(
      screen.getByLabelText("Demande adressée aux directeurs"),
      "Préparez le plan 2027.",
    );
    await user.selectOptions(screen.getByLabelText("Directeur pilote"), B);
    await user.selectOptions(screen.getByLabelText("Priorité"), "high");
    await user.click(screen.getByRole("button", { name: "Lancer la mission" }));

    expect(calls).toEqual([
      {
        path: "missions",
        body: {
          message: "Préparez le plan 2027.",
          agentIds: [A, B],
          leadAgentId: B,
          priority: "high",
        },
      },
    ]);
    await user.click(await screen.findByRole("button", { name: "Ouvrir la mission" }));
    expect(onOpen).toHaveBeenCalledWith(CONV);
  });
});
