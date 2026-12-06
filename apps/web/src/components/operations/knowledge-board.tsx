"use client";

import {
  KNOWLEDGE_SOURCE_LABELS,
  type KnowledgeHitView,
  type KnowledgeStats,
} from "@primeo/shared";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  Select,
  StatCard,
  TextField,
  useToast,
} from "@primeo/ui";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface KnowledgeActions {
  search: (q: string, agentId?: string) => Promise<ActionResult<KnowledgeHitView[]>>;
  reindex: () => Promise<ActionResult<{ jobId: string }>>;
}

/** Mémoire longue durée : état de l'index et recherche sémantique de test. */
export function KnowledgeBoard({
  stats,
  agents,
  canManage,
  actions,
}: {
  stats: KnowledgeStats;
  agents: { id: string; name: string }[];
  canManage: boolean;
  actions: KnowledgeActions;
}) {
  const { toast } = useToast();
  const [q, setQ] = useState("");
  const [agentId, setAgentId] = useState("");
  const [hits, setHits] = useState<KnowledgeHitView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searching, startSearch] = useTransition();
  const [indexing, startIndex] = useTransition();

  const search = () => {
    setError(null);
    startSearch(async () => {
      const result = await actions.search(q, agentId || undefined);
      if (result.ok) setHits(result.data);
      else setError(result.message);
    });
  };
  const reindex = () =>
    startIndex(async () => {
      const result = await actions.reindex();
      if (result.ok)
        toast({
          title: "Indexation lancée",
          description: "Suivez-la dans Traitements.",
          tone: "success",
        });
      else toast({ title: result.message, tone: "danger" });
    });

  return (
    <div className="flex flex-col gap-6">
      <Alert tone="info" title="Ce que l'index sait faire — et ses limites">
        Les conversations, missions, décisions du PDG, documents texte et mémoires sont découpés en
        fragments, vectorisés puis recherchés par similarité + plein texte. Les vecteurs sont
        calculés localement (hachage de mots et de syllabes) : ils rapprochent des textes qui
        partagent du vocabulaire, pas des synonymes éloignés. Chaque agent ne retrouve que ce
        qu&apos;il a le droit de voir.
      </Alert>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Sources indexées" value={stats.sources} />
        <StatCard label="Fragments" value={stats.chunks} />
        <StatCard
          label="Dernière indexation"
          value={
            stats.lastIndexedAt
              ? new Date(stats.lastIndexedAt).toLocaleString("fr-FR", {
                  dateStyle: "short",
                  timeStyle: "short",
                })
              : "—"
          }
        />
        <StatCard label="Vectorisation" value={stats.embedder} />
      </div>
      <Card>
        <CardHeader title="Répartition" description="Nombre de sources par type." />
        <CardBody>
          <div className="flex flex-wrap gap-2">
            {Object.entries(stats.byType).length === 0 ? (
              <span className="text-sm text-muted">
                Rien n&apos;est encore indexé : le premier passage a lieu dans les minutes qui
                suivent.
              </span>
            ) : (
              Object.entries(stats.byType).map(([type, count]) => (
                <Badge key={type} tone="brand">
                  {KNOWLEDGE_SOURCE_LABELS[type] ?? type} : {count}
                </Badge>
              ))
            )}
          </div>
          {canManage ? (
            <div>
              <Button variant="secondary" size="sm" onClick={reindex} loading={indexing}>
                Indexer maintenant
              </Button>
            </div>
          ) : null}
        </CardBody>
      </Card>
      <Card>
        <CardHeader
          title="Rechercher dans la mémoire"
          description="Testez ce qu'un agent retrouverait comme contexte."
        />
        <CardBody>
          <form
            className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_16rem_auto] sm:items-end"
            onSubmit={(event) => {
              event.preventDefault();
              search();
            }}
          >
            <TextField
              label="Question ou sujet"
              value={q}
              onChange={(event) => setQ(event.target.value)}
              minLength={2}
            />
            <Select
              label="Vue de"
              value={agentId}
              onChange={(event) => setAgentId(event.target.value)}
            >
              <option value="">Tout (PDG)</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </Select>
            <Button type="submit" loading={searching} disabled={q.trim().length < 2}>
              Rechercher
            </Button>
          </form>
          {error ? <Alert tone="danger">{error}</Alert> : null}
          {hits !== null && hits.length === 0 ? (
            <EmptyState
              icon="search"
              title="Aucun souvenir pertinent"
              description="Essayez d'autres mots-clés."
            />
          ) : null}
          {hits && hits.length > 0 ? (
            <ul className="flex flex-col gap-3">
              {hits.map((hit) => (
                <li key={hit.id} className="rounded-lg border border-line p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="accent">
                      {KNOWLEDGE_SOURCE_LABELS[hit.sourceType] ?? hit.sourceType}
                    </Badge>
                    <span className="text-sm font-medium text-ink">{hit.title}</span>
                    <span className="text-xs text-subtle">
                      pertinence {Math.round(hit.score * 100)} %
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-4 whitespace-pre-line text-sm text-muted">
                    {hit.content}
                  </p>
                </li>
              ))}
            </ul>
          ) : null}
        </CardBody>
      </Card>
    </div>
  );
}
