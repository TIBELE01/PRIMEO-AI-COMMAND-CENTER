"use client";

import {
  CONVERSATION_KIND_LABELS,
  CONVERSATION_KINDS,
  type ConversationFolder,
  type ConversationKind,
  type ConversationOrganize,
  type ConversationPage,
  type ConversationSearchHit,
  type ConversationSummary,
} from "@primeo/shared";
import { Alert, Badge, Button, EmptyState, Select, TextField } from "@primeo/ui";
import Link from "next/link";
import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { formatRelativeTime } from "@/utils/relative-time";
import { FOLDER_DOT, FolderBar, type FolderActions } from "./conversation-folders";

export interface ListActions {
  list(query: {
    status: "open" | "archived" | "all";
    kind?: ConversationKind;
    before?: string;
    folderId?: string;
    pinned?: boolean;
    limit?: number;
  }): Promise<ActionResult<ConversationPage>>;
  /** Épingler / désépingler et classer dans un dossier. */
  organize?(id: string, change: ConversationOrganize): Promise<ActionResult<ConversationSummary>>;
  listFolders?(): Promise<ActionResult<ConversationFolder[]>>;
  folders?: FolderActions;
  search(query: {
    q: string;
    status: "open" | "archived" | "all";
    kind?: ConversationKind;
  }): Promise<ActionResult<ConversationSearchHit[]>>;
}

/** Extrait de recherche : les mots trouvés (« << » … « >> ») sont mis en évidence, sans HTML. */
export function highlightSnippet(snippet: string): ReactNode[] {
  return snippet.split(/(<<.*?>>)/g).map((part, index) =>
    part.startsWith("<<") && part.endsWith(">>") ? (
      <mark key={index} className="rounded bg-accent-soft px-0.5 text-ink">
        {part.slice(2, -2)}
      </mark>
    ) : (
      <span key={index}>{part}</span>
    ),
  );
}

function Row({
  id,
  title,
  kind,
  archived,
  at,
  people,
  extra,
  pinned,
  folder,
  controls,
}: {
  id: string;
  title: string | null;
  kind: ConversationKind;
  archived: boolean;
  at: string | null;
  people?: string;
  extra?: ReactNode;
  pinned?: boolean;
  folder?: ConversationFolder | undefined;
  controls?: ReactNode;
}) {
  return (
    <li className="flex items-center gap-2 pr-3 hover:bg-surface-muted">
      <Link
        href={`/communications/${id}`}
        className="flex min-w-0 flex-1 flex-col gap-1 px-4 py-3 focus-visible:bg-surface-muted"
      >
        <span className="flex flex-wrap items-center gap-2">
          {pinned ? (
            <span aria-label="Épinglée" title="Épinglée">
              📌
            </span>
          ) : null}
          <span className="font-medium text-ink">{title ?? "Sans titre"}</span>
          {folder ? (
            <Badge tone="neutral">
              <span
                className={`mr-1 inline-block h-2 w-2 rounded-full ${FOLDER_DOT[folder.color]}`}
                aria-hidden
              />
              {folder.name}
            </Badge>
          ) : null}
          <Badge tone={kind === "direct" ? "neutral" : "brand"}>
            {CONVERSATION_KIND_LABELS[kind]}
          </Badge>
          {archived ? <Badge tone="warning">Archivée</Badge> : null}
        </span>
        {extra ? <span className="text-sm text-muted">{extra}</span> : null}
        <span className="text-xs text-subtle">
          {[people, at ? formatRelativeTime(at) : null].filter(Boolean).join(" · ")}
        </span>
      </Link>
      {controls}
    </li>
  );
}

const peopleOf = (summary: ConversationSummary) =>
  summary.participants.map((p) => p.displayName).join(", ");

/** Historique : recherche plein texte, filtres (état, type), pagination, accès à chaque conversation. */
export function ConversationList({
  initial,
  pinned = [],
  folders: initialFolders = [],
  actions,
  canWrite = false,
}: {
  initial: ConversationPage;
  /** Conversations épinglées (accès rapide, en tête de liste). */
  pinned?: ConversationSummary[];
  folders?: ConversationFolder[];
  actions: ListActions;
  canWrite?: boolean;
}) {
  const [items, setItems] = useState<ConversationSummary[]>(initial.items);
  const [pinnedItems, setPinnedItems] = useState<ConversationSummary[]>(pinned);
  const [folders, setFolders] = useState<ConversationFolder[]>(initialFolders);
  const [folderId, setFolderId] = useState("");
  const [nextBefore, setNextBefore] = useState<string | null>(initial.nextBefore);
  const [hits, setHits] = useState<ConversationSearchHit[] | null>(null);
  const [status, setStatus] = useState<"open" | "archived" | "all">("open");
  const [kind, setKind] = useState<ConversationKind | "">("");
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const filter = (nextStatus = status, nextKind = kind) => ({
    status: nextStatus,
    ...(nextKind ? { kind: nextKind } : {}),
  });

  /** Recharge la liste : épinglées à part (sans dossier choisi), dossier choisi sinon. */
  async function fetchLists(nextStatus: typeof status, nextKind: typeof kind, nextFolder: string) {
    const base = filter(nextStatus, nextKind);
    if (nextFolder) {
      const result = await actions.list({ ...base, folderId: nextFolder });
      if (!result.ok) return setError(result.message);
      setPinnedItems([]);
      setItems(result.data.items);
      setNextBefore(result.data.nextBefore);
      return;
    }
    const [rest, top] = await Promise.all([
      actions.list({ ...base, pinned: false }),
      actions.list({ ...base, pinned: true, limit: 50 }),
    ]);
    if (!rest.ok) return setError(rest.message);
    if (!top.ok) return setError(top.message);
    setPinnedItems(top.data.items);
    setItems(rest.data.items);
    setNextBefore(rest.data.nextBefore);
  }

  function reload(nextStatus: typeof status, nextKind: typeof kind, nextFolder = folderId) {
    setError(null);
    startTransition(async () => {
      setHits(null);
      await fetchLists(nextStatus, nextKind, nextFolder);
    });
  }

  /** Épingle ou classe une conversation, puis rafraîchit la liste et les compteurs de dossiers. */
  function organize(id: string, change: ConversationOrganize) {
    if (!actions.organize) return;
    setError(null);
    startTransition(async () => {
      const result = await actions.organize!(id, change);
      if (!result.ok) return setError(result.message);
      await fetchLists(status, kind, folderId);
      const refreshed = await actions.listFolders?.();
      if (refreshed?.ok) setFolders(refreshed.data);
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const q = query.trim();
    if (q === "") return reload(status, kind);
    setError(null);
    startTransition(async () => {
      const result = await actions.search({ q, ...filter() });
      if (!result.ok) return setError(result.message);
      setHits(result.data);
    });
  }

  function more() {
    if (!nextBefore) return;
    startTransition(async () => {
      const result = await actions.list({
        ...filter(),
        before: nextBefore,
        ...(folderId ? { folderId } : { pinned: false }),
      });
      if (!result.ok) return setError(result.message);
      setItems((current) => [...current, ...result.data.items]);
      setNextBefore(result.data.nextBefore);
    });
  }

  /** Épingler et classer : sur chaque ligne, pour qui peut agir. */
  const controlsFor = (item: ConversationSummary): ReactNode =>
    canWrite && actions.organize ? (
      <span className="flex shrink-0 items-center gap-1">
        <Button
          size="sm"
          variant="ghost"
          aria-pressed={item.pinnedAt !== null}
          aria-label={`${item.pinnedAt ? "Désépingler" : "Épingler"} ${item.title ?? "la conversation"}`}
          onClick={() => organize(item.id, { pinned: item.pinnedAt === null })}
        >
          {item.pinnedAt ? "Désépingler" : "Épingler"}
        </Button>
        {folders.length > 0 ? (
          <select
            aria-label={`Classer ${item.title ?? "la conversation"}`}
            value={item.folderId ?? ""}
            onChange={(event) =>
              organize(item.id, { folderId: event.target.value === "" ? null : event.target.value })
            }
            className="h-8 rounded-md border border-line bg-surface px-2 text-xs text-ink"
          >
            <option value="">Sans dossier</option>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.name}
              </option>
            ))}
          </select>
        ) : null}
      </span>
    ) : null;

  return (
    <div className="flex flex-col gap-4">
      <form
        onSubmit={submit}
        className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_12rem_12rem_auto] md:items-end"
        role="search"
      >
        <TextField
          label="Rechercher dans l'historique"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Un mot, un sujet, un chiffre…"
        />
        <Select
          label="État"
          value={status}
          onChange={(e) => {
            const next = e.target.value as typeof status;
            setStatus(next);
            if (query.trim() === "") reload(next, kind);
          }}
        >
          <option value="open">Ouvertes</option>
          <option value="archived">Archivées</option>
          <option value="all">Toutes</option>
        </Select>
        <Select
          label="Type"
          value={kind}
          onChange={(e) => {
            const next = e.target.value as typeof kind;
            setKind(next);
            if (query.trim() === "") reload(status, next);
          }}
        >
          <option value="">Tous</option>
          {CONVERSATION_KINDS.map((value) => (
            <option key={value} value={value}>
              {CONVERSATION_KIND_LABELS[value]}
            </option>
          ))}
        </Select>
        <Button type="submit" loading={pending}>
          Rechercher
        </Button>
      </form>

      {actions.folders ? (
        <FolderBar
          folders={folders}
          selected={folderId}
          onSelect={(next) => {
            setFolderId(next);
            if (query.trim() === "") reload(status, kind, next);
          }}
          actions={actions.folders}
          onChange={setFolders}
          canWrite={canWrite}
        />
      ) : null}

      {error ? <Alert tone="danger">{error}</Alert> : null}

      {hits === null && pinnedItems.length > 0 ? (
        <section aria-label="Conversations épinglées" className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-ink">Épinglées</h3>
          <ul
            className="divide-y divide-line rounded-lg border border-brand/40 bg-surface"
            aria-label="Épinglées"
          >
            {pinnedItems.map((item) => (
              <Row
                key={item.id}
                id={item.id}
                title={item.title}
                kind={item.kind}
                archived={item.status === "archived"}
                at={item.lastMessageAt ?? item.createdAt}
                people={peopleOf(item)}
                pinned
                folder={folders.find((folder) => folder.id === item.folderId)}
                controls={controlsFor(item)}
              />
            ))}
          </ul>
        </section>
      ) : null}

      {hits ? (
        hits.length === 0 ? (
          <EmptyState
            icon="search"
            title="Aucun résultat"
            description="Essayez d'autres mots ou élargissez les filtres."
          />
        ) : (
          <ul
            className="divide-y divide-line rounded-lg border border-line bg-surface"
            aria-label="Résultats"
          >
            {hits.map((hit) => (
              <Row
                key={hit.conversationId}
                id={hit.conversationId}
                title={hit.title}
                kind={hit.kind}
                archived={hit.status === "archived"}
                at={hit.lastMessageAt}
                extra={hit.snippet ? <>{highlightSnippet(hit.snippet)}</> : undefined}
              />
            ))}
          </ul>
        )
      ) : items.length === 0 ? (
        <EmptyState
          icon="communications"
          title="Aucune conversation"
          description="Démarrez une conversation avec un directeur, une réunion de direction ou une mission multi-directeurs."
        />
      ) : (
        <>
          <ul
            className="divide-y divide-line rounded-lg border border-line bg-surface"
            aria-label="Conversations"
          >
            {items.map((item) => (
              <Row
                key={item.id}
                id={item.id}
                title={item.title}
                kind={item.kind}
                archived={item.status === "archived"}
                at={item.lastMessageAt ?? item.createdAt}
                people={peopleOf(item)}
                pinned={item.pinnedAt !== null}
                folder={folders.find((folder) => folder.id === item.folderId)}
                controls={controlsFor(item)}
              />
            ))}
          </ul>
          {nextBefore ? (
            <Button variant="secondary" onClick={more} loading={pending} className="self-center">
              Charger plus
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
}
