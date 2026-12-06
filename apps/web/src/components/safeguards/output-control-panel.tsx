"use client";

import {
  OUTPUT_RULE_MODES,
  OUTPUT_RULE_MODE_LABELS,
  type OutputCheckResult,
  type OutputRuleView,
  type OutputRuleWrite,
  type OutputRules,
  type OutputValidationEntry,
  type OutputValidationList,
} from "@primeo/shared";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  Select,
  StatCard,
  Textarea,
  useToast,
} from "@primeo/ui";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface OutputActions {
  saveRule: (rule: string, input: OutputRuleWrite) => Promise<ActionResult<{ ok: true }>>;
  refreshRules: () => Promise<ActionResult<OutputRules>>;
  check: (text: string) => Promise<ActionResult<OutputCheckResult>>;
  refreshEvents: (verdict?: "warn" | "block") => Promise<ActionResult<OutputValidationList>>;
}

const SURFACE_LABELS = {
  tool_input: "Action d'un agent",
  message: "Message",
  deliverable: "Livrable",
} as const;
const MODE_TONE = { block: "danger", warn: "warning", off: "neutral" } as const;
const date = (value: string) =>
  new Date(value).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

/** Contrôle automatique des sorties des agents : règles, essai d'un texte, sorties bloquées. */
export function OutputControlPanel({
  initialRules,
  initialEvents,
  canConfigure,
  actions,
}: {
  initialRules: OutputRules;
  initialEvents: OutputValidationList;
  canConfigure: boolean;
  actions: OutputActions;
}) {
  const [rules, setRules] = useState(initialRules);
  const [events, setEvents] = useState(initialEvents);
  const [filter, setFilter] = useState<"" | "block" | "warn">("");
  const [pending, startTransition] = useTransition();

  const reloadRules = async () => {
    const result = await actions.refreshRules();
    if (result.ok) setRules(result.data);
  };
  const loadEvents = (verdict: "" | "block" | "warn") => {
    setFilter(verdict);
    startTransition(async () => {
      const result = await actions.refreshEvents(verdict === "" ? undefined : verdict);
      if (result.ok) setEvents(result.data);
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Bloquées (24 h)" value={events.blocked24h} />
        <StatCard label="Signalées (24 h)" value={events.flagged24h} />
        <StatCard
          label="Règles actives"
          value={rules.rules.filter((r) => r.mode !== "off").length}
        />
      </div>

      <Card>
        <CardBody>
          <h3 className="text-base font-semibold text-ink">Règles de contrôle</h3>
          <p className="mt-1 text-sm text-muted">
            Appliquées avant qu&apos;une action d&apos;agent s&apos;exécute et avant l&apos;envoi
            d&apos;une réponse ou d&apos;un livrable. « Bloquer » empêche la sortie ; « Avertir » la
            laisse passer mais la signale. Ce sont des contrôles automatiques par motifs, pas une
            lecture intelligente du sens.
          </p>
          <ul className="mt-4 flex flex-col divide-y divide-line">
            {rules.rules.map((rule) => (
              <RuleRow
                key={rule.rule}
                rule={rule}
                canConfigure={canConfigure}
                actions={actions}
                onChanged={reloadRules}
              />
            ))}
          </ul>
        </CardBody>
      </Card>

      <CheckBox actions={actions} />

      <Card>
        <CardBody>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h3 className="text-base font-semibold text-ink">Sorties bloquées ou signalées</h3>
            <div className="w-48">
              <Select
                label="Filtre"
                value={filter}
                onChange={(event) => loadEvents(event.target.value as "" | "block" | "warn")}
              >
                <option value="">Toutes</option>
                <option value="block">Bloquées</option>
                <option value="warn">Signalées</option>
              </Select>
            </div>
          </div>
          {events.items.length === 0 ? (
            <p className="mt-3 text-sm text-muted">
              {pending ? "Chargement…" : "Aucune sortie bloquée ni signalée."}
            </p>
          ) : (
            <ul className="mt-3 flex flex-col divide-y divide-line">
              {events.items.map((entry) => (
                <EventRow key={entry.id} entry={entry} />
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}

function EventRow({ entry }: { entry: OutputValidationEntry }) {
  return (
    <li className="flex flex-col gap-1 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={entry.verdict === "block" ? "danger" : "warning"}>
          {entry.verdict === "block" ? "Bloquée" : "Signalée"}
        </Badge>
        <span className="font-medium text-ink">{entry.agentName ?? "Système"}</span>
        <span className="text-subtle">
          {SURFACE_LABELS[entry.surface]} · {entry.subject} · {date(entry.createdAt)}
        </span>
      </div>
      <ul className="list-disc pl-5 text-muted">
        {entry.findings.map((finding, index) => (
          <li key={index}>{finding.message}</li>
        ))}
      </ul>
      {entry.excerpt ? <p className="text-xs italic text-subtle">« {entry.excerpt} »</p> : null}
    </li>
  );
}

function RuleRow({
  rule,
  canConfigure,
  actions,
  onChanged,
}: {
  rule: OutputRuleView;
  canConfigure: boolean;
  actions: OutputActions;
  onChanged: () => Promise<void>;
}) {
  const { toast } = useToast();
  const [mode, setMode] = useState(rule.mode);
  const [paramsText, setParamsText] = useState(JSON.stringify(rule.params, null, 2));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const hasParams = Object.keys(rule.params).length > 0;
  const dirty = mode !== rule.mode || paramsText !== JSON.stringify(rule.params, null, 2);

  const save = () => {
    let params: Record<string, unknown> = {};
    if (hasParams) {
      try {
        const parsed: unknown = JSON.parse(paramsText);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
          throw new Error("objet attendu");
        }
        params = parsed as Record<string, unknown>;
      } catch {
        setError("Les paramètres doivent être un objet JSON valide.");
        return;
      }
    }
    setError(null);
    startTransition(async () => {
      const result = await actions.saveRule(rule.rule, { mode, params });
      if (result.ok) {
        toast({ title: `Règle « ${rule.title} » enregistrée`, tone: "success" });
        await onChanged();
      } else setError(result.message);
    });
  };

  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-ink">{rule.title}</span>
        <Badge tone={MODE_TONE[rule.mode]}>{OUTPUT_RULE_MODE_LABELS[rule.mode]}</Badge>
        <span className="text-xs text-subtle">
          {rule.surfaces.map((s) => SURFACE_LABELS[s]).join(" · ")}
        </span>
      </div>
      <p className="text-sm text-muted">{rule.description}</p>
      {canConfigure ? (
        <div className="flex flex-col gap-2">
          <div className="max-w-xs">
            <Select
              label="Mode"
              value={mode}
              onChange={(event) => setMode(event.target.value as typeof mode)}
            >
              {OUTPUT_RULE_MODES.map((m) => (
                <option key={m} value={m}>
                  {OUTPUT_RULE_MODE_LABELS[m]}
                </option>
              ))}
            </Select>
          </div>
          {hasParams ? (
            <Textarea
              label="Paramètres (JSON)"
              rows={3}
              value={paramsText}
              onChange={(event) => setParamsText(event.target.value)}
              {...(rule.paramsHelp ? { hint: rule.paramsHelp } : {})}
            />
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          {dirty ? (
            <div>
              <Button size="sm" loading={pending} onClick={save}>
                Enregistrer
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function CheckBox({ actions }: { actions: OutputActions }) {
  const [text, setText] = useState("");
  const [result, setResult] = useState<OutputCheckResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const run = () => {
    setError(null);
    startTransition(async () => {
      const response = await actions.check(text);
      if (response.ok) setResult(response.data);
      else {
        setResult(null);
        setError(response.message);
      }
    });
  };
  return (
    <Card>
      <CardBody>
        <h3 className="text-base font-semibold text-ink">Essayer un texte</h3>
        <p className="mt-1 text-sm text-muted">
          Teste un texte contre les règles actuelles. Rien n&apos;est enregistré.
        </p>
        <div className="mt-3">
          <Textarea
            label="Texte à contrôler"
            rows={3}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        <div className="mt-3">
          <Button variant="secondary" loading={pending} disabled={text.trim() === ""} onClick={run}>
            Contrôler
          </Button>
        </div>
        {error ? (
          <p role="alert" className="mt-2 text-sm text-danger">
            {error}
          </p>
        ) : null}
        {result ? (
          <div className="mt-3">
            <Alert
              tone={
                result.verdict === "block"
                  ? "danger"
                  : result.verdict === "warn"
                    ? "warning"
                    : "success"
              }
              title={
                result.verdict === "block"
                  ? "Sortie bloquée"
                  : result.verdict === "warn"
                    ? "Sortie signalée"
                    : "Sortie conforme"
              }
            >
              {result.findings.length === 0 ? (
                "Aucune anomalie détectée."
              ) : (
                <ul className="list-disc pl-5">
                  {result.findings.map((finding, index) => (
                    <li key={index}>{finding.message}</li>
                  ))}
                </ul>
              )}
            </Alert>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
