"use client";

import type { OpenCodePermissionRequest } from "@primeo/shared";
import { Alert, Badge, Button, Card, CardBody, EmptyState, useToast } from "@primeo/ui";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface PermissionRequestsPanelActions {
  refresh: () => Promise<ActionResult<{ items: OpenCodePermissionRequest[] }>>;
  decide: (
    id: string,
    input: { decision: "once" | "reject"; message?: string | undefined },
  ) => Promise<ActionResult<{ ok: true }>>;
}

const STATUS_LABEL = {
  pending: "En attente",
  approved: "Autorisée une fois",
  rejected: "Refusée",
  expired: "Expirée",
} as const;

const STATUS_TONE = {
  pending: "warning",
  approved: "success",
  rejected: "danger",
  expired: "neutral",
} as const;

const frDateTime = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" });

/**
 * Demandes de permission d'outils émises par les agents OpenCode. Par conception, seules
 * deux réponses sont possibles : « Autoriser une fois » (once) ou « Refuser » (reject).
 */
export function PermissionRequestsPanel({
  initial,
  canDecide,
  actions,
}: {
  initial: OpenCodePermissionRequest[];
  canDecide: boolean;
  actions: PermissionRequestsPanelActions;
}) {
  const { toast } = useToast();
  const [items, setItems] = useState(initial);
  const [tab, setTab] = useState<"pending" | "all">("pending");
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

  const decide = (id: string, decision: "once" | "reject") => {
    setBusyId(id);
    void (async () => {
      const result = await actions.decide(id, { decision });
      setBusyId(null);
      if (result.ok) {
        toast({
          title: decision === "once" ? "Permission accordée une fois" : "Permission refusée",
          tone: "success",
        });
        setError(null);
        const refreshed = await actions.refresh();
        if (refreshed.ok) setItems(refreshed.data.items);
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
        <div role="group" aria-label="Filtre des permissions d'outils" className="flex gap-2">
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
        Réponses possibles : « Autoriser une fois » ou « Refuser ». L&apos;option « toujours »
        (always) est bloquée : chaque outil reste soumis à votre décision.
      </Alert>

      {error ? (
        <Alert tone="danger" title="Action impossible">
          {error}
        </Alert>
      ) : null}

      {visible.length === 0 ? (
        <EmptyState
          icon="approvals"
          title={tab === "pending" ? "Aucune permission en attente" : "Aucune permission"}
          description="Les demandes d'outils formulées par les agents OpenCode en cours d'exécution apparaissent ici."
        />
      ) : (
        <div className="flex flex-col gap-3">
          {visible.map((permission) => {
            const pending = permission.status === "pending";
            const busy = busyId === permission.id;
            return (
              <Card key={permission.id} aria-label={`Permission ${permission.action}`}>
                <CardBody className="gap-2 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <h3 className="text-sm font-semibold text-ink">
                        {permission.agentDisplayName ??
                          permission.agentOpenCodeId ??
                          "Agent OpenCode"}
                      </h3>
                      <p className="text-xs text-muted">
                        Action : <code className="font-mono">{permission.action}</code>
                        {permission.resources.length > 0
                          ? ` · cible : ${permission.resources.join(", ")}`
                          : ""}
                      </p>
                      <p className="text-xs text-subtle">
                        Demandée le {frDateTime(permission.createdAt)}
                        {permission.decidedAt
                          ? ` · décidée le ${frDateTime(permission.decidedAt)}`
                          : ""}
                      </p>
                    </div>
                    <Badge tone={STATUS_TONE[permission.status]} dot>
                      {STATUS_LABEL[permission.status]}
                    </Badge>
                  </div>
                  {permission.message ? (
                    <p className="text-xs leading-relaxed text-muted">{permission.message}</p>
                  ) : null}
                  {pending && canDecide ? (
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button
                        size="sm"
                        loading={busy}
                        disabled={busyId !== null}
                        onClick={() => decide(permission.id, "once")}
                      >
                        Autoriser une fois
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        loading={busy}
                        disabled={busyId !== null}
                        onClick={() => decide(permission.id, "reject")}
                      >
                        Refuser
                      </Button>
                    </div>
                  ) : null}
                  {pending && !canDecide ? (
                    <p className="text-xs text-subtle">Seul le fondateur peut répondre.</p>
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
