"use client";

import {
  CONVERSATION_KIND_LABELS,
  CONVERSATION_KINDS,
  type ConversationKind,
  type ConversationPage,
  type ConversationSearchHit,
  type ConversationSummary,
} from "@primeo/shared";
import { Alert, Badge, Button, EmptyState, Select, TextField } from "@primeo/ui";
import Link from "next/link";
import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { formatRelativeTime } from "@/utils/relative-time";

export interface ListActions {
  list(query: {
    status: "open" | "archived" | "all";
    kind?: ConversationKind;
    before?: string;
  }): Promise<ActionResult<ConversationPage>>;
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
}: {
  id: string;
  title: string | null;
  kind: ConversationKind;
  archived: boolean;
  at: string | null;
  people?: string;
  extra?: ReactNode;
}) {
  return (
    <li>
      <Link
        href={`/communications/${id}`}
        className="flex flex-col gap-1 px-4 py-3 hover:bg-surface-muted focus-visible:bg-surface-muted"
      >
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-ink">{title ?? "Sans titre"}</span>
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
    </li>
  );
}

const peopleOf = (summary: ConversationSummary) =>
  summary.participants.map((p) => p.displayName).join(", ");

/** Historique : recherche plein texte, filtres (état, type), pagination, accès à chaque conversation. */
export function ConversationList({
  initial,
  actions,
}: {
  initial: ConversationPage;
  actions: ListActions;
}) {
  const [items, setItems] = useState<ConversationSummary[]>(initial.items);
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

  function reload(nextStatus: typeof status, nextKind: typeof kind) {
    setError(null);
    startTransition(async () => {
      const result = await actions.list(filter(nextStatus, nextKind));
      if (!result.ok) return setError(result.message);
      setHits(null);
      setItems(result.data.items);
      setNextBefore(result.data.nextBefore);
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
      const result = await actions.list({ ...filter(), before: nextBefore });
      if (!result.ok) return setError(result.message);
      setItems((current) => [...current, ...result.data.items]);
      setNextBefore(result.data.nextBefore);
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <form
        onSubmit={submit}
        className="grid gap-3 md:grid-cols-[1fr_12rem_12rem_auto] md:items-end"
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

      {error ? <Alert tone="danger">{error}</Alert> : null}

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
