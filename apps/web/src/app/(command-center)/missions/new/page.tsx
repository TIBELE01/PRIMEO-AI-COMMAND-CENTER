import { Card, EmptyState, PageHeader } from "@primeo/ui";
import { MissionForm } from "@/components/missions/mission-form";
import { SettingsLoadError } from "@/components/settings/load-error";
import { moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import { fetchAgents } from "@/services/agents/api";
import { createMissionAction, suggestAgentsAction } from "@/services/missions/actions";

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
  const agents = await fetchAgents().catch(() => null);
  return (
    <div className="flex flex-col gap-6">
      {header}
      {agents ? (
        <MissionForm
          agents={agents.items
            .filter((agent) => agent.status === "active")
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
