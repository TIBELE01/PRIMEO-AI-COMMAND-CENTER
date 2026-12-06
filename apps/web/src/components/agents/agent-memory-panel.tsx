"use client";

import {
  MEMORY_KIND_LABELS,
  PINNED_IMPORTANCE,
  type CompactionReport,
  type MemoryContextPreview,
  type MemoryCreate,
  type MemoryEntry,
  type MemoryStats,
  type MemoryKind,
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
  Textarea,
  useToast,
} from "@primeo/ui";
import { useState, useTransition, type FormEvent } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { formatFullDate } from "@/utils/relative-time";

export interface MemoryActions {
  add: (input: MemoryCreate) => Promise<ActionResult<MemoryEntry>>;
  remove: (id: string) => Promise<ActionResult<unknown>>;
  compact: (force: boolean) => Promise<ActionResult<CompactionReport>>;
}

type WritableKind = Exclude<MemoryKind, "summary">;
const WRITABLE: WritableKind[] = ["decision", "learning", "mission", "exchange"];

export function AgentMemoryPanel({
  entries: initialEntries,
  stats: initialStats,
  context,
  canManage,
  actions,
  timeZone,
}: {
  entries: MemoryEntry[];
  stats: MemoryStats;
  context: MemoryContextPreview | null;
  canManage: boolean;
  actions: MemoryActions;
  timeZone?: string | undefined;
}) {
  const { toast } = useToast();
  const [entries, setEntries] = useState(initialEntries);
  const [stats, setStats] = useState(initialStats);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<CompactionReport | null>(null);
  const [pending, startTransition] = useTransition();
  const [kind, setKind] = useState<WritableKind>("decision");
  const [content, setContent] = useState("");
  const [pinned, setPinned] = useState(false);
  const [showContext, setShowContext] = useState(false);

  function add(event: FormEvent) {
    event.preventDefault();
    startTransition(async () => {
      const result = await actions.add({
        kind,
        content,
        importance: pinned ? PINNED_IMPORTANCE : 3,
      });
      if (result.ok) {
        setError(null);
        setEntries((current) => [result.data, ...current]);
        setStats((current) => ({ ...current, live: current.live + 1 }));
        setContent("");
        setPinned(false);
        toast({ title: "Entrée ajoutée à la mémoire", tone: "success" });
      } else setError(result.message);
    });
  }

  function remove(entry: MemoryEntry) {
    startTransition(async () => {
      const result = await actions.remove(entry.id);
      if (result.ok) {
        setError(null);
        setEntries((current) => current.filter((item) => item.id !== entry.id));
        toast({
          title:
            entry.kind === "summary"
              ? "Résumé supprimé : ses entrées reviennent dans le contexte"
              : "Entrée supprimée",
          tone: "success",
        });
      } else setError(result.message);
    });
  }

  function compact(force: boolean) {
    startTransition(async () => {
      const result = await actions.compact(force);
      if (result.ok) {
        setError(null);
        setReport(result.data);
        if (result.data.compacted) toast({ title: "Mémoire résumée", tone: "success" });
      } else setError(result.message);
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Entrées vivantes" value={stats.live} hint="Pas encore résumées" />
        <StatCard label="Résumés" value={stats.summaries} />
        <StatCard
          label="Entrées archivées"
          value={stats.archived}
          hint="Absorbées par un résumé, conservées"
        />
        <StatCard label="Contexte vivant" value={`≈ ${stats.liveTokens} jetons`} />
      </div>

      {error ? <Alert tone="danger">{error}</Alert> : null}

      <Card>
        <CardHeader
          title="Résumé périodique"
          description="Pour que le contexte envoyé aux modèles ne sature pas, les entrées les plus anciennes sont condensées en un résumé. Les originales restent consultables."
        />
        <CardBody>
          <div className="flex flex-wrap items-center gap-3">
            {canManage ? (
              <>
                <Button variant="secondary" loading={pending} onClick={() => compact(false)}>
                  Résumer si nécessaire
                </Button>
                <Button variant="ghost" loading={pending} onClick={() => compact(true)}>
                  Forcer le résumé
                </Button>
              </>
            ) : null}
            <Button
              variant="ghost"
              onClick={() => setShowContext((value) => !value)}
              aria-expanded={showContext}
            >
              {showContext ? "Masquer" : "Voir"} le contexte envoyé au modèle
            </Button>
          </div>
          {report ? (
            <Alert tone={report.compacted ? "success" : "info"}>
              {report.compacted
                ? `${report.sourceCount} entrées résumées : ≈ ${report.tokensBefore} → ${report.tokensAfter} jetons.`
                : report.reason}
            </Alert>
          ) : null}
          {showContext ? (
            context ? (
              <div className="flex flex-col gap-2">
                <p className="text-sm text-muted">
                  {context.included} entrée(s) incluse(s), {context.omitted} laissée(s) de côté — ≈{" "}
                  {context.tokens} jetons sur {context.budget} autorisés.
                </p>
                <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-surface-muted p-4 text-sm text-ink">
                  {context.text || "Aucune mémoire : rien n'est ajouté au prompt."}
                </pre>
              </div>
            ) : (
              <Alert tone="warning">L&apos;aperçu du contexte est indisponible.</Alert>
            )
          ) : null}
        </CardBody>
      </Card>

      {canManage ? (
        <Card>
          <CardHeader
            title="Ajouter à la mémoire"
            description="Une décision, un apprentissage, un fait de mission ou un échange à retenir."
          />
          <CardBody>
            <form
              onSubmit={add}
              noValidate
              className="grid grid-cols-1 gap-3"
              aria-label="Ajouter à la mémoire"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_2fr]">
                <Select
                  label="Type"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as WritableKind)}
                >
                  {WRITABLE.map((value) => (
                    <option key={value} value={value}>
                      {MEMORY_KIND_LABELS[value]}
                    </option>
                  ))}
                </Select>
                <Textarea
                  label="Contenu"
                  rows={3}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  maxLength={8000}
                  required
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={pinned}
                  onChange={(e) => setPinned(e.target.checked)}
                />
                Épingler (jamais résumé, toujours prioritaire dans le contexte)
              </label>
              <div>
                <Button type="submit" loading={pending} disabled={content.trim() === ""}>
                  Ajouter
                </Button>
              </div>
            </form>
          </CardBody>
        </Card>
      ) : null}

      <Card>
        <CardHeader
          title="Contexte vivant"
          description="Résumés et entrées pas encore résumées, de la plus récente à la plus ancienne."
        />
        <CardBody>
          {entries.length === 0 ? (
            <EmptyState title="Mémoire vide" description="Cet agent n'a encore rien retenu." />
          ) : (
            <ul className="divide-y divide-line">
              {entries.map((entry) => (
                <li
                  key={entry.id}
                  className="flex flex-wrap items-start justify-between gap-3 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-xs text-subtle">
                      <Badge
                        tone={
                          entry.kind === "summary"
                            ? "accent"
                            : entry.kind === "decision"
                              ? "brand"
                              : "neutral"
                        }
                      >
                        {MEMORY_KIND_LABELS[entry.kind]}
                      </Badge>
                      {entry.importance >= PINNED_IMPORTANCE ? (
                        <Badge tone="warning">Épinglé</Badge>
                      ) : null}
                      <time dateTime={entry.createdAt} suppressHydrationWarning>
                        {formatFullDate(entry.createdAt, timeZone)}
                      </time>
                      {entry.kind === "summary" ? (
                        <span>· {entry.sourceCount} entrées condensées</span>
                      ) : null}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-ink">{entry.content}</p>
                  </div>
                  {canManage ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => remove(entry)}
                      aria-label={`Supprimer l'entrée du ${entry.createdAt.slice(0, 10)}`}
                    >
                      Supprimer
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
