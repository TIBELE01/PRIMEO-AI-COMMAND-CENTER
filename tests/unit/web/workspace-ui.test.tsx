// @vitest-environment jsdom
import type {
  ConversationFolder,
  ConversationSummary,
  MessageSearchHit,
  MessageTemplate,
  Participant,
} from "@primeo/shared";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Composer } from "../../../apps/web/src/components/communication/composer";
import { ConversationList } from "../../../apps/web/src/components/communication/conversation-list";
import { MessageSearch } from "../../../apps/web/src/components/communication/message-search";
import { TemplatesManager } from "../../../apps/web/src/components/communication/templates-manager";
import { allTemplates } from "../../../apps/web/src/components/communication/templates";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

afterEach(cleanup);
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
const alice: Participant = {
  agentId: A,
  slug: "directeur-financier",
  displayName: "Alice Finance",
  title: "Directeur financier",
  departmentName: "Finance",
  active: true,
};

const hit = (over: Partial<MessageSearchHit> = {}): MessageSearchHit => ({
  messageId: "22222222-2222-4222-8222-222222222222",
  conversationId: "33333333-3333-4333-8333-333333333333",
  conversationTitle: "Budget T4",
  conversationKind: "direct",
  conversationStatus: "open",
  senderType: "agent",
  senderAgentId: A,
  senderName: "Alice Finance",
  messageKind: null,
  messageType: "decision",
  content: "Je propose de geler le budget.",
  snippet: "Je propose de geler le <<budget>>.",
  createdAt: "2027-01-01T10:00:00.000Z",
  rank: 0.4,
  ...over,
});

describe("Recherche avancée", () => {
  it("applique mot-clé, directeur, type, période et tri ; surligne ; propose l'export avec les mêmes filtres", async () => {
    const search = vi.fn(async () => ({ ok: true as const, data: { items: [hit()], total: 1 } }));
    render(<MessageSearch directors={[alice]} actions={{ search }} />);
    expect(screen.getByText("Retrouvez une information")).toBeTruthy();

    const person = userEvent.setup();
    await person.type(screen.getByLabelText("Mot-clé"), "budget");
    await person.selectOptions(screen.getByLabelText("Directeur"), A);
    await person.selectOptions(screen.getByLabelText("Type de message"), "decision");
    await person.type(screen.getByLabelText("Du"), "2027-01-01");
    await person.type(screen.getByLabelText("Au (inclus)"), "2027-01-31");
    await person.click(screen.getByRole("button", { name: "Rechercher" }));

    await waitFor(() => expect(search).toHaveBeenCalledTimes(1));
    const query = (search.mock.calls[0] as unknown as [Record<string, string | number>])[0];
    expect(query).toMatchObject({
      q: "budget",
      agentId: A,
      type: "decision",
      sort: "relevance",
      status: "all",
      limit: 20,
      offset: 0,
    });
    // « Au » est inclus : la borne envoyée est le lendemain.
    expect(new Date(String(query.to)).getTime() - new Date(String(query.from)).getTime()).toBe(
      31 * 24 * 3600 * 1000,
    );

    const results = await screen.findByRole("list", { name: "Résultats" });
    expect(within(results).getByText("budget").tagName).toBe("MARK");
    expect(within(results).getByText("Décision")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("1 résultat");
    const csv = screen.getByRole("link", { name: "Exporter en CSV" }).getAttribute("href")!;
    expect(csv.startsWith("/api/export/messages?")).toBe(true);
    const params = new URL(csv, "http://x").searchParams;
    expect(params.get("format")).toBe("csv");
    expect(params.get("q")).toBe("budget");
    expect(params.get("type")).toBe("decision");
    expect(params.get("agentId")).toBe(A);
    expect(screen.getByRole("link", { name: "Exporter en JSON" }).getAttribute("href")).toContain(
      "format=json",
    );
  });

  it("change le tri : relance la recherche en cours ; pagination par pages de 20", async () => {
    const search = vi.fn(async (_query: Record<string, unknown>) => ({
      ok: true as const,
      data: { items: [hit()], total: 45 },
    }));
    render(<MessageSearch directors={[]} actions={{ search }} />);
    const person = userEvent.setup();
    await person.type(screen.getByLabelText("Mot-clé"), "budget");
    await person.click(screen.getByRole("button", { name: "Rechercher" }));
    await screen.findByRole("list", { name: "Résultats" });

    await person.selectOptions(screen.getByLabelText("Trier par"), "oldest");
    await waitFor(() => expect(search).toHaveBeenCalledTimes(2));
    expect(search.mock.calls[1]![0]).toMatchObject({ sort: "oldest", offset: 0 });

    await person.click(screen.getByRole("button", { name: /3/ }));
    await waitFor(() => expect(search).toHaveBeenCalledTimes(3));
    expect(search.mock.calls[2]![0]).toMatchObject({ offset: 40, sort: "oldest" });
  });

  it("refuse un mot-clé trop court et une période inversée sans appeler l'API ; état vide explicite", async () => {
    const search = vi.fn(async () => ({ ok: true as const, data: { items: [], total: 0 } }));
    render(<MessageSearch directors={[]} actions={{ search }} />);
    const person = userEvent.setup();
    await person.type(screen.getByLabelText("Mot-clé"), "a");
    await person.click(screen.getByRole("button", { name: "Rechercher" }));
    expect(screen.getByText("Saisissez au moins 2 caractères.")).toBeTruthy();
    await person.clear(screen.getByLabelText("Mot-clé"));
    await person.type(screen.getByLabelText("Du"), "2027-02-01");
    await person.type(screen.getByLabelText("Au (inclus)"), "2027-01-01");
    await person.click(screen.getByRole("button", { name: "Rechercher" }));
    expect(screen.getByText(/La période est inversée/)).toBeTruthy();
    expect(search).not.toHaveBeenCalled();

    await person.clear(screen.getByLabelText("Du"));
    await person.clear(screen.getByLabelText("Au (inclus)"));
    await person.click(screen.getByRole("button", { name: "Rechercher" }));
    expect(await screen.findByText("Aucun résultat")).toBeTruthy();
  });
});

describe("Modèles de messages dans la saisie", () => {
  const personal: MessageTemplate[] = [
    {
      id: "44444444-4444-4444-8444-444444444444",
      title: "Mon point lundi",
      body: "Point du lundi.",
      category: "general",
      shortcut: "lundi",
      createdAt: "2027-01-01T00:00:00.000Z",
      updatedAt: "2027-01-01T00:00:00.000Z",
    },
  ];
  const renderComposer = (onSend = vi.fn()) => {
    render(
      <Composer
        busy={false}
        disabled={false}
        placeholder="Écrivez"
        upload={vi.fn()}
        onSend={onSend}
        onStop={vi.fn()}
        templates={allTemplates(personal)}
      />,
    );
    return onSend;
  };

  it("/hebdo propose le modèle, demande les variables, insère le texte renseigné", async () => {
    const onSend = renderComposer();
    const person = userEvent.setup();
    const box = screen.getByLabelText("Votre message");
    await person.type(box, "/heb");
    const list = screen.getByRole("list", { name: "Modèles correspondant au raccourci" });
    expect(within(list).getByText("Rapport hebdomadaire")).toBeTruthy();
    await person.keyboard("{Enter}");
    // Entrée n'envoie pas : elle ouvre le formulaire de variables.
    expect(onSend).not.toHaveBeenCalled();
    await person.type(await screen.findByLabelText("Périmètre"), "la Finance");
    await person.type(screen.getByLabelText("Semaine"), "5 janvier");
    await person.click(screen.getByRole("button", { name: "Insérer" }));
    await waitFor(() =>
      expect((box as HTMLTextAreaElement).value).toBe(
        "Prépare le rapport hebdomadaire de la Finance pour la semaine du 5 janvier : faits marquants, indicateurs clés, risques, décisions à prendre et priorités de la semaine suivante. Reste synthétique (une page).",
      ),
    );
    await person.click(screen.getByRole("button", { name: "Envoyer" }));
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("un modèle sans variable s'insère directement ; le bouton Modèles liste intégrés et personnels", async () => {
    renderComposer();
    const person = userEvent.setup();
    const box = screen.getByLabelText("Votre message") as HTMLTextAreaElement;
    await person.type(box, "/lun");
    await person.click(screen.getByRole("button", { name: /Mon point lundi/ }));
    expect(box.value).toBe("Point du lundi.");

    await person.click(screen.getByRole("button", { name: "Insérer un modèle de message" }));
    const models = await screen.findByRole("list", { name: "Modèles" });
    expect(within(models).getAllByRole("listitem").length).toBeGreaterThanOrEqual(7);
    await person.type(screen.getByLabelText("Filtrer"), "mission");
    expect(within(models).getAllByRole("listitem")).toHaveLength(1);
    await person.click(within(models).getByRole("button", { name: /Point sur une mission/ }));
    await person.type(await screen.findByLabelText("Mission"), "M-2027-000001");
    await person.click(screen.getByRole("button", { name: "Insérer" }));
    // Le texte existant est conservé : le modèle s'ajoute à la suite.
    await waitFor(() =>
      expect(box.value).toContain(
        "Point du lundi.\n\nFais-moi le point sur la mission M-2027-000001",
      ),
    );
  });

  it("un raccourci personnel l'emporte sur un modèle intégré de même raccourci", () => {
    const items = allTemplates([{ ...personal[0]!, shortcut: "hebdo", title: "Mon hebdo" }]);
    expect(items.filter((item) => item.shortcut === "hebdo")).toHaveLength(1);
    expect(items.find((item) => item.shortcut === "hebdo")!.title).toBe("Mon hebdo");
  });
});

describe("Gestion des modèles", () => {
  it("crée un modèle, duplique un modèle intégré, supprime", async () => {
    const created: MessageTemplate = {
      id: "55555555-5555-4555-8555-555555555555",
      title: "Revue RH",
      body: "Point RH {{mois}}",
      category: "general",
      shortcut: "rh",
      createdAt: "2027-01-01T00:00:00.000Z",
      updatedAt: "2027-01-01T00:00:00.000Z",
    };
    const actions = {
      create: vi.fn(async () => ({ ok: true as const, data: created })),
      update: vi.fn(),
      remove: vi.fn(async () => ({ ok: true as const, data: null })),
    };
    render(<TemplatesManager initial={[]} canWrite actions={actions} />);
    const person = userEvent.setup();
    expect(screen.getByText("Aucun modèle personnel")).toBeTruthy();
    await person.click(screen.getByRole("button", { name: "Nouveau modèle" }));
    await person.type(screen.getByLabelText("Titre"), "Revue RH");
    await person.type(screen.getByLabelText("Raccourci"), "/RH");
    await person.type(screen.getByLabelText("Message"), "Point RH {{{{mois}}");
    expect(screen.getByText("{{mois}}")).toBeTruthy();
    await person.click(screen.getByRole("button", { name: "Créer le modèle" }));
    await waitFor(() =>
      expect(actions.create).toHaveBeenCalledWith({
        title: "Revue RH",
        body: "Point RH {{mois}}",
        category: "general",
        shortcut: "rh",
      }),
    );
    expect(await screen.findByRole("list", { name: "Mes modèles" })).toBeTruthy();

    await person.click(screen.getAllByRole("button", { name: "Dupliquer" })[0]!);
    expect((screen.getByLabelText("Titre") as HTMLInputElement).value).toContain("(copie)");
    await person.click(screen.getByRole("button", { name: "Annuler" }));

    await person.click(screen.getByRole("button", { name: "Supprimer Revue RH" }));
    await waitFor(() => expect(actions.remove).toHaveBeenCalledWith(created.id));
    await waitFor(() => expect(screen.queryByRole("list", { name: "Mes modèles" })).toBeNull());
  });

  it("lecture seule : aucun bouton de modification", () => {
    render(
      <TemplatesManager
        initial={[]}
        canWrite={false}
        actions={{ create: vi.fn(), update: vi.fn(), remove: vi.fn() }}
      />,
    );
    expect(screen.queryByRole("button", { name: "Nouveau modèle" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Dupliquer" })).toBeNull();
  });
});

describe("Épinglage et dossiers", () => {
  const summary = (
    id: string,
    title: string,
    over: Partial<ConversationSummary> = {},
  ): ConversationSummary => ({
    id,
    kind: "direct",
    title,
    titleSource: "manual",
    status: "open",
    missionId: null,
    lastMessageAt: "2027-01-01T10:00:00.000Z",
    createdAt: "2027-01-01T09:00:00.000Z",
    archivedAt: null,
    pinnedAt: null,
    folderId: null,
    participants: [alice],
    ...over,
  });
  const FOLDER: ConversationFolder = {
    id: "66666666-6666-4666-8666-666666666666",
    name: "Finance Q1",
    color: "green",
    position: 0,
    conversationCount: 1,
  };
  const c1 = summary("77777777-7777-4777-8777-777777777777", "Budget annuel");
  const c2 = summary("88888888-8888-4888-8888-888888888888", "Recrutement CFO", {
    pinnedAt: "2027-01-02T00:00:00.000Z",
  });

  it("affiche les conversations épinglées en tête et permet d'épingler / désépingler", async () => {
    const list = vi.fn(async (query: { pinned?: boolean }) => ({
      ok: true as const,
      data: {
        items: query.pinned === true ? [c2] : [c1],
        nextBefore: null,
      },
    }));
    const organize = vi.fn(async (id: string) => ({ ok: true as const, data: summary(id, "x") }));
    render(
      <ConversationList
        initial={{ items: [c1], nextBefore: null }}
        pinned={[c2]}
        folders={[FOLDER]}
        canWrite
        actions={{
          list,
          search: vi.fn(),
          organize,
          listFolders: async () => ({ ok: true as const, data: [FOLDER] }),
          folders: { create: vi.fn(), update: vi.fn(), remove: vi.fn() },
        }}
      />,
    );
    const pinned = screen.getByRole("list", { name: "Épinglées" });
    expect(within(pinned).getByText("Recrutement CFO")).toBeTruthy();
    const person = userEvent.setup();
    await person.click(screen.getByRole("button", { name: "Épingler Budget annuel" }));
    await waitFor(() => expect(organize).toHaveBeenCalledWith(c1.id, { pinned: true }));
    await person.click(screen.getByRole("button", { name: "Désépingler Recrutement CFO" }));
    await waitFor(() => expect(organize).toHaveBeenCalledWith(c2.id, { pinned: false }));
  });

  it("classe dans un dossier, filtre par dossier, crée un dossier", async () => {
    const list = vi.fn(async () => ({
      ok: true as const,
      data: { items: [summary(c1.id, "Budget annuel", { folderId: FOLDER.id })], nextBefore: null },
    }));
    const organize = vi.fn(async (id: string) => ({ ok: true as const, data: summary(id, "x") }));
    const createFolder = vi.fn(async () => ({
      ok: true as const,
      data: {
        ...FOLDER,
        id: "99999999-9999-4999-8999-999999999999",
        name: "Recrutement",
        conversationCount: 0,
      },
    }));
    render(
      <ConversationList
        initial={{ items: [c1], nextBefore: null }}
        folders={[FOLDER]}
        canWrite
        actions={{
          list,
          search: vi.fn(),
          organize,
          listFolders: async () => ({ ok: true as const, data: [FOLDER] }),
          folders: { create: createFolder, update: vi.fn(), remove: vi.fn() },
        }}
      />,
    );
    const person = userEvent.setup();
    await person.selectOptions(screen.getByLabelText("Classer Budget annuel"), FOLDER.id);
    await waitFor(() => expect(organize).toHaveBeenCalledWith(c1.id, { folderId: FOLDER.id }));

    await person.click(screen.getByRole("button", { name: /Finance Q1/ }));
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ folderId: FOLDER.id })),
    );
    expect(screen.queryByRole("list", { name: "Épinglées" })).toBeNull();

    await person.click(screen.getByRole("button", { name: "Nouveau dossier" }));
    await person.type(screen.getByLabelText("Nom du dossier"), "Recrutement");
    await person.click(screen.getByRole("button", { name: "Créer" }));
    await waitFor(() =>
      expect(createFolder).toHaveBeenCalledWith({ name: "Recrutement", color: "blue" }),
    );
    expect(await screen.findByRole("button", { name: /Recrutement/ })).toBeTruthy();
  });

  it("sans droit d'écriture : ni épinglage ni création de dossier", () => {
    render(
      <ConversationList
        initial={{ items: [c1], nextBefore: null }}
        folders={[FOLDER]}
        actions={{
          list: vi.fn(),
          search: vi.fn(),
          folders: { create: vi.fn(), update: vi.fn(), remove: vi.fn() },
        }}
      />,
    );
    expect(screen.queryByRole("button", { name: /Épingler/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Nouveau dossier" })).toBeNull();
    expect(screen.getByRole("button", { name: /Finance Q1/ })).toBeTruthy();
  });
});
