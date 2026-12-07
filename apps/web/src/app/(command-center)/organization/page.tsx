import { Card, PageHeader } from "@primeo/ui";
import { OrgChartView } from "@/components/organization/org-chart";
import { SettingsLoadError } from "@/components/settings/load-error";
import { moduleMetadata } from "@/config/modules";
import { loadAgentTasksAction } from "@/services/missions/operations-actions";
import { fetchOrgChart } from "@/services/missions/operations-api";

export const metadata = moduleMetadata("organization");

export default async function OrganizationPage() {
  const chart = await fetchOrgChart().catch((error: unknown) => {
    console.error("[organisation] organigramme indisponible", {
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  });
  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow="Organization Chart"
        title="Organigramme"
        description="Le Directeur Général, les directeurs de département et leurs sous-agents. Cliquez sur un agent pour voir ses tâches, son historique et ses résultats."
      />
      {chart ? (
        <OrgChartView chart={chart} loadTasks={loadAgentTasksAction} />
      ) : (
        <Card>
          <SettingsLoadError href="/organization" what="L'organigramme" />
        </Card>
      )}
    </div>
  );
}
