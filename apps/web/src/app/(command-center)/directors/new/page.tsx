import { Card, EmptyState, PageHeader } from "@primeo/ui";
import { AgentWizard } from "@/components/agents/agent-wizard";
import { SettingsLoadError } from "@/components/settings/load-error";
import { moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import { createAgentAction } from "@/services/agents/actions";
import { fetchCapabilities, fetchDepartments } from "@/services/agents/api";

export const metadata = moduleMetadata("directors");

export default async function NewDirectorPage() {
  const access = await fetchAccess().catch(() => null);
  const header = (
    <PageHeader
      eyebrow="AI Directors"
      title="Nouveau directeur IA"
      description="Un assistant en sept étapes : identité, personnalité, instructions, outils, objectifs, autonomie."
    />
  );
  if (!access?.permissions.includes("agents.manage")) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <Card>
          <EmptyState
            icon="alert"
            title="Accès refusé"
            description="Vous n'avez pas le droit de créer des agents IA."
          />
        </Card>
      </div>
    );
  }
  const [departments, capabilities] = await Promise.all([
    fetchDepartments().catch(() => null),
    fetchCapabilities().catch(() => null),
  ]);
  return (
    <div className="flex flex-col gap-6">
      {header}
      {departments && capabilities ? (
        <AgentWizard
          departments={departments.items}
          capabilities={capabilities.items}
          actions={{ create: createAgentAction }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/directors/new" what="Les données de l'assistant" />
        </Card>
      )}
    </div>
  );
}
