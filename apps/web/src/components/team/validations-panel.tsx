"use client";

import type { TeamRequest } from "@primeo/shared";
import { Alert, Badge, Button, Card, CardBody, EmptyState, Textarea, useToast } from "@primeo/ui";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface ValidationsPanelActions {
  refresh: () => Promise<ActionResult<{ items: TeamRequest[] }>>;
  decide: (
    id: string,
    input: { decision: "approved" | "refused"; comment?: string | undefined },
  ) => Promise<ActionResult<{ ok: true; decisionId: string }>>;
}

const STATUS_LABEL = {
  pending: "En attente",
  approved: "Approuvée",
  refused: "Refusée",
} as const;

const STATUS_TONE = {
  pending: "warning",
  approved: "success",
  refused: "danger",
} as const;

const DECISION_WRITE_LABEL = {
  queued: "Écriture Markdown en attente par Primeo Link",
  written: "Trace écrite dans workspace/90-partage/decisions/",
  error: "Échec d'écriture — Primeo Link doit être en ligne",
} as const;

const frDateTime = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" });

function priorityTone(priority: string | null): "danger" | "warning" | "neutral" {
  if (!priority) return "neutral";
  if (/n2|haute|high|crit/i.test(priority)) return "danger";
  if (/n1|normale|medium/i.test(priority)) return "warning";
  return "neutral";
}

/**
 * Validations issues de primeo-ai-team (demandes `workspace/99-validations/demandes/` et
 * tâches fondateur N2). La décision est tracée en Markdown partagé dans
 * `workspace/90-partage/decisions/` par Primeo Link — jamais en JSON sous 99-validations.
 */
export function ValidationsPanel({
  initial,
  canDecide,
  actions,
}: {
  initial: TeamRequest[];
  canDecide: boolean;
  actions: ValidationsPanelActions;
}) {
  const { toast } = useToast();
  const [items, setItems] = useState(initial);
  const [tab, setTab] = useState<"pending" | "all">("pending");
  const [comments, setComments] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoading] = useTransition();

  const refresh = (nextTab: "pending" | "all" = tab) =>
    startLoading(async () => {
      const result = await actions.refresh();
      if (result.ok) {
        setItems(result.data.items);
        setError(null);
      } else {
        setError(result.message);
      }
      setTab(nextTab);
    });

  const decide = (id: string, decision: "approved" | "refused") => {
    setBusyId(id);
    void (async () => {
      const comment = comments[id]?.trim();
      const result = await actions.decide(id, {
        decision,
        ...(comment ? { comment } : {}),
      });
      setBusyId(null);
      if (result.ok) {
        toast({
          title: decision === "approved" ? "Demande approuvée" : "Demande refusée",
          description: "Primeo Link écrira la trace Markdown dans workspace/90-partage/decisions/.",
          tone: "success",
        });
        setError(null);
        await actions.refresh().then((refreshed) => {
          if (refreshed.ok) setItems(refreshed.data.items);
        });
      } else {
        setError(result.message);
      }
    })();
  };

  const pendingCount = items.filter((item) => item.status === "pending").length;
  const visible = tab === "pending" ? items.filter((item) => item.status === "pending") : items;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Filtre des validations de l'équipe IA" className="flex gap-2">
          <Button
            size="sm"
            variant={tab === "pending" ? "primary" : "secondary"}
            aria-pressed={tab === "pending"}
            onClick={() => refresh("pending")}
          >
            En attente{pendingCount > 0 ? ` (${pendingCount})` : ""}
          </Button>
          <Button
            size="sm"
            variant={tab === "all" ? "primary" : "secondary"}
            aria-pressed={tab === "all"}
            onClick={() => refresh("all")}
          >
            Toutes ({items.length})
          </Button>
        </div>
        <Button size="sm" variant="secondary" loading={loading} onClick={() => refresh()}>
          Actualiser
        </Button>
      </div>

      <Alert tone="info">
        Les décisions sont tracées en Markdown partagé dans{" "}
        <code className="font-mono text-xs">workspace/90-partage/decisions/</code> par Primeo Link.
        Une action outillée N1 exige toujours la décision exacte prévue par la gouvernance
        (`workspace/99-validations/` n&apos;est jamais modifié ici, aucun JSON n&apos;y est écrit).
      </Alert>

      {error ? (
        <Alert tone="danger" title="Action impossible">
          {error}
        </Alert>
      ) : null}

      {visible.length === 0 ? (
        <EmptyState
          icon="approvals"
          title={tab === "pending" ? "Aucune validation en attente" : "Aucune validation"}
          description={
            tab === "pending"
              ? "Les demandes N1/N2 de primeo-ai-team et les tâches réservées au fondateur apparaîtront ici après synchronisation."
              : "Les décisions prises ici seront conservées avec leur trace Markdown."
          }
        />
      ) : (
        <div className="flex flex-col gap-3">
          {visible.map((request) => {
            const pending = request.status === "pending";
            const busy = busyId === request.id;
            return (
              <Card key={request.id} aria-label={`Validation ${request.id}`}>
                <CardBody className="gap-3 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-col gap-1">
                      <h3 className="text-sm font-semibold leading-snug text-ink">
                        {request.title}
                      </h3>
                      <p className="text-xs text-subtle">
                        <code className="font-mono">{request.id}</code> · reçue le{" "}
                        {frDateTime(request.createdAt)}
                        {request.sourceFile ? ` · ${request.sourceFile}` : ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {request.priority ? (
                        <Badge tone={priorityTone(request.priority)}>{request.priority}</Badge>
                      ) : null}
                      {request.category ? <Badge tone="neutral">{request.category}</Badge> : null}
                      <Badge tone={STATUS_TONE[request.status]} dot>
                        {STATUS_LABEL[request.status]}
                      </Badge>
                    </div>
                  </div>

                  {request.description ? (
                    <details className="rounded-md border border-line/80 bg-surface-muted/40 px-3 py-2">
                      <summary className="cursor-pointer text-xs font-semibold text-brand-ink">
                        Lire la demande complète
                      </summary>
                      <pre className="mt-2 max-h-80 overflow-y-auto whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-muted">
                        {request.description}
                      </pre>
                    </details>
                  ) : null}

                  {request.latestDecision ? (
                    <div className="rounded-md border border-line/80 bg-surface-muted/40 px-3 py-2 text-xs text-muted">
                      <p>
                        <span className="font-semibold text-ink">Dernière décision :</span>{" "}
                        {STATUS_LABEL[request.latestDecision.decision]} le{" "}
                        {frDateTime(request.latestDecision.createdAt)}
                        {request.latestDecision.comment
                          ? ` — « ${request.latestDecision.comment} »`
                          : ""}
                      </p>
                      <p className="mt-0.5">
                        {DECISION_WRITE_LABEL[request.latestDecision.status]} ·{" "}
                        <code className="font-mono">{request.latestDecision.fileName}</code>
                        {request.latestDecision.error ? ` — ${request.latestDecision.error}` : ""}
                      </p>
                    </div>
                  ) : null}

                  {pending && canDecide ? (
                    <div className="flex flex-col gap-2">
                      <Textarea
                        id={`comment-${request.id}`}
                        label="Commentaire de décision (optionnel)"
                        rows={2}
                        maxLength={4000}
                        value={comments[request.id] ?? ""}
                        onChange={(event) =>
                          setComments((current) => ({
                            ...current,
                            [request.id]: event.target.value,
                          }))
                        }
                        placeholder="Motif, conditions ou portée de la décision…"
                        disabled={busy}
                      />
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          loading={busy}
                          disabled={busyId !== null}
                          onClick={() => decide(request.id, "approved")}
                        >
                          Approuver
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          loading={busy}
                          disabled={busyId !== null}
                          onClick={() => decide(request.id, "refused")}
                        >
                          Refuser
                        </Button>
                      </div>
                    </div>
                  ) : null}
                  {pending && !canDecide ? (
                    <p className="text-xs text-subtle">
                      Seul le fondateur peut décider de cette demande.
                    </p>
                  ) : null}
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
