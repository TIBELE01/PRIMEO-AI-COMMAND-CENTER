"use client";

import {
  ALERT_CATEGORY_LABELS,
  ALERT_QUALIFICATION_LABELS,
  ALERT_QUALIFICATIONS,
  ALERT_SEVERITY_LABELS,
  ALERT_SOURCE_LABELS,
  ALERT_STATUS_LABELS,
  type Alert as AlertItem,
  type AlertDetail,
  type AlertEscalateWrite,
  type AlertList,
  type AlertQuery,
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
  Textarea,
  TextField,
  useToast,
} from "@primeo/ui";
import Link from "next/link";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { dateTime, severityTone } from "./common";

type Done = ActionResult<{ ok: true }>;
export interface AlertActions {
  list: (query: Partial<AlertQuery>) => Promise<ActionResult<AlertList>>;
  get: (id: string) => Promise<ActionResult<AlertDetail>>;
  qualify: (id: string, qualification: string, note?: string) => Promise<Done>;
  setStatus: (id: string, status: string, note?: string) => Promise<Done>;
  comment: (id: string, note: string) => Promise<Done>;
  escalate: (
    id: string,
    body: AlertEscalateWrite,
  ) => Promise<ActionResult<{ missionId: string | null }>>;
}

type Scope = "active" | "closed" | "all";

/** Centre d'alertes : liste filtrable, fiche avec historique, qualification, traitement, escalade. */
export function AlertsCenter({
  initial,
  canManage,
  actions,
}: {
  initial: AlertList;
  canManage: boolean;
  actions: AlertActions;
}) {
  const [list, setList] = useState(initial);
  const [scope, setScope] = useState<Scope>("active");
  const [severity, setSeverity] = useState("");
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const query = (next: { scope?: Scope; severity?: string; category?: string; q?: string }) => {
    const s = next.scope ?? scope;
    const sev = next.severity ?? severity;
    const cat = next.category ?? category;
    const q = next.q ?? search;
    return {
      scope: s,
      ...(sev ? { severity: sev } : {}),
      ...(cat ? { category: cat } : {}),
      ...(q.trim() ? { q: q.trim() } : {}),
    } as Partial<AlertQuery>;
  };
  const reload = (next: Parameters<typeof query>[0] = {}) =>
    startTransition(async () => {
      const result = await actions.list(query(next));
      if (result.ok) {
        setList(result.data);
        setError(null);
      } else setError(result.message);
    });

  const counts = list.counts;
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Alertes actives" value={counts.active} />
        <StatCard label="Critiques" value={counts.critical} />
        <StatCard label="À qualifier" value={counts.unqualified} />
        <StatCard label="Résolues sur 24 h" value={counts.closed24h} />
      </div>

      <Card>
        <CardBody>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Select
              label="Affichage"
              value={scope}
              onChange={(e) => {
                const value = e.target.value as Scope;
                setScope(value);
                reload({ scope: value });
              }}
            >
              <option value="active">Actives</option>
              <option value="closed">Historique (closes)</option>
              <option value="all">Toutes</option>
            </Select>
            <Select
              label="Gravité"
              value={severity}
              onChange={(e) => {
                setSeverity(e.target.value);
                reload({ severity: e.target.value });
              }}
            >
              <option value="">Toutes</option>
              {Object.entries(ALERT_SEVERITY_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
            <Select
              label="Catégorie"
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                reload({ category: e.target.value });
              }}
            >
              <option value="">Toutes</option>
              {Object.entries(ALERT_CATEGORY_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                reload({});
              }}
            >
              <TextField
                label="Recherche"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Titre, description…"
              />
            </form>
          </div>
        </CardBody>
      </Card>

      {error ? (
        <Alert tone="danger" title="Actualisation impossible">
          {error}
        </Alert>
      ) : null}

      {list.items.length === 0 ? (
        <EmptyState
          icon="alert"
          title={scope === "closed" ? "Aucune alerte dans l'historique" : "Aucune alerte"}
          description="Les agents et le système remontent ici les anomalies, dérives et risques détectés."
        />
      ) : (
        <ul className="flex flex-col gap-3" aria-busy={pending}>
          {list.items.map((item) => (
            <AlertRow
              key={item.id}
              item={item}
              open={openId === item.id}
              onToggle={() => setOpenId(openId === item.id ? null : item.id)}
              canManage={canManage}
              actions={actions}
              onChanged={() => reload({})}
            />
          ))}
        </ul>
      )}
      <p className="text-xs text-subtle">
        {list.total} alerte{list.total > 1 ? "s" : ""} correspondant aux filtres.
      </p>
    </div>
  );
}

function AlertRow({
  item,
  open,
  onToggle,
  canManage,
  actions,
  onChanged,
}: {
  item: AlertItem;
  open: boolean;
  onToggle: () => void;
  canManage: boolean;
  actions: AlertActions;
  onChanged: () => void;
}) {
  return (
    <li>
      <Card>
        <CardBody>
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            className="flex w-full flex-wrap items-start justify-between gap-2 text-left"
          >
            <span className="flex min-w-0 flex-col gap-1">
              <span className="flex flex-wrap items-center gap-2">
                <Badge tone={severityTone(item.severity)} dot>
                  {ALERT_SEVERITY_LABELS[item.severity]}
                </Badge>
                <Badge tone="neutral">{ALERT_CATEGORY_LABELS[item.category]}</Badge>
                <Badge tone="neutral">{ALERT_STATUS_LABELS[item.status]}</Badge>
                {item.qualification ? (
                  <Badge tone="brand">{ALERT_QUALIFICATION_LABELS[item.qualification]}</Badge>
                ) : null}
                {item.occurrences > 1 ? (
                  <span className="text-xs text-subtle">×{item.occurrences}</span>
                ) : null}
              </span>
              <span className="text-base font-semibold text-ink">{item.title}</span>
              <span className="text-xs text-subtle">
                {item.reference} · {ALERT_SOURCE_LABELS[item.sourceType]}
                {item.agentName ? ` · ${item.agentName}` : ""} · dernière occurrence{" "}
                {dateTime(item.lastSeenAt)}
              </span>
            </span>
            <span className="text-sm text-brand-ink underline">{open ? "Masquer" : "Détails"}</span>
          </button>
          {open ? (
            <AlertDetailPanel
              item={item}
              canManage={canManage}
              actions={actions}
              onChanged={onChanged}
            />
          ) : null}
        </CardBody>
      </Card>
    </li>
  );
}

function AlertDetailPanel({
  item,
  canManage,
  actions,
  onChanged,
}: {
  item: AlertItem;
  canManage: boolean;
  actions: AlertActions;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [detail, setDetail] = useState<AlertDetail | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [note, setNote] = useState("");
  const [escalateNote, setEscalateNote] = useState("");
  const [createMission, setCreateMission] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!loaded) {
    setLoaded(true);
    void actions.get(item.id).then((result) => {
      if (result.ok) setDetail(result.data);
      else setError(result.message);
    });
  }
  const refresh = async () => {
    const result = await actions.get(item.id);
    if (result.ok) setDetail(result.data);
    onChanged();
  };
  const run = (task: () => Promise<Done>, success: string, reset?: () => void) =>
    startTransition(async () => {
      setError(null);
      const result = await task();
      if (result.ok) {
        toast({ title: success, tone: "success" });
        reset?.();
        await refresh();
      } else setError(result.message);
    });

  const closed = item.status === "resolved" || item.status === "dismissed";
  return (
    <div className="mt-4 flex flex-col gap-4 border-t border-line pt-4">
      {item.description ? <p className="text-sm text-ink">{item.description}</p> : null}
      <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        <div>
          <dt className="inline text-subtle">Première occurrence : </dt>
          <dd className="inline">{dateTime(item.firstSeenAt)}</dd>
        </div>
        {item.missionReference && item.missionId ? (
          <div>
            <dt className="inline text-subtle">Mission liée : </dt>
            <dd className="inline">
              <Link className="underline" href={`/missions/${item.missionReference}`}>
                {item.missionReference}
              </Link>
            </dd>
          </div>
        ) : null}
        {item.escalationMissionReference ? (
          <div>
            <dt className="inline text-subtle">Mission d&apos;escalade : </dt>
            <dd className="inline">
              <Link className="underline" href={`/missions/${item.escalationMissionReference}`}>
                {item.escalationMissionReference}
              </Link>
            </dd>
          </div>
        ) : null}
        {item.linkPath ? (
          <div>
            <dt className="inline text-subtle">Origine : </dt>
            <dd className="inline">
              <Link className="underline" href={item.linkPath}>
                Voir l&apos;élément concerné
              </Link>
            </dd>
          </div>
        ) : null}
        {item.resolutionNote ? (
          <div className="sm:col-span-2">
            <dt className="inline text-subtle">Note de clôture : </dt>
            <dd className="inline">{item.resolutionNote}</dd>
          </div>
        ) : null}
      </dl>

      {error ? (
        <Alert tone="danger" title="Action impossible">
          {error}
        </Alert>
      ) : null}

      {canManage ? (
        <div className="flex flex-col gap-3">
          <Textarea
            label="Note (optionnelle pour une qualification ou un statut, obligatoire pour un commentaire)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            maxLength={1000}
          />
          <div className="flex flex-wrap gap-2">
            {ALERT_QUALIFICATIONS.map((q) => (
              <Button
                key={q}
                size="sm"
                variant={item.qualification === q ? "primary" : "secondary"}
                disabled={pending || closed}
                onClick={() =>
                  run(
                    () => actions.qualify(item.id, q, note.trim() || undefined),
                    `Qualifiée : ${ALERT_QUALIFICATION_LABELS[q]}`,
                    () => setNote(""),
                  )
                }
              >
                {ALERT_QUALIFICATION_LABELS[q]}
              </Button>
            ))}
            <Button
              size="sm"
              variant="secondary"
              disabled={pending || note.trim().length < 2}
              onClick={() =>
                run(
                  () => actions.comment(item.id, note.trim()),
                  "Commentaire ajouté",
                  () => setNote(""),
                )
              }
            >
              Commenter
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {closed ? (
              <Button
                size="sm"
                variant="secondary"
                disabled={pending}
                onClick={() =>
                  run(
                    () => actions.setStatus(item.id, "open", note.trim() || undefined),
                    "Alerte rouverte",
                  )
                }
              >
                Rouvrir
              </Button>
            ) : (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={pending || item.status === "in_progress"}
                  onClick={() =>
                    run(
                      () => actions.setStatus(item.id, "in_progress", note.trim() || undefined),
                      "Prise en charge",
                    )
                  }
                >
                  Prendre en charge
                </Button>
                <Button
                  size="sm"
                  disabled={pending}
                  onClick={() =>
                    run(
                      () => actions.setStatus(item.id, "resolved", note.trim() || undefined),
                      "Alerte résolue",
                    )
                  }
                >
                  Marquer résolue
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() =>
                    run(
                      () => actions.setStatus(item.id, "dismissed", note.trim() || undefined),
                      "Alerte classée sans suite",
                    )
                  }
                >
                  Classer sans suite
                </Button>
              </>
            )}
          </div>
          {!closed && !item.escalationMissionId ? (
            <div className="flex flex-col gap-2 rounded-md border border-line p-3">
              <p className="text-sm font-medium text-ink">Escalader</p>
              <Textarea
                label="Motif de l'escalade"
                value={escalateNote}
                onChange={(e) => setEscalateNote(e.target.value)}
                rows={2}
                maxLength={1000}
              />
              <label className="flex items-center gap-2 text-sm text-muted">
                <input
                  type="checkbox"
                  checked={createMission}
                  onChange={(e) => setCreateMission(e.target.checked)}
                />
                Créer une mission de traitement
              </label>
              <div>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={pending || escalateNote.trim().length < 3}
                  onClick={() =>
                    startTransition(async () => {
                      setError(null);
                      const result = await actions.escalate(item.id, {
                        note: escalateNote.trim(),
                        createMission,
                      });
                      if (result.ok) {
                        toast({
                          title: result.data.missionId
                            ? "Escaladée : mission créée"
                            : "Alerte escaladée",
                          tone: "success",
                        });
                        setEscalateNote("");
                        await refresh();
                      } else setError(result.message);
                    })
                  }
                >
                  Escalader
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      <div>
        <h4 className="text-sm font-semibold text-ink">Historique</h4>
        {detail ? (
          <ol className="mt-2 flex flex-col gap-2 text-sm">
            {detail.events.map((event) => (
              <li key={String(event.id)} className="flex flex-col">
                <span className="text-xs text-subtle">
                  {dateTime(event.occurredAt)} · {event.actorName ?? event.actorType} · {event.type}
                  {event.toStatus ? ` → ${event.toStatus}` : ""}
                </span>
                {event.note ? <span className="text-ink">{event.note}</span> : null}
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-2 text-sm text-muted">Chargement…</p>
        )}
      </div>
    </div>
  );
}
