"use client";

import {
  WORKFLOW_RUN_STATUS_LABELS,
  type ConnectorTest,
  type IntegrationsOverview,
  type McpServer,
  type McpServerWrite,
  type WorkflowDefinition,
  type WorkflowDefinitionWrite,
  type WorkflowRun,
  type WorkflowRunList,
  type WorkflowRunStatus,
} from "@primeo/shared";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  StatCard,
  Switch,
  Textarea,
  TextField,
  useToast,
  type Tone,
} from "@primeo/ui";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { dateTime } from "@/components/executive/common";

type Done = ActionResult<{ ok: true }>;
export interface IntegrationsActions {
  refresh: () => Promise<ActionResult<IntegrationsOverview>>;
  listRuns: (status?: string) => Promise<ActionResult<WorkflowRunList>>;
  getRun: (id: string) => Promise<ActionResult<WorkflowRun>>;
  testN8n: () => Promise<ActionResult<ConnectorTest>>;
  testZoho: () => Promise<ActionResult<ConnectorTest>>;
  saveWorkflow: (id: string | null, body: WorkflowDefinitionWrite) => Promise<Done>;
  deleteWorkflow: (id: string) => Promise<Done>;
  runWorkflow: (
    slug: string,
    input: Record<string, unknown>,
  ) => Promise<ActionResult<{ runId: string }>>;
  cancelRun: (id: string) => Promise<Done>;
  saveMcpServer: (id: string | null, body: McpServerWrite) => Promise<Done>;
  deleteMcpServer: (id: string) => Promise<Done>;
  discoverMcp: (id: string) => Promise<ActionResult<ConnectorTest>>;
}

const runTone = (status: WorkflowRunStatus): Tone =>
  status === "succeeded"
    ? "success"
    : status === "failed"
      ? "danger"
      : status === "cancelled"
        ? "neutral"
        : "brand";

const csv = (value: string) =>
  value
    .split(/[,\n]/)
    .map((v) => v.trim())
    .filter(Boolean);

/** Page « Intégrations » : connecteurs, catalogue de workflows n8n, exécutions, serveurs MCP. */
export function IntegrationsCenter({
  initial,
  initialRuns,
  canManage,
  actions,
}: {
  initial: IntegrationsOverview;
  initialRuns: WorkflowRunList;
  canManage: boolean;
  actions: IntegrationsActions;
}) {
  const { toast } = useToast();
  const [overview, setOverview] = useState(initial);
  const [runs, setRuns] = useState(initialRuns);
  const [error, setError] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, ConnectorTest>>({});
  const [pending, startTransition] = useTransition();

  const reload = () =>
    startTransition(async () => {
      const [o, r] = await Promise.all([actions.refresh(), actions.listRuns()]);
      if (o.ok) setOverview(o.data);
      if (r.ok) setRuns(r.data);
      setError(o.ok && r.ok ? null : "Actualisation impossible.");
    });

  const guard = (task: () => Promise<Done>, success: string, after?: () => void) =>
    startTransition(async () => {
      const result = await task();
      if (result.ok) {
        toast({ title: success, tone: "success" });
        setError(null);
        after?.();
        reload();
      } else setError(result.message);
    });

  const test = (key: string, task: () => Promise<ActionResult<ConnectorTest>>) =>
    startTransition(async () => {
      const result = await task();
      if (result.ok) setTests((t) => ({ ...t, [key]: result.data }));
      else setError(result.message);
    });

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Workflows en cours" value={overview.runs.running} />
        <StatCard label="Réussis sur 24 h" value={overview.runs.succeeded24h} />
        <StatCard label="Échecs sur 24 h" value={overview.runs.failed24h} />
        <StatCard
          label="Workflows actifs"
          value={overview.workflows.filter((w) => w.isEnabled).length}
        />
      </div>
      {error ? <Alert tone="danger">{error}</Alert> : null}

      <Card>
        <CardHeader
          title="Connecteurs"
          description="Les clés restent dans l'environnement de l'API ou dans le coffre chiffré : elles ne sont jamais affichées."
        />
        <CardBody>
          <ul className="grid gap-3 md:grid-cols-3">
            <Connector
              name="n8n"
              configured={overview.n8n.configured}
              detail={overview.n8n.baseUrlHost ?? overview.n8n.detail}
              warning={overview.n8n.configured ? overview.n8n.detail : null}
              result={tests.n8n}
              onTest={
                canManage && overview.n8n.configured
                  ? () => test("n8n", actions.testN8n)
                  : undefined
              }
              pending={pending}
            />
            <Connector
              name="Zoho (CRM, Books)"
              configured={overview.zoho.configured}
              detail={
                overview.zoho.dataCenter
                  ? `Centre de données : ${overview.zoho.dataCenter}`
                  : overview.zoho.detail
              }
              warning={overview.zoho.configured ? overview.zoho.detail : null}
              result={tests.zoho}
              onTest={
                canManage && overview.zoho.configured
                  ? () => test("zoho", actions.testZoho)
                  : undefined
              }
              pending={pending}
            />
            <Connector
              name="Coffre de secrets"
              configured={overview.vault.configured}
              detail={overview.vault.configured ? "Jetons des serveurs MCP" : overview.vault.detail}
              warning={null}
              result={undefined}
              onTest={undefined}
              pending={pending}
            />
          </ul>
        </CardBody>
      </Card>

      <WorkflowSection
        workflows={overview.workflows}
        canManage={canManage}
        n8nReady={overview.n8n.configured}
        actions={actions}
        guard={guard}
        pending={pending}
        onStarted={reload}
      />

      <RunsSection
        runs={runs}
        canManage={canManage}
        actions={actions}
        guard={guard}
        pending={pending}
        onReload={reload}
      />

      <McpSection
        servers={overview.mcpServers}
        canManage={canManage}
        actions={actions}
        guard={guard}
        pending={pending}
        onTest={(id) => test(`mcp-${id}`, () => actions.discoverMcp(id))}
        tests={tests}
      />
    </div>
  );
}

type Guard = (task: () => Promise<Done>, success: string, after?: () => void) => void;

function Connector({
  name,
  configured,
  detail,
  warning,
  result,
  onTest,
  pending,
}: {
  name: string;
  configured: boolean;
  detail: string | null;
  warning: string | null;
  result: ConnectorTest | undefined;
  onTest: (() => void) | undefined;
  pending: boolean;
}) {
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-line p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-ink">{name}</span>
        <Badge tone={configured ? "success" : "warning"} dot>
          {configured ? "Configuré" : "Non configuré"}
        </Badge>
      </div>
      {detail ? <p className="text-sm text-muted">{detail}</p> : null}
      {warning ? <p className="text-xs text-warning-ink">{warning}</p> : null}
      {result ? (
        <p
          className={`text-sm ${result.ok ? "text-success-ink" : "text-danger-ink"}`}
          role="status"
        >
          {result.ok ? "✔ " : "✘ "}
          {result.message}
        </p>
      ) : null}
      {onTest ? (
        <div>
          <Button size="sm" variant="secondary" onClick={onTest} loading={pending}>
            Tester la connexion
          </Button>
        </div>
      ) : null}
    </li>
  );
}

// ------------------------------------------------------------------ Workflows
interface WorkflowDraft {
  id: string | null;
  slug: string;
  name: string;
  description: string;
  webhookPath: string;
  fields: string;
  timeoutSeconds: string;
  isEnabled: boolean;
}
const emptyWorkflow: WorkflowDraft = {
  id: null,
  slug: "",
  name: "",
  description: "",
  webhookPath: "primeo/",
  fields: "",
  timeoutSeconds: "120",
  isEnabled: true,
};

/** Champs saisis « nom:type:obligatoire » (un par ligne), ex. `message:string:requis`. */
function parseFields(text: string): WorkflowDefinitionWrite["inputFields"] {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const [name = "", type = "string", flag] = line.split(":").map((p) => p.trim());
      return {
        name,
        type: (["string", "number", "boolean"].includes(type) ? type : "string") as "string",
        ...(flag === "requis" ? { required: true } : {}),
      };
    });
}
const fieldsText = (w: WorkflowDefinition) =>
  w.inputFields.map((f) => `${f.name}:${f.type}${f.required ? ":requis" : ""}`).join("\n");

function WorkflowSection({
  workflows,
  canManage,
  n8nReady,
  actions,
  guard,
  pending,
  onStarted,
}: {
  workflows: WorkflowDefinition[];
  canManage: boolean;
  n8nReady: boolean;
  actions: IntegrationsActions;
  guard: Guard;
  pending: boolean;
  onStarted: () => void;
}) {
  const { toast } = useToast();
  const [draft, setDraft] = useState<WorkflowDraft | null>(null);
  const [trial, setTrial] = useState<{ slug: string; json: string } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const save = () => {
    if (!draft) return;
    guard(
      () =>
        actions.saveWorkflow(draft.id, {
          slug: draft.slug.trim(),
          name: draft.name.trim(),
          description: draft.description.trim(),
          webhookPath: draft.webhookPath.trim(),
          inputFields: parseFields(draft.fields),
          timeoutSeconds: Number(draft.timeoutSeconds) || 120,
          isEnabled: draft.isEnabled,
        }),
      "Workflow enregistré.",
      () => setDraft(null),
    );
  };

  const launch = () => {
    if (!trial) return;
    let input: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(trial.json || "{}");
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error();
      input = parsed as Record<string, unknown>;
    } catch {
      setFormError('Les données doivent former un objet JSON, par exemple {"message": "Bonjour"}.');
      return;
    }
    setFormError(null);
    startTransition(async () => {
      const result = await actions.runWorkflow(trial.slug, input);
      if (result.ok) {
        toast({ title: "Workflow mis en file", tone: "success" });
        setTrial(null);
        onStarted();
      } else setFormError(result.message);
    });
  };

  return (
    <Card>
      <CardHeader
        title="Workflows n8n"
        description="Catalogue des workflows que les agents peuvent déclencher. Chaque appel est signé ; seuls les agents à qui vous avez accordé « Déclencher un workflow » et ce workflow précis peuvent le lancer."
        actions={
          canManage ? (
            <Button
              size="sm"
              onClick={() => {
                setDraft({ ...emptyWorkflow });
                setFormError(null);
              }}
            >
              Déclarer un workflow
            </Button>
          ) : null
        }
      />
      <CardBody>
        {workflows.length === 0 ? (
          <EmptyState
            icon="settings"
            title="Aucun workflow déclaré"
            description="Importez le workflow pilote (integrations/n8n) dans n8n, puis déclarez-le ici avec le chemin de son webhook."
          />
        ) : (
          <ul className="flex flex-col gap-3">
            {workflows.map((w) => (
              <li key={w.id} className="flex flex-col gap-2 rounded-lg border border-line p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-ink">{w.name}</span>
                    <Badge tone={w.isEnabled ? "success" : "neutral"}>
                      {w.isEnabled ? "Actif" : "Désactivé"}
                    </Badge>
                    <code className="text-xs text-subtle">{w.slug}</code>
                  </span>
                  {canManage ? (
                    <span className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!w.isEnabled || !n8nReady}
                        onClick={() => {
                          setTrial({ slug: w.slug, json: "{}" });
                          setFormError(null);
                        }}
                      >
                        Essayer
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          setDraft({
                            id: w.id,
                            slug: w.slug,
                            name: w.name,
                            description: w.description,
                            webhookPath: w.webhookPath,
                            fields: fieldsText(w),
                            timeoutSeconds: String(w.timeoutSeconds),
                            isEnabled: w.isEnabled,
                          })
                        }
                      >
                        Modifier
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          if (
                            window.confirm(
                              `Retirer « ${w.name} » ? (Désactivé s'il a un historique.)`,
                            )
                          ) {
                            guard(() => actions.deleteWorkflow(w.id), "Workflow retiré.");
                          }
                        }}
                      >
                        Retirer
                      </Button>
                    </span>
                  ) : null}
                </div>
                <p className="text-sm text-muted">{w.description}</p>
                <p className="text-xs text-subtle">
                  Webhook : <code>{w.webhookPath}</code> · délai {w.timeoutSeconds} s · champs :{" "}
                  {w.inputFields.length
                    ? w.inputFields
                        .map((f) => `${f.name} (${f.type}${f.required ? ", requis" : ""})`)
                        .join(", ")
                    : "aucun"}
                </p>
              </li>
            ))}
          </ul>
        )}

        {trial ? (
          <div className="mt-4 flex flex-col gap-3 rounded-lg border border-brand/30 bg-brand-soft p-4">
            <p className="font-semibold text-ink">Essayer « {trial.slug} »</p>
            <Textarea
              label="Données (JSON)"
              value={trial.json}
              onChange={(e) => setTrial({ ...trial, json: e.target.value })}
              rows={4}
              hint="Un essai du PDG appelle réellement n8n : le workflow s'exécute pour de bon."
            />
            {formError ? <Alert tone="danger">{formError}</Alert> : null}
            <div className="flex gap-2">
              <Button onClick={launch} loading={pending}>
                Lancer
              </Button>
              <Button variant="ghost" onClick={() => setTrial(null)}>
                Annuler
              </Button>
            </div>
          </div>
        ) : null}

        {draft ? (
          <div className="mt-4 flex flex-col gap-3 rounded-lg border border-line p-4">
            <p className="font-semibold text-ink">
              {draft.id ? "Modifier le workflow" : "Déclarer un workflow"}
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              <TextField
                label="Identifiant"
                value={draft.slug}
                required
                hint="Minuscules, chiffres et tirets : notifier-equipe"
                onChange={(e) => setDraft({ ...draft, slug: e.target.value })}
              />
              <TextField
                label="Nom"
                value={draft.name}
                required
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
              <TextField
                label="Chemin du webhook n8n"
                value={draft.webhookPath}
                required
                hint="Adresse appelée : {N8N_BASE_URL}/webhook/{chemin}"
                onChange={(e) => setDraft({ ...draft, webhookPath: e.target.value })}
              />
              <TextField
                label="Délai maximal (secondes)"
                value={draft.timeoutSeconds}
                inputMode="numeric"
                onChange={(e) => setDraft({ ...draft, timeoutSeconds: e.target.value })}
              />
            </div>
            <Textarea
              label="Description (lue par les agents)"
              value={draft.description}
              required
              rows={2}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
            />
            <Textarea
              label="Champs attendus"
              value={draft.fields}
              rows={3}
              hint="Un par ligne : nom:type[:requis], type = string, number ou boolean. Exemple : message:string:requis"
              onChange={(e) => setDraft({ ...draft, fields: e.target.value })}
            />
            <Switch
              label="Workflow actif"
              checked={draft.isEnabled}
              onCheckedChange={(v) => setDraft({ ...draft, isEnabled: v })}
            />
            <div className="flex gap-2">
              <Button onClick={save} loading={pending}>
                Enregistrer
              </Button>
              <Button variant="ghost" onClick={() => setDraft(null)}>
                Annuler
              </Button>
            </div>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}

// ------------------------------------------------------------------ Exécutions
function RunsSection({
  runs,
  canManage,
  actions,
  guard,
  pending,
  onReload,
}: {
  runs: WorkflowRunList;
  canManage: boolean;
  actions: IntegrationsActions;
  guard: Guard;
  pending: boolean;
  onReload: () => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <Card>
      <CardHeader
        title="Exécutions récentes"
        description="Qui a demandé quel workflow, avec quel résultat. Un workflow asynchrone reste « en cours » jusqu'au rappel signé de n8n."
        actions={
          <Button size="sm" variant="secondary" onClick={onReload} loading={pending}>
            Actualiser
          </Button>
        }
      />
      <CardBody>
        {runs.items.length === 0 ? (
          <p className="text-sm text-muted">Aucune exécution pour le moment.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {runs.items.map((run) => (
              <li key={run.id} className="rounded-lg border border-line p-3">
                <button
                  type="button"
                  className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
                  aria-expanded={openId === run.id}
                  onClick={() => setOpenId(openId === run.id ? null : run.id)}
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge tone={runTone(run.status)} dot>
                      {WORKFLOW_RUN_STATUS_LABELS[run.status]}
                    </Badge>
                    <span className="font-medium text-ink">
                      {run.workflow?.name ?? "Workflow supprimé"}
                    </span>
                    <span className="text-xs text-subtle">
                      {run.agent ? `par ${run.agent.name}` : "par le PDG"} ·{" "}
                      {dateTime(run.createdAt)}
                      {run.awaitingCallback ? " · en attente du rappel n8n" : ""}
                    </span>
                  </span>
                  <span className="text-sm text-brand-ink underline">
                    {openId === run.id ? "Masquer" : "Détails"}
                  </span>
                </button>
                {openId === run.id ? (
                  <div className="mt-3 flex flex-col gap-2 text-sm">
                    {run.error ? <Alert tone="danger">{run.error}</Alert> : null}
                    <p className="text-xs text-subtle">
                      Tentatives : {run.attempts} · début {dateTime(run.startedAt)} · fin{" "}
                      {dateTime(run.finishedAt)}
                    </p>
                    <p className="font-medium text-ink">Données envoyées</p>
                    <pre className="max-h-48 overflow-auto rounded bg-surface-muted p-2 text-xs">
                      {JSON.stringify(run.input ?? {}, null, 2)}
                    </pre>
                    {run.output !== undefined && run.output !== null ? (
                      <>
                        <p className="font-medium text-ink">Résultat</p>
                        <pre className="max-h-64 overflow-auto rounded bg-surface-muted p-2 text-xs">
                          {JSON.stringify(run.output, null, 2)}
                        </pre>
                      </>
                    ) : null}
                    {canManage && (run.status === "queued" || run.status === "running") ? (
                      <div>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            guard(() => actions.cancelRun(run.id), "Exécution annulée.")
                          }
                        >
                          Annuler l&apos;exécution
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

// ------------------------------------------------------------------ MCP
interface McpDraft {
  id: string | null;
  slug: string;
  name: string;
  url: string;
  secretName: string;
  readTools: string;
  actionTools: string;
  isEnabled: boolean;
}
const emptyMcp: McpDraft = {
  id: null,
  slug: "",
  name: "",
  url: "https://",
  secretName: "",
  readTools: "",
  actionTools: "",
  isEnabled: true,
};

function McpSection({
  servers,
  canManage,
  actions,
  guard,
  pending,
  onTest,
  tests,
}: {
  servers: McpServer[];
  canManage: boolean;
  actions: IntegrationsActions;
  guard: Guard;
  pending: boolean;
  onTest: (id: string) => void;
  tests: Record<string, ConnectorTest>;
}) {
  const [draft, setDraft] = useState<McpDraft | null>(null);
  const save = () => {
    if (!draft) return;
    const read = csv(draft.readTools);
    const action = csv(draft.actionTools).filter((t) => !read.includes(t));
    guard(
      () =>
        actions.saveMcpServer(draft.id, {
          slug: draft.slug.trim(),
          name: draft.name.trim(),
          url: draft.url.trim(),
          ...(draft.secretName.trim() ? { secretName: draft.secretName.trim() } : {}),
          allowedTools: [...read, ...action],
          readTools: read,
          isEnabled: draft.isEnabled,
        }),
      "Serveur MCP enregistré.",
      () => setDraft(null),
    );
  };
  return (
    <Card>
      <CardHeader
        title="Serveurs MCP"
        description="Outils externes (Model Context Protocol). HTTPS public uniquement ; seuls les outils que vous listez sont appelables. Les outils « lecture » sont utilisables en autonomie, les outils « action » demandent une validation."
        actions={
          canManage ? (
            <Button size="sm" onClick={() => setDraft({ ...emptyMcp })}>
              Déclarer un serveur
            </Button>
          ) : null
        }
      />
      <CardBody>
        {servers.length === 0 ? (
          <EmptyState
            icon="settings"
            title="Aucun serveur MCP"
            description="Déclarez un serveur pour donner à vos directeurs de nouveaux outils."
          />
        ) : (
          <ul className="flex flex-col gap-3">
            {servers.map((s) => {
              const check = tests[`mcp-${s.id}`];
              return (
                <li key={s.id} className="flex flex-col gap-2 rounded-lg border border-line p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-ink">{s.name}</span>
                      <code className="text-xs text-subtle">{s.slug}</code>
                      <Badge
                        tone={
                          s.lastStatus === "ok"
                            ? "success"
                            : s.lastStatus === "error"
                              ? "danger"
                              : "neutral"
                        }
                        dot
                      >
                        {s.lastStatus === "ok"
                          ? "Joignable"
                          : s.lastStatus === "error"
                            ? "Erreur"
                            : "Non testé"}
                      </Badge>
                      {!s.isEnabled ? <Badge tone="neutral">Désactivé</Badge> : null}
                    </span>
                    {canManage ? (
                      <span className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={pending}
                          onClick={() => onTest(s.id)}
                        >
                          Tester
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            setDraft({
                              id: s.id,
                              slug: s.slug,
                              name: s.name,
                              url: s.url,
                              secretName: s.secretName ?? "",
                              readTools: s.readTools.join(", "),
                              actionTools: s.allowedTools
                                .filter((t) => !s.readTools.includes(t))
                                .join(", "),
                              isEnabled: s.isEnabled,
                            })
                          }
                        >
                          Modifier
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            if (window.confirm(`Retirer le serveur « ${s.name} » ?`))
                              guard(() => actions.deleteMcpServer(s.id), "Serveur retiré.");
                          }}
                        >
                          Retirer
                        </Button>
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs text-subtle">
                    {s.url}
                    {s.hasSecret ? ` · jeton « ${s.secretName} » (coffre)` : " · sans jeton"}
                  </p>
                  <p className="text-xs text-subtle">
                    Lecture : {s.readTools.join(", ") || "aucun"} · Action :{" "}
                    {s.allowedTools.filter((t) => !s.readTools.includes(t)).join(", ") || "aucun"}
                  </p>
                  {s.lastError ? <p className="text-xs text-danger-ink">{s.lastError}</p> : null}
                  {check ? (
                    <p
                      className={`text-sm ${check.ok ? "text-success-ink" : "text-danger-ink"}`}
                      role="status"
                    >
                      {check.ok ? "✔ " : "✘ "}
                      {check.message}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {draft ? (
          <div className="mt-4 flex flex-col gap-3 rounded-lg border border-line p-4">
            <p className="font-semibold text-ink">
              {draft.id ? "Modifier le serveur MCP" : "Déclarer un serveur MCP"}
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              <TextField
                label="Identifiant"
                value={draft.slug}
                required
                onChange={(e) => setDraft({ ...draft, slug: e.target.value })}
              />
              <TextField
                label="Nom"
                value={draft.name}
                required
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
              <TextField
                label="Adresse (HTTPS)"
                value={draft.url}
                required
                onChange={(e) => setDraft({ ...draft, url: e.target.value })}
              />
              <TextField
                label="Nom du secret (coffre)"
                value={draft.secretName}
                hint="Jeton Bearer, enregistré dans le coffre (intégration « mcp »)."
                onChange={(e) => setDraft({ ...draft, secretName: e.target.value })}
              />
            </div>
            <Textarea
              label="Outils de lecture autorisés"
              rows={2}
              value={draft.readTools}
              hint="Séparés par des virgules."
              onChange={(e) => setDraft({ ...draft, readTools: e.target.value })}
            />
            <Textarea
              label="Outils d'action autorisés"
              rows={2}
              value={draft.actionTools}
              hint="Modifient un système externe : validation du PDG selon le niveau de l'agent."
              onChange={(e) => setDraft({ ...draft, actionTools: e.target.value })}
            />
            <Switch
              label="Serveur actif"
              checked={draft.isEnabled}
              onCheckedChange={(v) => setDraft({ ...draft, isEnabled: v })}
            />
            <div className="flex gap-2">
              <Button onClick={save} loading={pending}>
                Enregistrer
              </Button>
              <Button variant="ghost" onClick={() => setDraft(null)}>
                Annuler
              </Button>
            </div>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
