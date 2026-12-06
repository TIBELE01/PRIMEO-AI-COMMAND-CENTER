"use client";

import {
  KILL_SWITCH_SCOPE_LABELS,
  type Department,
  type KillSwitch,
  type KillSwitchActivate,
  type KillSwitchActivationResult,
  type KillSwitchScope,
  type KillSwitchStatus,
} from "@primeo/shared";
import { Alert, Badge, Button, Card, CardBody, Select, Textarea, useToast } from "@primeo/ui";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface KillSwitchActions {
  activate: (input: KillSwitchActivate) => Promise<ActionResult<KillSwitchActivationResult>>;
  release: (id: string, reason: string) => Promise<ActionResult<{ ok: true }>>;
  refresh: () => Promise<ActionResult<KillSwitchStatus>>;
}

const date = (value: string) =>
  new Date(value).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

/** Arrêt d'urgence : suspendre un agent, une direction ou tout le système — immédiat, journalisé, réversible. */
export function KillSwitchPanel({
  initial,
  agents,
  departments,
  canTrigger,
  actions,
}: {
  initial: KillSwitchStatus;
  agents: Array<{ id: string; name: string }>;
  departments: Department[];
  canTrigger: boolean;
  actions: KillSwitchActions;
}) {
  const { toast } = useToast();
  const [status, setStatus] = useState(initial);
  const [scope, setScope] = useState<KillSwitchScope>("agent");
  const [target, setTarget] = useState("");
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const reload = async () => {
    const result = await actions.refresh();
    if (result.ok) setStatus(result.data);
  };

  const targets = scope === "agent" ? agents : scope === "department" ? departments : [];
  const needsTarget = scope !== "system";
  const ready = reason.trim().length >= 3 && (!needsTarget || target !== "");

  const activate = () => {
    setError(null);
    startTransition(async () => {
      const result = await actions.activate({
        scope,
        reason,
        ...(needsTarget ? { targetId: target } : {}),
      });
      if (result.ok) {
        toast({
          title: "Arrêt d'urgence activé",
          description:
            result.data.requeuedJobs > 0
              ? `${result.data.requeuedJobs} traitement(s) en cours remis en file.`
              : "Effet immédiat.",
          tone: "warning",
        });
        setReason("");
        setConfirming(false);
        await reload();
      } else setError(result.message);
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {status.systemHalted ? (
        <Alert tone="danger" title="Tout le système est à l'arrêt">
          Aucun agent ne peut répondre et aucun traitement d&apos;agent ne démarre tant que
          l&apos;arrêt n&apos;est pas levé.
        </Alert>
      ) : null}

      <Card>
        <CardBody>
          <h3 className="text-base font-semibold text-ink">Arrêts en cours</h3>
          {status.active.length === 0 ? (
            <p className="mt-2 text-sm text-muted">
              Aucun arrêt d&apos;urgence actif : tous les agents peuvent travailler.
            </p>
          ) : (
            <ul className="mt-3 flex flex-col divide-y divide-line">
              {status.active.map((item) => (
                <ActiveRow
                  key={item.id}
                  item={item}
                  canTrigger={canTrigger}
                  actions={actions}
                  onChanged={reload}
                />
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      {canTrigger ? (
        <Card>
          <CardBody>
            <h3 className="text-base font-semibold text-ink">Activer un arrêt d&apos;urgence</h3>
            <p className="mt-1 text-sm text-muted">
              Effet immédiat : les appels au modèle et aux outils sont refusés, les traitements en
              file restent en attente. Rien n&apos;est supprimé ; vous pouvez lever l&apos;arrêt à
              tout moment.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <Select
                label="Portée"
                value={scope}
                onChange={(event) => {
                  setScope(event.target.value as KillSwitchScope);
                  setTarget("");
                  setConfirming(false);
                }}
              >
                {(Object.keys(KILL_SWITCH_SCOPE_LABELS) as KillSwitchScope[]).map((key) => (
                  <option key={key} value={key}>
                    {KILL_SWITCH_SCOPE_LABELS[key]}
                  </option>
                ))}
              </Select>
              {needsTarget ? (
                <Select
                  label={scope === "agent" ? "Agent" : "Direction"}
                  value={target}
                  onChange={(event) => setTarget(event.target.value)}
                >
                  <option value="">Choisir…</option>
                  {targets.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name}
                    </option>
                  ))}
                </Select>
              ) : null}
            </div>
            <div className="mt-3">
              <Textarea
                label="Motif (obligatoire, conservé au journal)"
                value={reason}
                rows={2}
                maxLength={500}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            {error ? (
              <p role="alert" className="mt-2 text-sm text-danger">
                {error}
              </p>
            ) : null}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {confirming ? (
                <>
                  <Button variant="danger" loading={pending} onClick={activate}>
                    Confirmer l&apos;arrêt
                  </Button>
                  <Button variant="ghost" onClick={() => setConfirming(false)}>
                    Annuler
                  </Button>
                </>
              ) : (
                <Button variant="danger" disabled={!ready} onClick={() => setConfirming(true)}>
                  {scope === "system" ? "Arrêter tout le système" : "Suspendre"}
                </Button>
              )}
            </div>
          </CardBody>
        </Card>
      ) : null}

      <Card>
        <CardBody>
          <h3 className="text-base font-semibold text-ink">Tentatives bloquées</h3>
          {status.blocked.length === 0 ? (
            <p className="mt-2 text-sm text-muted">Aucune tentative bloquée récemment.</p>
          ) : (
            <ul className="mt-3 flex flex-col divide-y divide-line text-sm">
              {status.blocked.map((entry) => (
                <li key={entry.id} className="py-2">
                  <span className="font-medium text-ink">{entry.agentName ?? "Système"}</span>
                  <span className="text-subtle"> · {date(entry.occurredAt)}</span>
                  <p className="text-muted">{entry.message}</p>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      {status.history.length > 0 ? (
        <Card>
          <CardBody>
            <h3 className="text-base font-semibold text-ink">Historique des arrêts levés</h3>
            <ul className="mt-3 flex flex-col divide-y divide-line text-sm">
              {status.history.map((entry) => (
                <li key={entry.id} className="py-2">
                  <span className="font-medium text-ink">
                    {KILL_SWITCH_SCOPE_LABELS[entry.scope]} — {entry.targetName ?? ""}
                  </span>
                  <p className="text-muted">
                    Activé le {date(entry.activatedAt)} par {entry.activatedByName ?? "—"} :{" "}
                    {entry.reason}
                  </p>
                  <p className="text-subtle">
                    Levé le {entry.releasedAt ? date(entry.releasedAt) : "—"} par{" "}
                    {entry.releasedByName ?? "—"} : {entry.releaseReason}
                  </p>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}

function ActiveRow({
  item,
  canTrigger,
  actions,
  onChanged,
}: {
  item: KillSwitch;
  canTrigger: boolean;
  actions: KillSwitchActions;
  onChanged: () => Promise<void>;
}) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const release = () => {
    setError(null);
    startTransition(async () => {
      const result = await actions.release(item.id, reason);
      if (result.ok) {
        toast({ title: "Arrêt levé", description: "L'activité reprend.", tone: "success" });
        await onChanged();
      } else setError(result.message);
    });
  };

  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="danger">{KILL_SWITCH_SCOPE_LABELS[item.scope]}</Badge>
        <span className="text-sm font-medium text-ink">{item.targetName}</span>
        <span className="text-xs text-subtle">
          depuis le {date(item.activatedAt)} · {item.activatedByName ?? "—"}
        </span>
      </div>
      <p className="text-sm text-muted">Motif : {item.reason}</p>
      {canTrigger ? (
        open ? (
          <div className="flex flex-col gap-2">
            <Textarea
              label="Motif de la levée"
              rows={2}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            {error ? (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            ) : null}
            <div className="flex gap-2">
              <Button loading={pending} disabled={reason.trim().length < 3} onClick={release}>
                Lever l&apos;arrêt
              </Button>
              <Button variant="ghost" onClick={() => setOpen(false)}>
                Annuler
              </Button>
            </div>
          </div>
        ) : (
          <div>
            <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
              Lever l&apos;arrêt
            </Button>
          </div>
        )
      ) : null}
    </li>
  );
}
