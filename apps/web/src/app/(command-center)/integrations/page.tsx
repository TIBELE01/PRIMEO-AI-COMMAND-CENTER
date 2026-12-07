import { Card, PageHeader } from "@primeo/ui";
import { IntegrationsCenter } from "@/components/integrations/integrations-center";
import { SettingsLoadError } from "@/components/settings/load-error";
import { moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import {
  cancelRunAction,
  deleteMcpServerAction,
  deleteWorkflowAction,
  discoverMcpServerAction,
  getRunAction,
  listRunsAction,
  refreshIntegrationsAction,
  runWorkflowAction,
  saveMcpServerAction,
  saveWorkflowAction,
  testN8nAction,
  testZohoAction,
} from "@/services/integrations/actions";
import { fetchIntegrations, fetchRuns } from "@/services/integrations/api";

export const metadata = moduleMetadata("integrations");

export default async function IntegrationsPage() {
  const access = await fetchAccess().catch(() => null);
  const can = (code: string) => access?.permissions.includes(code as never) ?? false;
  const load = async () => {
    if (!can("integrations.read")) return null;
    try {
      const [overview, runs] = await Promise.all([fetchIntegrations(), fetchRuns({ limit: 30 })]);
      return { overview, runs };
    } catch (error) {
      console.error("[integrations] indisponible", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  };
  const data = await load();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Integrations"
        title="Intégrations"
        description="Workflows n8n, Zoho et serveurs MCP que vos directeurs peuvent utiliser. Rien ne sort de la plateforme sans que vous ayez déclaré le workflow, l'outil ou le serveur, et accordé la capacité à l'agent."
      />
      {!can("integrations.read") ? (
        <Card>
          <p className="p-5 text-sm text-muted">Votre rôle ne donne pas accès aux intégrations.</p>
        </Card>
      ) : data ? (
        <IntegrationsCenter
          initial={data.overview}
          initialRuns={data.runs}
          canManage={can("integrations.manage")}
          actions={{
            refresh: refreshIntegrationsAction,
            listRuns: listRunsAction,
            getRun: getRunAction,
            testN8n: testN8nAction,
            testZoho: testZohoAction,
            saveWorkflow: saveWorkflowAction,
            deleteWorkflow: deleteWorkflowAction,
            runWorkflow: runWorkflowAction,
            cancelRun: cancelRunAction,
            saveMcpServer: saveMcpServerAction,
            deleteMcpServer: deleteMcpServerAction,
            discoverMcp: discoverMcpServerAction,
          }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/integrations" what="Les intégrations" />
        </Card>
      )}
    </div>
  );
}
