import { Card, PageHeader } from "@primeo/ui";
import { PerformanceCenter } from "@/components/executive/performance-center";
import { SettingsLoadError } from "@/components/settings/load-error";
import { moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import {
  applyDefaultsAction,
  archiveKpiAction,
  archiveObjectiveAction,
  compareAction,
  createKpiAction,
  createObjectiveAction,
  kpiSeriesAction,
  recordKpiAction,
  refreshPerformanceAction,
} from "@/services/executive/actions";
import { fetchCompare, fetchPerformance } from "@/services/executive/api";

export const metadata = moduleMetadata("performance");

const quiet = <T,>(label: string, task: Promise<T>): Promise<T | null> =>
  task.catch((error: unknown) => {
    console.error(`[performance] ${label} indisponible`, {
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  });

export default async function PerformancePage() {
  const access = await fetchAccess().catch(() => null);
  const can = (code: string) => access?.permissions.includes(code as never) ?? false;
  const [overview, compare] = await Promise.all([
    can("performance.read") ? quiet("indicateurs", fetchPerformance(false)) : null,
    can("performance.read") ? quiet("comparaison", fetchCompare(30)) : null,
  ]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Performance Center"
        title="Performance"
        description="Objectifs et indicateurs mesurables de chaque directeur : suivi dans le temps, comparaison, et réglage par vos soins."
      />
      {!can("performance.read") ? (
        <Card>
          <p className="p-5 text-sm text-muted">Votre rôle ne donne pas accès à la performance.</p>
        </Card>
      ) : overview ? (
        <PerformanceCenter
          initial={overview}
          initialCompare={compare}
          canManage={can("performance.manage")}
          actions={{
            refresh: refreshPerformanceAction,
            compare: compareAction,
            series: kpiSeriesAction,
            createObjective: createObjectiveAction,
            archiveObjective: archiveObjectiveAction,
            createKpi: createKpiAction,
            archiveKpi: archiveKpiAction,
            record: recordKpiAction,
            applyDefaults: applyDefaultsAction,
          }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/performance" what="Les indicateurs" />
        </Card>
      )}
    </div>
  );
}
