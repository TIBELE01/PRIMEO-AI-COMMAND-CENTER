import { EXCHANGE_KIND_LABELS, type MissionCoordination } from "@primeo/shared";
import { Badge, Card, CardBody, CardHeader } from "@primeo/ui";

const ROLE_LABELS = {
  lead: "Coordinateur",
  contributor: "Contributeur",
  reviewer: "Relecteur",
} as const;

const time = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

/**
 * Coordination multi-agents d'une mission : équipe (un coordinateur, des contributeurs) et journal
 * des échanges structurés entre agents. Voir docs/architecture/coordination.md.
 */
export function CoordinationPanel({ coordination }: { coordination: MissionCoordination }) {
  const { team, exchanges, limits, total } = coordination;
  if (team.length < 2 && total === 0) return null;
  const perMission = limits.perMission ?? 0;
  return (
    <Card>
      <CardHeader
        title="Coordination des directeurs"
        description={`Les agents échangent via des messages structurés (consigne, question, réponse, compte rendu, passation, décision), limités à ${perMission} par mission et journalisés.`}
      />
      <CardBody>
        <ul className="flex flex-wrap gap-2" aria-label="Équipe de la mission">
          {team.map((member) => (
            <li key={member.agentId}>
              <Badge tone={member.role === "lead" ? "brand" : "neutral"}>
                {member.name} · {ROLE_LABELS[member.role]}
                {member.sent > 0 ? ` · ${member.sent} envoi(s)` : ""}
              </Badge>
            </li>
          ))}
        </ul>
        {exchanges.length === 0 ? (
          <p className="text-sm text-muted">
            Aucun échange entre agents pour l&apos;instant. Ils apparaîtront ici dès qu&apos;un
            directeur sollicite le coordinateur ou un contributeur.
          </p>
        ) : (
          <>
            <p className="text-xs text-subtle">
              {total} échange(s) au total — les {exchanges.length} plus récents sont affichés.
            </p>
            <ol className="flex flex-col divide-y divide-line">
              {exchanges.map((exchange) => (
                <li key={exchange.id} className="flex flex-col gap-1 py-3">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <Badge tone="accent">
                      {EXCHANGE_KIND_LABELS[exchange.kind] ?? exchange.kind}
                    </Badge>
                    <span className="font-medium text-ink">{exchange.from.name}</span>
                    <span aria-hidden className="text-subtle">
                      →
                    </span>
                    <span className="text-ink">{exchange.to?.name ?? "toute l'équipe"}</span>
                    <span className="text-xs text-subtle">{time(exchange.createdAt)}</span>
                  </div>
                  <p className="text-sm font-medium text-ink">{exchange.subject}</p>
                  <p className="whitespace-pre-line text-sm text-muted">{exchange.content}</p>
                </li>
              ))}
            </ol>
          </>
        )}
      </CardBody>
    </Card>
  );
}
