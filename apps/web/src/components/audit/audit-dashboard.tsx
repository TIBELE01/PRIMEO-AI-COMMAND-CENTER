"use client";

import {
  AUDIT_DECISIONS,
  AUDIT_DECISION_LABELS,
  AUDIT_OUTCOMES,
  AUDIT_OUTCOME_LABELS,
  PERMISSION_LEVEL_LABELS,
  describeAuditAction,
  type AuditEvent,
  type AuditIntegrity,
  type AuditList,
  type AuditQuery,
} from "@primeo/shared";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  EmptyState,
  Select,
  StatCard,
  TextField,
  useToast,
} from "@primeo/ui";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface AuditActions {
  refresh: (query: AuditQuery) => Promise<ActionResult<AuditList>>;
  verify: () => Promise<ActionResult<AuditIntegrity>>;
}

const PAGE_SIZE = 50;

/** Actions filtrables (préfixes inclus : « approval » couvre toutes les étapes d'une validation). */
const ACTION_OPTIONS: { value: string; label: string }[] = [
  { value: "approval", label: "Validations (toutes les étapes)" },
  { value: "approval.requested", label: "Demande de validation" },
  { value: "approval.decided", label: "Décision du PDG" },
  { value: "approval.vote_recorded", label: "Validation intermédiaire" },
  { value: "approval.executed", label: "Action approuvée exécutée" },
  { value: "approval.execution_failed", label: "Échec d'exécution" },
  { value: "approval.policy_changed", label: "Règle de validation modifiée" },
  { value: "agent.escalation_raised", label: "Blocage signalé" },
  { value: "tool", label: "Appels d'outils sensibles" },
  { value: "users", label: "Comptes et rôles" },
  { value: "files.downloaded", label: "Téléchargements de fichiers" },
  { value: "audit.exported", label: "Exports du journal" },
];

const DECISION_TONE = {
  validated: "success",
  refused: "danger",
  modification_requested: "accent",
  pending: "warning",
  executed: "success",
} as const;

const OUTCOME_TONE = {
  success: "success",
  denied: "danger",
  failed: "danger",
  pending_approval: "warning",
} as const;

interface FormState {
  from: string;
  to: string;
  agentId: string;
  action: string;
  outcome: string;
  decision: string;
  level: string;
  q: string;
}
const EMPTY: FormState = {
  from: "",
  to: "",
  agentId: "",
  action: "",
  outcome: "",
  decision: "",
  level: "",
  q: "",
};

/** Convertit le formulaire en filtres validés (jour entier, heure de Paris approximée en UTC). */
export function toAuditFilters(form: FormState): Omit<AuditQuery, "limit" | "offset"> {
  return {
    ...(form.from ? { from: new Date(`${form.from}T00:00:00`).toISOString() } : {}),
    ...(form.to ? { to: new Date(`${form.to}T23:59:59.999`).toISOString() } : {}),
    ...(form.agentId ? { agentId: form.agentId } : {}),
    ...(form.action ? { action: form.action } : {}),
    ...(form.outcome ? { outcome: form.outcome as AuditQuery["outcome"] } : {}),
    ...(form.decision ? { decision: form.decision as AuditQuery["decision"] } : {}),
    ...(form.level ? { level: Number(form.level) } : {}),
    ...(form.q.trim() ? { q: form.q.trim() } : {}),
  };
}

export const auditExportHref = (
  format: "csv" | "json",
  filters: Omit<AuditQuery, "limit" | "offset">,
): string => {
  const params = new URLSearchParams({ format });
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined) params.set(key, String(value));
  }
  return `/api/export/audit?${params.toString()}`;
};

const frDate = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "medium" });

/** Tableau de bord de sécurité : actions sensibles, filtres stricts, intégrité, export. */
export function AuditDashboard({
  initial,
  agents,
  canExport,
  actions,
}: {
  initial: AuditList;
  agents: { id: string; name: string }[];
  canExport: boolean;
  actions: AuditActions;
}) {
  const { toast } = useToast();
  const [form, setForm] = useState<FormState>(EMPTY);
  const [applied, setApplied] = useState<Omit<AuditQuery, "limit" | "offset">>({});
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [integrity, setIntegrity] = useState<AuditIntegrity | null>(null);
  const [loading, startLoading] = useTransition();
  const [verifying, startVerifying] = useTransition();

  const set = (key: keyof FormState) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  const load = (filters: Omit<AuditQuery, "limit" | "offset">, nextOffset: number) => {
    setError(null);
    startLoading(async () => {
      const result = await actions.refresh({ ...filters, limit: PAGE_SIZE, offset: nextOffset });
      if (result.ok) {
        setData(result.data);
        setApplied(filters);
        setOffset(nextOffset);
      } else setError(result.message);
    });
  };

  const verify = () =>
    startVerifying(async () => {
      const result = await actions.verify();
      if (result.ok) {
        setIntegrity(result.data);
        toast({
          title: result.data.intact
            ? "Journal intègre : aucune altération détectée"
            : "ALERTE : le journal a été altéré",
          tone: result.data.intact ? "success" : "danger",
        });
      } else setError(result.message);
    });

  const from = data.total === 0 ? 0 : offset + 1;
  const to = Math.min(offset + PAGE_SIZE, data.total);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Actions correspondant aux filtres" value={String(data.total)} />
        <Card>
          <CardBody>
            <p className="text-sm font-medium text-ink">Intégrité du journal</p>
            {integrity ? (
              <p className="mt-1 text-sm">
                <Badge tone={integrity.intact ? "success" : "danger"}>
                  {integrity.intact ? "Intègre" : `Altéré (${integrity.brokenIds.length} ligne(s))`}
                </Badge>{" "}
                <span className="text-muted">
                  {integrity.checked} entrées vérifiées
                  {integrity.headHash ? ` · empreinte ${integrity.headHash.slice(0, 12)}…` : ""}
                </span>
              </p>
            ) : (
              <p className="mt-1 text-sm text-muted">
                Chaîne d&apos;empreintes SHA-256, non modifiable : toute altération est détectée.
              </p>
            )}
            <div className="mt-2">
              <Button size="sm" variant="secondary" onClick={verify} loading={verifying}>
                Vérifier l&apos;intégrité
              </Button>
            </div>
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <p className="text-sm font-medium text-ink">Export</p>
            <p className="mt-1 text-sm text-muted">
              Reprend les filtres appliqués. L&apos;export est tracé au journal (empreinte du
              fichier comprise).
            </p>
            {canExport ? (
              <div className="mt-2 flex gap-2">
                <a
                  className="inline-flex h-9 items-center rounded-lg bg-brand px-3 text-sm font-semibold text-white"
                  href={auditExportHref("csv", applied)}
                >
                  CSV
                </a>
                <a
                  className="inline-flex h-9 items-center rounded-lg border border-line-strong px-3 text-sm font-semibold text-ink"
                  href={auditExportHref("json", applied)}
                >
                  JSON
                </a>
              </div>
            ) : (
              <p className="mt-2 text-xs text-subtle">
                Vous n&apos;avez pas le droit d&apos;exporter.
              </p>
            )}
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardBody>
          <form
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
            onSubmit={(event) => {
              event.preventDefault();
              load(toAuditFilters(form), 0);
            }}
          >
            <TextField
              label="Du"
              type="date"
              value={form.from}
              onChange={(e) => set("from")(e.target.value)}
            />
            <TextField
              label="Au"
              type="date"
              value={form.to}
              onChange={(e) => set("to")(e.target.value)}
            />
            <Select
              label="Agent"
              value={form.agentId}
              onChange={(e) => set("agentId")(e.target.value)}
            >
              <option value="">Tous</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </Select>
            <Select
              label="Action"
              value={form.action}
              onChange={(e) => set("action")(e.target.value)}
            >
              <option value="">Toutes</option>
              {ACTION_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
            <Select
              label="Décision"
              value={form.decision}
              onChange={(e) => set("decision")(e.target.value)}
            >
              <option value="">Toutes</option>
              {AUDIT_DECISIONS.map((value) => (
                <option key={value} value={value}>
                  {AUDIT_DECISION_LABELS[value]}
                </option>
              ))}
            </Select>
            <Select
              label="Issue"
              value={form.outcome}
              onChange={(e) => set("outcome")(e.target.value)}
            >
              <option value="">Toutes</option>
              {AUDIT_OUTCOMES.map((value) => (
                <option key={value} value={value}>
                  {AUDIT_OUTCOME_LABELS[value]}
                </option>
              ))}
            </Select>
            <Select
              label="Niveau"
              value={form.level}
              onChange={(e) => set("level")(e.target.value)}
            >
              <option value="">Tous</option>
              <option value="2">{PERMISSION_LEVEL_LABELS[2]}</option>
              <option value="3">{PERMISSION_LEVEL_LABELS[3]}</option>
            </Select>
            <TextField
              label="Recherche"
              value={form.q}
              maxLength={100}
              onChange={(e) => set("q")(e.target.value)}
            />
            <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
              <Button type="submit" loading={loading}>
                Appliquer les filtres
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setForm(EMPTY);
                  load({}, 0);
                }}
              >
                Réinitialiser
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>

      {error ? <Alert tone="danger">{error}</Alert> : null}

      {data.items.length === 0 ? (
        <EmptyState
          icon="activity"
          title="Aucune action ne correspond"
          description="Élargissez la période ou retirez un filtre."
        />
      ) : (
        <Card>
          <div className="overflow-x-auto" aria-busy={loading}>
            <table className="w-full min-w-[56rem] text-left text-sm">
              <thead className="border-b border-line text-xs text-subtle">
                <tr>
                  <th className="px-3 py-2 font-medium">Horodatage</th>
                  <th className="px-3 py-2 font-medium">Acteur</th>
                  <th className="px-3 py-2 font-medium">Nature de l&apos;action</th>
                  <th className="px-3 py-2 font-medium">Décision</th>
                  <th className="px-3 py-2 font-medium">Justification</th>
                  <th className="px-3 py-2 font-medium">Références</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.items.map((event) => (
                  <AuditRow key={event.id} event={event} />
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <div className="flex items-center justify-between gap-3 text-sm text-muted">
        <span>
          {from}–{to} sur {data.total}
        </span>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="secondary"
            disabled={offset === 0 || loading}
            onClick={() => load(applied, Math.max(0, offset - PAGE_SIZE))}
          >
            Plus récentes
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={offset + PAGE_SIZE >= data.total || loading}
            onClick={() => load(applied, offset + PAGE_SIZE)}
          >
            Plus anciennes
          </Button>
        </div>
      </div>
    </div>
  );
}

function AuditRow({ event }: { event: AuditEvent }) {
  const decision = event.decision as keyof typeof DECISION_TONE | null;
  const outcome = event.outcome as keyof typeof OUTCOME_TONE;
  return (
    <tr className="align-top">
      <td className="px-3 py-2 whitespace-nowrap text-muted">{frDate(event.occurredAt)}</td>
      <td className="px-3 py-2">
        <span className="font-medium text-ink">{event.actorName}</span>
        <span className="block text-xs text-subtle">
          {event.actorType === "agent"
            ? "Agent"
            : event.actorType === "user"
              ? "Humain"
              : "Système"}
        </span>
      </td>
      <td className="px-3 py-2">
        <span className="text-ink">{describeAuditAction(event.action)}</span>
        {event.level ? (
          <span className="block text-xs text-subtle">
            {PERMISSION_LEVEL_LABELS[event.level as 1 | 2 | 3]}
          </span>
        ) : null}
      </td>
      <td className="px-3 py-2">
        {decision ? (
          <Badge tone={DECISION_TONE[decision] ?? "neutral"}>
            {AUDIT_DECISION_LABELS[decision] ?? decision}
          </Badge>
        ) : (
          <Badge tone={OUTCOME_TONE[outcome] ?? "neutral"}>
            {AUDIT_OUTCOME_LABELS[outcome] ?? event.outcome}
          </Badge>
        )}
      </td>
      <td className="max-w-xs px-3 py-2 break-words text-muted">{event.justification ?? "—"}</td>
      <td className="px-3 py-2 text-xs text-subtle">
        {event.approvalReference ?? ""}
        {event.approvalReference && event.missionReference ? " · " : ""}
        {event.missionReference ?? ""}
      </td>
    </tr>
  );
}
