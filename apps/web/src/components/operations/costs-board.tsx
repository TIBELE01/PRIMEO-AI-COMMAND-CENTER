"use client";

import type { AiCostsOverview } from "@primeo/shared";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ProgressBar,
  Select,
  StatCard,
  TextField,
  useToast,
} from "@primeo/ui";
import Link from "next/link";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface CostsActions {
  refresh: (days: number) => Promise<ActionResult<AiCostsOverview>>;
  savePrice: (input: {
    provider: string;
    model: string;
    inputPerMillion: number;
    outputPerMillion: number;
    note?: string | undefined;
  }) => Promise<ActionResult<unknown>>;
}

const usd = (value: number) =>
  `${value.toLocaleString("fr-FR", { minimumFractionDigits: value < 1 ? 4 : 2, maximumFractionDigits: value < 1 ? 4 : 2 })} $`;
const int = (value: number) => Math.round(value).toLocaleString("fr-FR");
const OPERATIONS: Record<string, string> = {
  agent_invocation: "Réponses des agents",
  conversation_title: "Titres de conversation",
  memory_summary: "Résumés de mémoire",
};

/** Suivi budgétaire de la consommation d'IA de Primeo. Les coûts sont des estimations. */
export function CostsBoard({
  initial,
  canManage,
  actions,
}: {
  initial: AiCostsOverview;
  canManage: boolean;
  actions: CostsActions;
}) {
  const { toast } = useToast();
  const [data, setData] = useState(initial);
  const [days, setDays] = useState(String(initial.periodDays));
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoading] = useTransition();
  const [price, setPrice] = useState({ provider: "", model: "", input: "", output: "" });
  const [saving, startSaving] = useTransition();
  const { budget } = data;
  const maxDay = Math.max(...data.daily.map((d) => d.costUsd), 0.0001);

  const reload = (value: string) => {
    setDays(value);
    startLoading(async () => {
      const result = await actions.refresh(Number(value));
      if (result.ok) {
        setData(result.data);
        setError(null);
      } else setError(result.message);
    });
  };
  const submitPrice = () =>
    startSaving(async () => {
      const result = await actions.savePrice({
        provider: price.provider,
        model: price.model,
        inputPerMillion: Number(price.input),
        outputPerMillion: Number(price.output),
      });
      if (result.ok) {
        toast({ title: "Tarif enregistré", tone: "success" });
        reload(days);
        setPrice({ provider: "", model: "", input: "", output: "" });
      } else toast({ title: result.message, tone: "danger" });
    });

  return (
    <div className="flex flex-col gap-6">
      {budget.exceeded ? (
        <Alert tone="danger" title="Budget du mois dépassé">
          {usd(budget.spentUsd)} dépensés pour un budget de {usd(budget.budgetUsd)}.
          {budget.hardStop
            ? " L'arrêt strict est activé : les appels aux modèles sont suspendus."
            : ""}
        </Alert>
      ) : budget.warning ? (
        <Alert tone="warning" title={`Budget consommé à ${budget.percent} %`}>
          Seuil d&apos;alerte ({budget.alertPercent} %) atteint.
        </Alert>
      ) : null}
      <Card>
        <CardHeader
          title="Budget du mois"
          description="Budget, seuil d'alerte et arrêt strict se règlent dans Paramètres → Configuration."
        />
        <CardBody>
          {budget.budgetUsd > 0 ? (
            <ProgressBar
              label={`${usd(budget.spentUsd)} sur ${usd(budget.budgetUsd)}`}
              value={budget.percent ?? 0}
              tone={budget.exceeded ? "danger" : budget.warning ? "warning" : "brand"}
              showValue
            />
          ) : (
            <p className="text-sm text-muted">Aucun budget défini : pas d&apos;alerte.</p>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="Dépensé ce mois" value={usd(budget.spentUsd)} />
            <StatCard
              label="Projection fin de mois"
              value={usd(budget.projectedUsd ?? 0)}
              hint="Au rythme actuel"
            />
            <StatCard
              label="Appels (période)"
              value={int(data.totals.calls)}
              hint={`${data.totals.failedCalls} en échec`}
            />
            <StatCard
              label="Jetons (période)"
              value={int(data.totals.inputTokens + data.totals.outputTokens)}
              hint={`${int(data.totals.inputTokens)} entrée · ${int(data.totals.outputTokens)} sortie`}
            />
          </div>
          <div>
            <Link href="/settings" className="text-sm font-medium text-brand hover:underline">
              Modifier le budget
            </Link>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Évolution"
          description={`Coût estimé par jour — ${usd(data.totals.costUsd)} sur la période.`}
        />
        <CardBody>
          <div className="max-w-xs">
            <Select label="Période" value={days} onChange={(event) => reload(event.target.value)}>
              <option value="7">7 jours</option>
              <option value="30">30 jours</option>
              <option value="90">90 jours</option>
            </Select>
          </div>
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <div
            role="img"
            aria-label={`Coût journalier sur ${data.periodDays} jours, total ${usd(data.totals.costUsd)}`}
            aria-busy={loading}
            className="flex h-32 items-end gap-0.5"
          >
            {data.daily.map((day) => (
              <div
                key={day.day}
                title={`${day.day} : ${usd(day.costUsd)} (${day.calls} appels)`}
                className="min-h-px flex-1 rounded-t bg-brand/70"
                style={{ height: `${Math.max(2, (day.costUsd / maxDay) * 100)}%` }}
              />
            ))}
          </div>
        </CardBody>
      </Card>

      {data.totals.unpricedCalls > 0 ? (
        <Alert tone="warning" title="Appels non valorisés">
          {data.totals.unpricedCalls} appel(s) concernent un modèle sans tarif connu : leur coût est
          compté pour 0 $. Ajoutez le tarif ci-dessous.
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Breakdown
          title="Par modèle"
          rows={data.byModel.map((m) => ({
            key: `${m.provider}/${m.model}`,
            label: `${m.provider} · ${m.model}`,
            detail: `${int(m.calls)} appels · ${int(m.inputTokens + m.outputTokens)} jetons`,
            cost: m.costUsd,
            warn: !m.priced,
          }))}
        />
        <Breakdown
          title="Par agent"
          rows={data.byAgent.map((a) => ({
            key: a.agentId ?? "system",
            label: a.name,
            detail: `${int(a.calls)} appels · ${int(a.tokens)} jetons`,
            cost: a.costUsd,
          }))}
        />
        <Breakdown
          title="Par usage"
          rows={data.byOperation.map((o) => ({
            key: o.operation,
            label: OPERATIONS[o.operation] ?? o.operation,
            detail: `${int(o.calls)} appels`,
            cost: o.costUsd,
          }))}
        />
        <Breakdown
          title="Missions les plus coûteuses"
          rows={data.topMissions.map((m) => ({
            key: m.missionId,
            label: `${m.reference} — ${m.title}`,
            detail: `${int(m.calls)} appels`,
            cost: m.costUsd,
          }))}
        />
      </div>

      <Card>
        <CardHeader
          title="Tarifs utilisés"
          description="Dollars par million de jetons. Les coûts affichés sont des estimations : hors cache de prompt, et sous réserve que ces tarifs soient à jour."
        />
        <CardBody>
          <ul className="flex flex-col divide-y divide-line text-sm">
            {data.prices.map((p) => (
              <li
                key={`${p.provider}/${p.model}`}
                className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2"
              >
                <span className="font-medium text-ink">
                  {p.provider} · {p.model}
                </span>
                <span className="text-muted">
                  entrée {p.input_per_million} $ · sortie {p.output_per_million} $
                </span>
                {p.verified_at ? <Badge tone="neutral">relevé le {p.verified_at}</Badge> : null}
                {p.note ? <span className="w-full text-xs text-subtle">{p.note}</span> : null}
              </li>
            ))}
          </ul>
          {canManage ? (
            <form
              className="grid grid-cols-2 gap-3 sm:grid-cols-5 sm:items-end"
              onSubmit={(event) => {
                event.preventDefault();
                submitPrice();
              }}
            >
              <TextField
                label="Fournisseur"
                value={price.provider}
                onChange={(e) => setPrice({ ...price, provider: e.target.value })}
              />
              <TextField
                label="Modèle"
                value={price.model}
                onChange={(e) => setPrice({ ...price, model: e.target.value })}
              />
              <TextField
                label="Entrée $/M"
                type="number"
                step="0.01"
                value={price.input}
                onChange={(e) => setPrice({ ...price, input: e.target.value })}
              />
              <TextField
                label="Sortie $/M"
                type="number"
                step="0.01"
                value={price.output}
                onChange={(e) => setPrice({ ...price, output: e.target.value })}
              />
              <Button
                type="submit"
                loading={saving}
                disabled={!price.provider || !price.model || !price.input || !price.output}
              >
                Enregistrer
              </Button>
            </form>
          ) : null}
        </CardBody>
      </Card>
    </div>
  );
}

function Breakdown({
  title,
  rows,
}: {
  title: string;
  rows: { key: string; label: string; detail: string; cost: number; warn?: boolean }[];
}) {
  return (
    <Card>
      <CardHeader title={title} />
      <CardBody>
        {rows.length === 0 ? (
          <p className="text-sm text-muted">Aucune consommation sur la période.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {rows.map((row) => (
              <li key={row.key} className="flex items-baseline justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-ink">{row.label}</p>
                  <p className="text-xs text-subtle">{row.detail}</p>
                </div>
                <span className="shrink-0 text-sm tabular-nums text-ink">
                  {row.warn ? <Badge tone="warning">sans tarif</Badge> : usd(row.cost)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
