"use client";

import {
  QUOTA_CODE_LABELS,
  type QuotaAgent,
  type QuotaLimits,
  type QuotaOverview,
  type QuotaWrite,
} from "@primeo/shared";
import { Badge, Button, Card, CardBody, TextField, useToast } from "@primeo/ui";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface QuotaActions {
  save: (agentId: string | null, input: QuotaWrite) => Promise<ActionResult<{ ok: true }>>;
  refresh: () => Promise<ActionResult<QuotaOverview>>;
}

const FIELDS: Array<{ key: keyof QuotaLimits; label: string; step?: string }> = [
  { key: "callsPerHour", label: "Appels au modèle / heure" },
  { key: "toolCallsPerHour", label: "Appels d'outils / heure" },
  { key: "activeMissions", label: "Missions actives simultanées" },
  { key: "dailyBudgetUsd", label: "Budget max / jour (USD)", step: "0.01" },
];

const text = (value: number | null) => (value === null ? "" : String(value));

/** « vide » = valeur par défaut (agent) ou illimité (défauts). */
function toWrite(values: Record<keyof QuotaLimits, string>): QuotaWrite | string {
  const out: Record<string, number | null> = {};
  for (const { key, label } of FIELDS) {
    const raw = values[key].trim().replace(",", ".");
    if (raw === "") {
      out[key] = null;
      continue;
    }
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return `« ${label} » doit être un nombre positif.`;
    out[key] = key === "dailyBudgetUsd" ? n : Math.floor(n);
  }
  return out as QuotaWrite;
}

const date = (value: string) =>
  new Date(value).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

/** Quotas par agent : valeurs par défaut, surcharges, consommation et dépassements tentés. */
export function QuotasPanel({
  initial,
  canManage,
  actions,
}: {
  initial: QuotaOverview;
  canManage: boolean;
  actions: QuotaActions;
}) {
  const [overview, setOverview] = useState(initial);
  const reload = async () => {
    const result = await actions.refresh();
    if (result.ok) setOverview(result.data);
  };
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardBody>
          <h3 className="text-base font-semibold text-ink">Quotas par défaut</h3>
          <p className="mt-1 text-sm text-muted">
            S&apos;appliquent à tout agent sans réglage propre. Laisser vide = illimité. Le moteur
            refuse tout dépassement et le signale ci-dessous.
          </p>
          <LimitsForm
            key={JSON.stringify(overview.defaults)}
            initial={overview.defaults}
            placeholderFrom={null}
            canManage={canManage}
            label="Enregistrer les défauts"
            onSave={(values) => actions.save(null, values)}
            onSaved={reload}
          />
        </CardBody>
      </Card>

      <Card>
        <CardBody>
          <h3 className="text-base font-semibold text-ink">Agents</h3>
          <ul className="mt-3 flex flex-col divide-y divide-line">
            {overview.agents.map((agent) => (
              <AgentRow
                key={agent.agentId}
                agent={agent}
                defaults={overview.defaults}
                canManage={canManage}
                actions={actions}
                onChanged={reload}
              />
            ))}
          </ul>
        </CardBody>
      </Card>

      <Card>
        <CardBody>
          <h3 className="text-base font-semibold text-ink">Dépassements tentés</h3>
          {overview.violations.length === 0 ? (
            <p className="mt-2 text-sm text-muted">
              Aucun dépassement : les limites sont respectées.
            </p>
          ) : (
            <ul className="mt-3 flex flex-col divide-y divide-line text-sm">
              {overview.violations.map((violation) => (
                <li key={violation.id} className="py-2">
                  <span className="font-medium text-ink">{violation.agentName ?? "Système"}</span>
                  <span className="text-subtle">
                    {" "}
                    · {date(violation.occurredAt)} ·{" "}
                    {QUOTA_CODE_LABELS[violation.code] ?? violation.code}
                    {violation.limit !== null
                      ? ` (${violation.current ?? "?"} / ${violation.limit})`
                      : ""}
                  </span>
                  <p className="text-muted">{violation.message}</p>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}

function AgentRow({
  agent,
  defaults,
  canManage,
  actions,
  onChanged,
}: {
  agent: QuotaAgent;
  defaults: QuotaLimits;
  canManage: boolean;
  actions: QuotaActions;
  onChanged: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const usage = agent.usage;
  const part = (label: string, used: number, limit: number | null, money = false) => (
    <span className={limit !== null && used >= limit ? "font-semibold text-danger" : "text-muted"}>
      {label} {money ? used.toFixed(2) : used} /{" "}
      {limit === null ? "∞" : money ? limit.toFixed(2) : limit}
    </span>
  );
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-ink">{agent.name}</span>
        <span className="text-xs text-subtle">{agent.department}</span>
        {agent.halted ? <Badge tone="danger">À l&apos;arrêt</Badge> : null}
        {agent.violations24h > 0 ? (
          <Badge tone="warning">{agent.violations24h} dépassement(s) / 24 h</Badge>
        ) : null}
        {FIELDS.some((f) => agent.overrides[f.key] !== null) ? (
          <Badge tone="brand">Réglage propre</Badge>
        ) : null}
      </div>
      <p className="mt-1 flex flex-wrap gap-x-4 text-xs">
        {part("Appels/h", usage.callsLastHour, agent.limits.callsPerHour)}
        {part("Outils/h", usage.toolCallsLastHour, agent.limits.toolCallsPerHour)}
        {part("Missions", usage.activeMissions, agent.limits.activeMissions)}
        {part("Aujourd'hui $", usage.spendTodayUsd, agent.limits.dailyBudgetUsd, true)}
      </p>
      {canManage ? (
        open ? (
          <LimitsForm
            initial={agent.overrides}
            placeholderFrom={defaults}
            canManage
            label="Enregistrer"
            onSave={(values) => actions.save(agent.agentId, values)}
            onSaved={async () => {
              setOpen(false);
              await onChanged();
            }}
          />
        ) : (
          <div className="mt-2">
            <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
              Régler
            </Button>
          </div>
        )
      ) : null}
    </li>
  );
}

function LimitsForm({
  initial,
  placeholderFrom,
  canManage,
  label,
  onSave,
  onSaved,
}: {
  initial: QuotaLimits;
  placeholderFrom: QuotaLimits | null;
  canManage: boolean;
  label: string;
  onSave: (values: QuotaWrite) => Promise<ActionResult<{ ok: true }>>;
  onSaved: () => Promise<void>;
}) {
  const { toast } = useToast();
  const [values, setValues] = useState<Record<keyof QuotaLimits, string>>({
    callsPerHour: text(initial.callsPerHour),
    toolCallsPerHour: text(initial.toolCallsPerHour),
    activeMissions: text(initial.activeMissions),
    dailyBudgetUsd: text(initial.dailyBudgetUsd),
  });
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = () => {
    const body = toWrite(values);
    if (typeof body === "string") {
      setError(body);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await onSave(body);
      if (result.ok) {
        toast({ title: "Quotas enregistrés", tone: "success" });
        await onSaved();
      } else setError(result.message);
    });
  };

  return (
    <div className="mt-3 flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {FIELDS.map(({ key, label: fieldLabel, step }) => (
          <TextField
            key={key}
            label={fieldLabel}
            inputMode="decimal"
            {...(step ? { step } : {})}
            value={values[key]}
            disabled={!canManage}
            placeholder={
              placeholderFrom
                ? placeholderFrom[key] === null
                  ? "Illimité (défaut)"
                  : `Défaut : ${placeholderFrom[key]}`
                : "Illimité"
            }
            onChange={(event) => setValues((v) => ({ ...v, [key]: event.target.value }))}
          />
        ))}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      {canManage ? (
        <div>
          <Button loading={pending} onClick={submit}>
            {label}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
