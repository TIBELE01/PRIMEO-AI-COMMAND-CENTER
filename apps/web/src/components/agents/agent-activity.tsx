import type { AgentActivity, AgentConversation, AgentMission } from "@primeo/shared";
import { Badge, Card, CardBody, CardHeader, EmptyState, ProgressBar } from "@primeo/ui";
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

export function AgentActivityLog({
  activity,
  timeZone,
}: {
  activity: AgentActivity[] | null;
  timeZone?: string | undefined;
}) {
  return (
    <Card>
      <CardHeader
        title="Historique d'activité"
        description="Actions de l'agent, issues du journal d'audit infalsifiable."
      />
      <CardBody>
        {activity === null ? (
          <Unavailable what="L'historique" />
        ) : activity.length === 0 ? (
          <EmptyState
            title="Aucune activité"
            description="Aucune action enregistrée pour cet agent."
          />
        ) : (
          <ol className="divide-y divide-line">
            {activity.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
              >
                <span className="text-ink">
                  <code className="rounded bg-surface-muted px-1.5 py-0.5 text-xs">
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
                    {item.outcome === "success"
                      ? "Réussi"
                      : item.outcome === "failed"
                        ? "Échec"
                        : item.outcome === "denied"
                          ? "Refusé"
                          : "En attente"}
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
      </CardBody>
    </Card>
  );
}
