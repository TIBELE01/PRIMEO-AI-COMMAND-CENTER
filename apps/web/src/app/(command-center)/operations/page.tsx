import { Card, PageHeader } from "@primeo/ui";
import { JobsBoard } from "@/components/operations/jobs-board";
import { SettingsLoadError } from "@/components/settings/load-error";
import { moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import { fetchAgents } from "@/services/agents/api";
import { refreshJobsAction, submitRequestAction } from "@/services/operations/actions";
import { fetchJobs } from "@/services/operations/api";

export const metadata = moduleMetadata("operations");

export default async function OperationsPage() {
  const [access, jobs, agents] = await Promise.all([
    fetchAccess().catch(() => null),
    fetchJobs({ limit: 50 }).catch((error: unknown) => {
      console.error("[operations] file indisponible", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
    fetchAgents().catch(() => null),
  ]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Orchestration"
        title="Traitements en arrière-plan"
        description="Les missions et demandes confiées aux directeurs s'exécutent hors de l'interface : suivez ici leur statut en direct, leur journal et leurs erreurs."
      />
      {jobs ? (
        <JobsBoard
          initial={jobs}
          agents={(agents?.items ?? [])
            .filter((agent) => agent.status === "active")
            .map((agent) => ({ id: agent.id, name: agent.displayName }))}
          canManage={access?.permissions.includes("jobs.manage") ?? false}
          actions={{ refresh: refreshJobsAction, submit: submitRequestAction }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/operations" what="La file de traitement" />
        </Card>
      )}
    </div>
  );
}
