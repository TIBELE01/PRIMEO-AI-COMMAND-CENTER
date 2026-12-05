"use client";

import {
  ACTIVITY_OUTCOMES,
  ACTIVITY_TYPE_LABELS,
  ACTIVITY_TYPES,
  type ActivityPage,
  type ActivityQuery,
  type ActivityType,
  type AgentActivity,
  type AgentConversation,
  type AgentMission,
} from "@primeo/shared";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  ProgressBar,
  Select,
  TextField,
} from "@primeo/ui";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { formatFullDate } from "@/utils/relative-time";

const MISSION_STATUS: Record<
  string,
  { label: string; tone: "neutral" | "brand" | "success" | "warning" | "danger" }
> = {
  draft: { label: "Brouillon", tone: "neutral" },
  pending: { label: "En attente", tone: "neutral" },
  in_progress: { label: "En cours", tone: "brand" },
  awaiting_approval: { label: "À valider", tone: "warning" },
  blocked: { label: "Bloquée", tone: "danger" },
  completed: { label: "Terminée", tone: "success" },
  failed: { label: "Échec", tone: "danger" },
  cancelled: { label: "Annulée", tone: "neutral" },
};
const OPEN = new Set(["pending", "in_progress", "awaiting_approval", "blocked"]);

/** Données réservées au PDG par la RLS : `null` = non disponible (et non « vide »). */
function Unavailable({ what }: { what: string }) {
  return (
    <EmptyState
      icon="info"
      title="Non disponible"
      description={`${what} ne sont consultables que par le PDG, ou n'ont pas pu être chargé(e)s.`}
    />
  );
}

export function AgentMissions({ missions }: { missions: AgentMission[] | null }) {
  const current = (missions ?? []).filter((mission) => OPEN.has(mission.status));
  const past = (missions ?? []).filter((mission) => !OPEN.has(mission.status));
  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader title="Missions en cours" />
        <CardBody>
          {missions === null ? (
            <Unavailable what="Les missions" />
          ) : current.length === 0 ? (
            <EmptyState
              title="Aucune mission en cours"
              description="Cet agent n'a pas de mission ouverte."
            />
          ) : (
            <ul className="divide-y divide-line">
              {current.map((mission) => (
                <MissionRow key={mission.id} mission={mission} />
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
      {past.length > 0 ? (
        <Card>
          <CardHeader title="Missions passées" />
          <CardBody>
            <ul className="divide-y divide-line">
              {past.map((mission) => (
                <MissionRow key={mission.id} mission={mission} />
              ))}
            </ul>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}

function MissionRow({ mission }: { mission: AgentMission }) {
  const status = MISSION_STATUS[mission.status] ?? {
    label: mission.status,
    tone: "neutral" as const,
  };
  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium text-ink">
          <span className="tabular mr-2 text-xs text-subtle">{mission.reference}</span>
          {mission.title}
        </p>
        <Badge tone={status.tone}>{status.label}</Badge>
      </div>
      <ProgressBar
        label={`Avancement de ${mission.reference}`}
        value={mission.progress}
        showValue
      />
    </li>
  );
}

export function AgentConversations({
  conversations,
  timeZone,
}: {
  conversations: AgentConversation[] | null;
  timeZone?: string | undefined;
}) {
  return (
    <Card>
      <CardHeader title="Conversations récentes" />
      <CardBody>
        {conversations === null ? (
          <Unavailable what="Les conversations" />
        ) : conversations.length === 0 ? (
          <EmptyState title="Aucune conversation" description="Cet agent n'a pas encore échangé." />
        ) : (
          <ul className="divide-y divide-line">
            {conversations.map((conversation) => (
              <li key={conversation.id} className="py-3">
                <p className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-ink">
                    {conversation.title ?? "Conversation sans titre"}
                  </span>
                  {conversation.lastMessageAt ? (
                    <time
                      className="text-xs text-subtle"
                      dateTime={conversation.lastMessageAt}
                      suppressHydrationWarning
                    >
                      {formatFullDate(conversation.lastMessageAt, timeZone)}
                    </time>
                  ) : null}
                </p>
                {conversation.lastMessagePreview ? (
                  <p className="mt-1 line-clamp-2 text-sm text-muted">
                    {conversation.lastMessagePreview}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

const ACTION_LABELS: Record<string, string> = {
  "agent.message_sent": "Message envoyé",
  "agent.tool_called": "Outil appelé",
  "agent.mission_executed": "Mission exécutée",
  "agent.decision_proposed": "Décision proposée",
  "agent.invoked": "Invocation",
};

const OUTCOME_LABELS: Record<string, string> = {
  success: "Réussi",
  failed: "Échec",
  denied: "Refusé",
  pending_approval: "En attente de validation",
};

const dayStart = (day: string) => `${day}T00:00:00.000Z`;
const dayEnd = (day: string) => `${day}T23:59:59.999Z`;

export type LoadActivity = (query: ActivityQuery) => Promise<ActionResult<ActivityPage>>;

/** Historique d'activité : filtres par type, statut et période, pagination par curseur. */
export function AgentActivityLog({
  activity,
  nextBefore: initialNext = null,
  loadActivity,
  timeZone,
}: {
  activity: AgentActivity[] | null;
  nextBefore?: number | null | undefined;
  loadActivity?: LoadActivity | undefined;
  timeZone?: string | undefined;
}) {
  const [items, setItems] = useState(activity ?? []);
  const [nextBefore, setNextBefore] = useState<number | null>(initialNext);
  const [type, setType] = useState<ActivityType | "">("");
  const [outcome, setOutcome] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const filtered = type !== "" || outcome !== "" || from !== "" || to !== "";

  const buildQuery = (before?: number): ActivityQuery => ({
    ...(type ? { type } : {}),
    ...(outcome ? { outcome: outcome as (typeof ACTIVITY_OUTCOMES)[number] } : {}),
    ...(from ? { from: dayStart(from) } : {}),
    ...(to ? { to: dayEnd(to) } : {}),
    ...(before ? { before } : {}),
    limit: 30,
  });

  function run(append: boolean, query: ActivityQuery) {
    if (!loadActivity) return;
    startTransition(async () => {
      const result = await loadActivity(query);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setError(null);
      setItems((current) => (append ? [...current, ...result.data.items] : result.data.items));
      setNextBefore(result.data.nextBefore);
    });
  }

  function reset() {
    setType("");
    setOutcome("");
    setFrom("");
    setTo("");
    run(false, { limit: 30 });
  }

  return (
    <Card>
      <CardHeader
        title="Historique d'activité"
        description="Messages envoyés, missions exécutées, outils appelés et décisions proposées, issus du journal d'audit infalsifiable."
      />
      <CardBody>
        {activity === null ? (
          <Unavailable what="L'historique" />
        ) : (
          <div className="flex flex-col gap-4">
            {loadActivity ? (
              <form
                role="search"
                aria-label="Filtrer l'historique"
                className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end"
                onSubmit={(event) => {
                  event.preventDefault();
                  run(false, buildQuery());
                }}
              >
                <Select
                  label="Type d'action"
                  value={type}
                  onChange={(event) => setType(event.target.value as ActivityType | "")}
                >
                  <option value="">Tous les types</option>
                  {ACTIVITY_TYPES.map((value) => (
                    <option key={value} value={value}>
                      {ACTIVITY_TYPE_LABELS[value]}
                    </option>
                  ))}
                </Select>
                <Select
                  label="Statut"
                  value={outcome}
                  onChange={(event) => setOutcome(event.target.value)}
                >
                  <option value="">Tous les statuts</option>
                  {ACTIVITY_OUTCOMES.map((value) => (
                    <option key={value} value={value}>
                      {OUTCOME_LABELS[value]}
                    </option>
                  ))}
                </Select>
                <TextField
                  label="Du"
                  type="date"
                  value={from}
                  max={to || undefined}
                  onChange={(event) => setFrom(event.target.value)}
                />
                <TextField
                  label="Au"
                  type="date"
                  value={to}
                  min={from || undefined}
                  onChange={(event) => setTo(event.target.value)}
                />
                <div className="flex gap-2">
                  <Button type="submit" loading={pending}>
                    Filtrer
                  </Button>
                  {filtered ? (
                    <Button type="button" variant="ghost" onClick={reset} disabled={pending}>
                      Réinitialiser
                    </Button>
                  ) : null}
                </div>
              </form>
            ) : null}
            {error ? <Alert tone="danger">{error}</Alert> : null}
            {items.length === 0 ? (
              <EmptyState
                title="Aucune activité"
                description={
                  filtered
                    ? "Aucune action ne correspond à ces filtres."
                    : "Aucune action enregistrée pour cet agent."
                }
              />
            ) : (
              <ol className="divide-y divide-line" aria-label="Actions de l'agent">
                {items.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                  >
                    <span className="text-ink">
                      <span className="font-medium">
                        {ACTION_LABELS[item.action] ?? item.action}
                      </span>
                      <code className="ml-2 rounded bg-surface-muted px-1.5 py-0.5 text-xs">
                        {item.action}
                      </code>
                      {item.entityType ? (
                        <span className="ml-2 text-muted">{item.entityType}</span>
                      ) : null}
                    </span>
                    <span className="flex items-center gap-2">
                      <Badge
                        tone={
                          item.outcome === "success"
                            ? "success"
                            : item.outcome === "failed"
                              ? "danger"
                              : "warning"
                        }
                      >
                        {OUTCOME_LABELS[item.outcome] ?? item.outcome}
                      </Badge>
                      <time
                        className="text-xs text-subtle"
                        dateTime={item.occurredAt}
                        suppressHydrationWarning
                      >
                        {formatFullDate(item.occurredAt, timeZone)}
                      </time>
                    </span>
                  </li>
                ))}
              </ol>
            )}
            {nextBefore !== null && loadActivity ? (
              <div>
                <Button
                  variant="secondary"
                  loading={pending}
                  onClick={() => run(true, buildQuery(nextBefore))}
                >
                  Charger plus
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </CardBody>
    </Card>
  );
}
