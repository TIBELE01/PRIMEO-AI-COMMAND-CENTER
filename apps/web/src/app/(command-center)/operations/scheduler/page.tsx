import { Card, PageHeader } from "@primeo/ui";
import type { Metadata } from "next";
import { SchedulerBoard } from "@/components/operations/scheduler-board";
import { SettingsLoadError } from "@/components/settings/load-error";
import { fetchAccess } from "@/services/access/api";
import {
  deleteTaskAction,
  runTaskAction,
  saveTaskAction,
  setTaskEnabledAction,
} from "@/services/operations/actions";
import { fetchTasks } from "@/services/operations/api";

export const metadata: Metadata = { title: "Planificateur" };

export default async function SchedulerPage() {
  const [access, tasks] = await Promise.all([
    fetchAccess().catch(() => null),
    fetchTasks().catch((error: unknown) => {
      console.error("[operations] planificateur indisponible", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
  ]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Orchestration"
        title="Planificateur"
        description="Rapports périodiques, surveillance d'indicateurs et contrôles de cohérence, déclenchés automatiquement. Un échec est relancé selon la politique du type de traitement."
      />
      {tasks ? (
        <SchedulerBoard
          tasks={tasks.items}
          canManage={access?.permissions.includes("jobs.manage") ?? false}
          actions={{
            save: saveTaskAction,
            setEnabled: setTaskEnabledAction,
            run: runTaskAction,
            remove: deleteTaskAction,
          }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/operations/scheduler" what="Le planificateur" />
        </Card>
      )}
    </div>
  );
}
