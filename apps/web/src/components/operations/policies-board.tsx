"use client";

import { JOB_KIND_LABELS, type JobPolicy, type JobPolicyUpdate } from "@primeo/shared";
import { Alert, Button, Card, CardBody, CardHeader, Switch, TextField, useToast } from "@primeo/ui";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface PolicyActions {
  save: (kind: string, input: JobPolicyUpdate) => Promise<ActionResult<unknown>>;
}

/** Politique de relance par type de traitement : tentatives, attente croissante, délais, alerte. */
export function PoliciesBoard({
  policies,
  canManage,
  actions,
}: {
  policies: JobPolicy[];
  canManage: boolean;
  actions: PolicyActions;
}) {
  return (
    <div className="flex flex-col gap-4">
      <Alert tone="info" title="Comment fonctionne la reprise">
        Un traitement qui échoue de façon relançable (réseau, surcharge du modèle) est remis en file
        après une attente qui grandit à chaque tentative (attente initiale × facteur, plafonnée).
        Une erreur définitive (crédit épuisé, configuration) n&apos;est pas relancée. Un traitement
        qui ne bat plus est repris automatiquement après sa tolérance.
      </Alert>
      {policies.map((policy) => (
        <PolicyCard key={policy.kind} policy={policy} canManage={canManage} actions={actions} />
      ))}
    </div>
  );
}

function PolicyCard({
  policy,
  canManage,
  actions,
}: {
  policy: JobPolicy;
  canManage: boolean;
  actions: PolicyActions;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState({
    isEnabled: policy.isEnabled,
    retryEnabled: policy.retryEnabled,
    maxAttempts: String(policy.maxAttempts),
    backoffSeconds: String(policy.backoffSeconds),
    backoffFactor: String(policy.backoffFactor),
    maxBackoffSeconds: String(policy.maxBackoffSeconds),
    timeoutSeconds: String(policy.timeoutSeconds),
    heartbeatTimeoutSeconds: String(policy.heartbeatTimeoutSeconds),
    notifyOnFailure: policy.notifyOnFailure,
  });
  const set = <K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) =>
    setDraft({ ...draft, [key]: value });

  const save = () => {
    setError(null);
    startTransition(async () => {
      const result = await actions.save(policy.kind, {
        isEnabled: draft.isEnabled,
        retryEnabled: draft.retryEnabled,
        maxAttempts: Number(draft.maxAttempts),
        backoffSeconds: Number(draft.backoffSeconds),
        backoffFactor: Number(draft.backoffFactor),
        maxBackoffSeconds: Number(draft.maxBackoffSeconds),
        timeoutSeconds: Number(draft.timeoutSeconds),
        heartbeatTimeoutSeconds: Number(draft.heartbeatTimeoutSeconds),
        notifyOnFailure: draft.notifyOnFailure,
      });
      if (result.ok) {
        toast({ title: "Politique enregistrée", tone: "success" });
        router.refresh();
      } else setError(result.message);
    });
  };

  return (
    <Card>
      <CardHeader
        title={JOB_KIND_LABELS[policy.kind]}
        description={policy.description ?? undefined}
      />
      <CardBody>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <TextField
            label="Tentatives maximum"
            type="number"
            value={draft.maxAttempts}
            disabled={!canManage}
            onChange={(event) => set("maxAttempts", event.target.value)}
          />
          <TextField
            label="Attente initiale (s)"
            type="number"
            value={draft.backoffSeconds}
            disabled={!canManage}
            onChange={(event) => set("backoffSeconds", event.target.value)}
          />
          <TextField
            label="Facteur d'attente"
            type="number"
            step="0.5"
            value={draft.backoffFactor}
            disabled={!canManage}
            onChange={(event) => set("backoffFactor", event.target.value)}
          />
          <TextField
            label="Attente maximale (s)"
            type="number"
            value={draft.maxBackoffSeconds}
            disabled={!canManage}
            onChange={(event) => set("maxBackoffSeconds", event.target.value)}
          />
          <TextField
            label="Délai maximal d'exécution (s)"
            type="number"
            value={draft.timeoutSeconds}
            disabled={!canManage}
            onChange={(event) => set("timeoutSeconds", event.target.value)}
          />
          <TextField
            label="Tolérance sans battement (s)"
            type="number"
            value={draft.heartbeatTimeoutSeconds}
            disabled={!canManage}
            onChange={(event) => set("heartbeatTimeoutSeconds", event.target.value)}
          />
        </div>
        <div className="flex flex-wrap gap-6">
          <Switch
            label="Type activé"
            checked={draft.isEnabled}
            disabled={!canManage}
            onCheckedChange={(value) => set("isEnabled", value)}
          />
          <Switch
            label="Relance automatique"
            checked={draft.retryEnabled}
            disabled={!canManage}
            onCheckedChange={(value) => set("retryEnabled", value)}
          />
          <Switch
            label="Alerter en cas d'échec définitif"
            checked={draft.notifyOnFailure}
            disabled={!canManage}
            onCheckedChange={(value) => set("notifyOnFailure", value)}
          />
        </div>
        {canManage ? (
          <div>
            <Button loading={pending} onClick={save}>
              Enregistrer
            </Button>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
