import { Alert, Card, EmptyState, PageHeader } from "@primeo/ui";
import { MissionForm } from "@/components/missions/mission-form";
import { SettingsLoadError } from "@/components/settings/load-error";
import { moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import { fetchAgents } from "@/services/agents/api";
import { createMissionAction, suggestAgentsAction } from "@/services/missions/actions";
import { fetchOrgChart } from "@/services/missions/operations-api";

export const metadata = moduleMetadata("missions");

export default async function NewMissionPage() {
  const access = await fetchAccess().catch(() => null);
  const header = (
    <PageHeader
      eyebrow="Mission Control"
      title="Nouvelle mission"
      description="Décrivez la mission, fixez priorité et échéance, puis confiez-la à un ou plusieurs directeurs."
    />
  );
  if (!access?.permissions.includes("missions.manage")) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <Card>
          <EmptyState
            icon="alert"
            title="Accès refusé"
            description="Vous n'avez pas le droit de créer des missions."
          />
        </Card>
      </div>
    );
  }
  const [agents, chart] = await Promise.all([
    fetchAgents().catch(() => null),
    fetchOrgChart().catch(() => null),
  ]);
  // Missions stratégiques : confiées au seul Directeur Général (la base l'impose aussi).
  const generalDirectorId = chart?.generalDirectorId ?? null;
  return (
    <div className="flex flex-col gap-6">
      {header}
      {agents && generalDirectorId ? (
        <Alert tone="info" title="Mission stratégique">
          Elle est confiée au Directeur Général, qui la découpe en sous-missions pour les directeurs
          de département ; chaque directeur la répartit ensuite à son équipe. Vous recevez le
          rapport final.
        </Alert>
      ) : null}
      {agents ? (
        <MissionForm
          agents={agents.items
            .filter((agent) => agent.status === "active")
            .filter((agent) => generalDirectorId === null || agent.id === generalDirectorId)
            .map((agent) => ({
              id: agent.id,
              displayName: agent.displayName,
              title: agent.title,
              departmentName: agent.departmentName,
            }))}
          actions={{ create: createMissionAction, suggest: suggestAgentsAction }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/missions/new" what="Les directeurs" />
        </Card>
      )}
    </div>
  );
}
