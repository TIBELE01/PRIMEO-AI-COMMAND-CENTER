import { Card, PageHeader } from "@primeo/ui";
import { ReportsCenter } from "@/components/executive/reports-center";
import { SettingsLoadError } from "@/components/settings/load-error";
import { moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import { fetchDepartments } from "@/services/agents/api";
import {
  createReportScheduleAction,
  deleteReportScheduleAction,
  getReportAction,
  listReportSchedulesAction,
  listReportsAction,
  runReportScheduleNowAction,
  setReportReadAction,
  setReportScheduleEnabledAction,
  setReportStatusAction,
} from "@/services/executive/actions";
import { fetchReports, fetchReportSchedules } from "@/services/executive/api";

export const metadata = moduleMetadata("reports");

const quiet = <T,>(label: string, task: Promise<T>): Promise<T | null> =>
  task.catch((error: unknown) => {
    console.error(`[reports] ${label} indisponible`, {
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  });

export default async function ReportsPage() {
  const access = await fetchAccess().catch(() => null);
  const can = (code: string) => access?.permissions.includes(code as never) ?? false;
  const [list, schedules, departments] = await Promise.all([
    can("reports.read")
      ? quiet("rapports", fetchReports({ status: "published", limit: 50 }))
      : null,
    can("reports.read") ? quiet("planifications", fetchReportSchedules()) : null,
    can("reports.read") ? quiet("directions", fetchDepartments()) : null,
  ]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Reports Center"
        title="Rapports"
        description="Les rapports de l'entreprise : lisibles, filtrables, exportables, avec leur auteur, leur date et la mission d'origine. Vos directeurs peuvent aussi vous en remettre automatiquement."
      />
      {!can("reports.read") ? (
        <Card>
          <p className="p-5 text-sm text-muted">Votre rôle ne donne pas accès aux rapports.</p>
        </Card>
      ) : list ? (
        <ReportsCenter
          initial={list}
          schedules={schedules}
          departments={(departments?.items ?? []).map((d) => ({ id: d.id, name: d.name }))}
          canManage={can("reports.manage")}
          actions={{
            list: listReportsAction,
            get: getReportAction,
            setRead: setReportReadAction,
            setStatus: setReportStatusAction,
            listSchedules: listReportSchedulesAction,
            createSchedule: createReportScheduleAction,
            setScheduleEnabled: setReportScheduleEnabledAction,
            deleteSchedule: deleteReportScheduleAction,
            runScheduleNow: runReportScheduleNowAction,
          }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/reports" what="Les rapports" />
        </Card>
      )}
    </div>
  );
}
