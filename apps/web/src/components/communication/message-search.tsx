"use client";

import {
  CONVERSATION_KIND_LABELS,
  MESSAGE_SORT_LABELS,
  MESSAGE_SORTS,
  MESSAGE_TYPE_LABELS,
  MESSAGE_TYPES,
  type MessageSearchHit,
  type MessageSearchResult,
  type MessageSort,
  type MessageType,
  type Participant,
} from "@primeo/shared";
import {
  Alert,
  Badge,
  buttonClasses,
  Button,
  EmptyState,
  Pagination,
  Select,
  TextField,
} from "@primeo/ui";
import Link from "next/link";
import { useState, useTransition, type FormEvent } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { formatRelativeTime } from "@/utils/relative-time";
import { highlightSnippet } from "./conversation-list";

export const SEARCH_PAGE_SIZE = 20;

export interface SearchFilters {
  q: string;
  agentId: string;
  /** Jours au format AAAA-MM-JJ (fuseau local). */
  from: string;
  to: string;
  type: MessageType | "";
  sort: MessageSort;
  status: "all" | "open" | "archived";
}

export const EMPTY_FILTERS: SearchFilters = {
  q: "",
  agentId: "",
  from: "",
  to: "",
  type: "",
  sort: "relevance",
  status: "all",
};

/** Début du jour (local) en ISO ; `plusDays` = 1 donne la borne de fin (exclue) d'un jour choisi. */
function dayBoundary(day: string, plusDays = 0): string {
  const date = new Date(`${day}T00:00:00`);
  date.setDate(date.getDate() + plusDays);
  return date.toISOString();
}

/** Paramètres communs à la recherche et à l'export (mêmes filtres, jamais de pagination). */
export function filterParams(filters: SearchFilters): Record<string, string> {
  const params: Record<string, string> = { sort: filters.sort, status: filters.status };
  if (filters.q.trim()) params.q = filters.q.trim();
  if (filters.agentId) params.agentId = filters.agentId;
  if (filters.type) params.type = filters.type;
  if (filters.from) params.from = dayBoundary(filters.from);
  if (filters.to) params.to = dayBoundary(filters.to, 1);
  return params;
}

export interface SearchActions {
  search(query: Record<string, unknown>): Promise<ActionResult<MessageSearchResult>>;
}

const TYPE_TONE = {
  mission: "accent",
  report: "brand",
  decision: "warning",
  message: "neutral",
} as const;

function Hit({ hit }: { hit: MessageSearchHit }) {
  return (
    <li>
      <Link
        href={`/communications/${hit.conversationId}`}
        className="flex flex-col gap-1 px-4 py-3 hover:bg-surface-muted focus-visible:bg-surface-muted"
      >
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-ink">{hit.conversationTitle ?? "Sans titre"}</span>
          <Badge tone="neutral">{CONVERSATION_KIND_LABELS[hit.conversationKind]}</Badge>
          {hit.messageType !== "message" ? (
            <Badge tone={TYPE_TONE[hit.messageType]}>{MESSAGE_TYPE_LABELS[hit.messageType]}</Badge>
          ) : null}
          {hit.conversationStatus === "archived" ? <Badge tone="warning">Archivée</Badge> : null}
        </span>
        <span className="text-sm text-muted">{highlightSnippet(hit.snippet)}</span>
        <span className="text-xs text-subtle">
          {hit.senderType === "user" ? "Vous" : (hit.senderName ?? "Directeur")} ·{" "}
          {formatRelativeTime(hit.createdAt)}
        </span>
      </Link>
    </li>
  );
}

/**
 * Recherche dans toutes les conversations : mot-clé, directeur, période, type de message
 * (mission, rapport, décision) ; tri par pertinence ou par date ; pagination ; export CSV / JSON.
 */
export function MessageSearch({
  directors,
  actions,
}: {
  directors: Participant[];
  actions: SearchActions;
}) {
  const [filters, setFilters] = useState<SearchFilters>(EMPTY_FILTERS);
  /** Filtres de la dernière recherche lancée : l'export et la pagination s'y réfèrent. */
  const [applied, setApplied] = useState<SearchFilters | null>(null);
  const [result, setResult] = useState<MessageSearchResult | null>(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run(next: SearchFilters, nextPage: number) {
    setError(null);
    startTransition(async () => {
      const response = await actions.search({
        ...filterParams(next),
        limit: SEARCH_PAGE_SIZE,
        offset: (nextPage - 1) * SEARCH_PAGE_SIZE,
      });
      if (!response.ok) return setError(response.message);
      setApplied(next);
      setPage(nextPage);
      setResult(response.data);
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (filters.q.trim() !== "" && filters.q.trim().length < 2) {
      return setError("Saisissez au moins 2 caractères.");
    }
    if (filters.from && filters.to && filters.from > filters.to) {
      return setError("La période est inversée : la date de début suit la date de fin.");
    }
    run(filters, 1);
  }

  const set = <K extends keyof SearchFilters>(key: K, value: SearchFilters[K]) =>
    setFilters((current) => ({ ...current, [key]: value }));

  const pageCount = result ? Math.max(1, Math.ceil(result.total / SEARCH_PAGE_SIZE)) : 1;
  const exportHref = (format: "csv" | "json") =>
    `/api/export/messages?${new URLSearchParams({ ...filterParams(applied ?? filters), format })}`;

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={submit} role="search" className="flex flex-col gap-3" noValidate>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
          <TextField
            label="Mot-clé"
            type="search"
            value={filters.q}
            onChange={(e) => set("q", e.target.value)}
            placeholder="Un mot, un sujet, un chiffre…"
          />
          <Select
            label="Directeur"
            value={filters.agentId}
            onChange={(e) => set("agentId", e.target.value)}
          >
            <option value="">Tous les directeurs</option>
            {directors.map((director) => (
              <option key={director.agentId} value={director.agentId}>
                {director.displayName}
              </option>
            ))}
          </Select>
          <Select
            label="Type de message"
            value={filters.type}
            onChange={(e) => set("type", e.target.value as SearchFilters["type"])}
          >
            <option value="">Tous les types</option>
            {MESSAGE_TYPES.map((type) => (
              <option key={type} value={type}>
                {MESSAGE_TYPE_LABELS[type]}
              </option>
            ))}
          </Select>
          <Select
            label="Conversations"
            value={filters.status}
            onChange={(e) => set("status", e.target.value as SearchFilters["status"])}
          >
            <option value="all">Ouvertes et archivées</option>
            <option value="open">Ouvertes</option>
            <option value="archived">Archivées</option>
          </Select>
          <TextField
            label="Du"
            type="date"
            value={filters.from}
            onChange={(e) => set("from", e.target.value)}
          />
          <TextField
            label="Au (inclus)"
            type="date"
            value={filters.to}
            onChange={(e) => set("to", e.target.value)}
          />
          <Select
            label="Trier par"
            value={filters.sort}
            onChange={(e) => {
              const sort = e.target.value as MessageSort;
              set("sort", sort);
              // Le tri s'applique tout de suite aux résultats déjà affichés.
              if (applied) run({ ...applied, sort }, 1);
            }}
          >
            {MESSAGE_SORTS.map((sort) => (
              <option key={sort} value={sort}>
                {MESSAGE_SORT_LABELS[sort]}
              </option>
            ))}
          </Select>
          <div className="flex items-end gap-2">
            <Button type="submit" loading={pending} className="flex-1">
              Rechercher
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setFilters(EMPTY_FILTERS);
                setApplied(null);
                setResult(null);
                setError(null);
              }}
            >
              Réinitialiser
            </Button>
          </div>
        </div>
      </form>

      {error ? <Alert tone="danger">{error}</Alert> : null}

      {result === null ? (
        <EmptyState
          icon="search"
          title="Retrouvez une information"
          description="Cherchez dans tous vos échanges avec les directeurs, par mot-clé, directeur, période ou type de message. Sans mot-clé, les filtres suffisent."
        />
      ) : result.total === 0 ? (
        <EmptyState
          icon="search"
          title="Aucun résultat"
          description="Essayez d'autres mots ou élargissez les filtres (période, directeur, type)."
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted" role="status">
              {result.total.toLocaleString("fr-FR")} résultat{result.total > 1 ? "s" : ""}
            </p>
            <div className="flex gap-2">
              <a
                href={exportHref("csv")}
                className={buttonClasses({ variant: "secondary", size: "sm" })}
              >
                Exporter en CSV
              </a>
              <a
                href={exportHref("json")}
                className={buttonClasses({ variant: "secondary", size: "sm" })}
              >
                Exporter en JSON
              </a>
            </div>
          </div>
          <ul
            className="divide-y divide-line rounded-lg border border-line bg-surface"
            aria-label="Résultats"
          >
            {result.items.map((hit) => (
              <Hit key={hit.messageId} hit={hit} />
            ))}
          </ul>
          {pageCount > 1 && applied ? (
            <Pagination
              page={page}
              pageCount={pageCount}
              onPageChange={(next) => run(applied, next)}
              label="Pages de résultats"
            />
          ) : null}
        </>
      )}
    </div>
  );
}
