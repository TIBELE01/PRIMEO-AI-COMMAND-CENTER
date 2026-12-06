"use client";

import {
  TOOL_EXECUTION_STATUS_LABELS,
  type ToolLimit,
  type ToolLog,
  type ToolSimulationResult,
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
  Switch,
  Textarea,
  TextField,
  useToast,
} from "@primeo/ui";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface ToolLogActions {
  refresh: (query: Record<string, string | number>) => Promise<ActionResult<ToolLog>>;
  saveLimit: (
    capability: string,
    input: { maxPerMinute: number; maxPerHour: number; isEnabled: boolean },
  ) => Promise<ActionResult<unknown>>;
  simulate: (input: {
    agentId: string;
    tool: string;
    arguments: Record<string, unknown>;
  }) => Promise<ActionResult<ToolSimulationResult>>;
}

const TONE = {
  started: "neutral",
  ok: "success",
  error: "danger",
  denied: "danger",
  rate_limited: "warning",
  pending_approval: "warning",
  simulated: "brand",
  simulation_failed: "warning",
} as const;

const time = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "medium" });

/** Journal des appels d'outils, limites de fréquence et simulateur (dry-run). */
export function ToolLogBoard({
  initial,
  agents,
  tools,
  canManage,
  canSimulate,
  actions,
}: {
  initial: ToolLog;
  agents: { id: string; name: string }[];
  tools: { name: string; title: string; effect: "read" | "write" }[];
  canManage: boolean;
  canSimulate: boolean;
  actions: ToolLogActions;
}) {
  const [log, setLog] = useState(initial);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoading] = useTransition();

  const reload = (nextStatus = status) =>
    startLoading(async () => {
      setError(null);
      const result = await actions.refresh({
        limit: 60,
        ...(nextStatus ? { status: nextStatus } : {}),
      });
      if (result.ok) setLog(result.data);
      else setError(result.message);
    });

  return (
    <div className="flex flex-col gap-6">
      <Alert tone="info" title="Aucun outil sans passer par le registre">
        Chaque appel d&apos;un agent est validé (périmètre, arguments), limité en fréquence puis
        journalisé ici. Une action qui modifie des données est d&apos;abord simulée (dry-run) ; si
        la simulation la refuse, elle n&apos;est pas exécutée. Le journal ne peut ni être modifié ni
        effacé.
      </Alert>
      {canSimulate ? (
        <Simulator
          agents={agents}
          tools={tools}
          simulate={actions.simulate}
          onDone={() => reload()}
        />
      ) : null}
      <Card>
        <CardHeader
          title="Limites de fréquence"
          description="Appels réels par agent et par outil. Les simulations ne comptent pas."
        />
        <CardBody>
          <ul className="flex flex-col divide-y divide-line">
            {log.limits.map((limit) => (
              <LimitRow
                key={limit.capability}
                limit={limit}
                canManage={canManage}
                save={actions.saveLimit}
              />
            ))}
          </ul>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Journal d'exécution" />
        <CardBody>
          <div className="max-w-xs">
            <Select
              label="Filtrer par issue"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                reload(event.target.value);
              }}
            >
              <option value="">Toutes</option>
              {Object.entries(TOOL_EXECUTION_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </div>
          {error ? <Alert tone="danger">{error}</Alert> : null}
          {log.items.length === 0 ? (
            <EmptyState
              icon="activity"
              title="Aucun appel enregistré"
              description="Les appels d'outils des agents apparaîtront ici."
            />
          ) : (
            <ul className="flex flex-col divide-y divide-line" aria-busy={loading}>
              {log.items.map((item) => (
                <li key={item.id} className="flex flex-col gap-1 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={TONE[item.status]}>
                      {TOOL_EXECUTION_STATUS_LABELS[item.status]}
                    </Badge>
                    <span className="font-mono text-sm text-ink">{item.tool}</span>
                    <Badge tone={item.mode === "dry_run" ? "brand" : "neutral"}>
                      {item.mode === "dry_run" ? "simulation" : "réel"}
                    </Badge>
                    <span className="text-xs text-subtle">
                      {item.agentName ?? "—"} · {time(item.createdAt)}
                      {item.durationMs !== null ? ` · ${item.durationMs} ms` : ""}
                    </span>
                  </div>
                  {item.resultSummary || item.error ? (
                    <p className="text-sm text-muted">{item.error ?? item.resultSummary}</p>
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

function LimitRow({
  limit,
  canManage,
  save,
}: {
  limit: ToolLimit;
  canManage: boolean;
  save: ToolLogActions["saveLimit"];
}) {
  const { toast } = useToast();
  const [draft, setDraft] = useState({
    perMinute: String(limit.maxPerMinute),
    perHour: String(limit.maxPerHour),
    enabled: limit.isEnabled,
  });
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const submit = () =>
    startTransition(async () => {
      setError(null);
      const result = await save(limit.capability, {
        maxPerMinute: Number(draft.perMinute),
        maxPerHour: Number(draft.perHour),
        isEnabled: draft.enabled,
      });
      if (result.ok) toast({ title: "Limite enregistrée", tone: "success" });
      else setError(result.message);
    });
  return (
    <li className="flex flex-col gap-3 py-3 sm:flex-row sm:items-end">
      <div className="min-w-0 flex-1">
        <p className="font-mono text-sm text-ink">{limit.tool ?? limit.capability}</p>
        <p className="text-xs text-subtle">
          {limit.callsLastHour} appel(s) réel(s) sur 1 h · {limit.deniedLastDay} refus sur 24 h
        </p>
        {error ? <p className="text-xs text-danger-ink">{error}</p> : null}
      </div>
      <TextField
        label="Par minute"
        type="number"
        className="w-24"
        value={draft.perMinute}
        disabled={!canManage}
        onChange={(event) => setDraft({ ...draft, perMinute: event.target.value })}
      />
      <TextField
        label="Par heure"
        type="number"
        className="w-24"
        value={draft.perHour}
        disabled={!canManage}
        onChange={(event) => setDraft({ ...draft, perHour: event.target.value })}
      />
      <Switch
        label="Actif"
        checked={draft.enabled}
        disabled={!canManage}
        onCheckedChange={(enabled) => setDraft({ ...draft, enabled })}
      />
      {canManage ? (
        <Button size="sm" variant="secondary" onClick={submit} loading={pending}>
          Enregistrer
        </Button>
      ) : null}
    </li>
  );
}

function Simulator({
  agents,
  tools,
  simulate,
  onDone,
}: {
  agents: { id: string; name: string }[];
  tools: { name: string; title: string; effect: "read" | "write" }[];
  simulate: ToolLogActions["simulate"];
  onDone: () => void;
}) {
  const [agentId, setAgentId] = useState(agents[0]?.id ?? "");
  const [tool, setTool] = useState(
    tools.find((t) => t.effect === "write")?.name ?? tools[0]?.name ?? "",
  );
  const [args, setArgs] = useState(
    '{\n  "title": "Préparer le budget 2027",\n  "priority": "high"\n}',
  );
  const [result, setResult] = useState<ToolSimulationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const run = () => {
    setError(null);
    setResult(null);
    let parsed: Record<string, unknown>;
    try {
      const value: unknown = JSON.parse(args || "{}");
      if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error();
      parsed = value as Record<string, unknown>;
    } catch {
      setError("Les arguments doivent être un objet JSON valide.");
      return;
    }
    startTransition(async () => {
      const response = await simulate({ agentId, tool, arguments: parsed });
      if (response.ok) {
        setResult(response.data);
        onDone();
      } else setError(response.message);
    });
  };

  return (
    <Card>
      <CardHeader
        title="Simulateur (dry-run)"
        description="Teste un appel comme le ferait un agent : mêmes contrôles, aucune modification."
      />
      <CardBody>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select
            label="Agent"
            value={agentId}
            onChange={(event) => setAgentId(event.target.value)}
          >
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </Select>
          <Select label="Outil" value={tool} onChange={(event) => setTool(event.target.value)}>
            {tools.map((item) => (
              <option key={item.name} value={item.name}>
                {item.name} {item.effect === "write" ? "(écriture)" : "(lecture)"}
              </option>
            ))}
          </Select>
        </div>
        <Textarea
          label="Arguments (JSON)"
          rows={5}
          value={args}
          onChange={(event) => setArgs(event.target.value)}
          className="font-mono"
        />
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <div>
          <Button onClick={run} loading={pending} disabled={!agentId || !tool}>
            Simuler
          </Button>
        </div>
        {result ? (
          <Alert
            tone={result.status === "simulated" ? "success" : "warning"}
            title={result.status === "simulated" ? "Simulation réussie" : "Appel non simulable"}
          >
            <p>{result.message}</p>
            {result.effects.length > 0 ? (
              <ul className="mt-1 list-disc pl-5">
                {result.effects.map((effect) => (
                  <li key={effect}>{effect}</li>
                ))}
              </ul>
            ) : null}
            {result.warnings.length > 0 ? (
              <p className="mt-1">⚠ {result.warnings.join(" · ")}</p>
            ) : null}
          </Alert>
        ) : null}
      </CardBody>
    </Card>
  );
}
