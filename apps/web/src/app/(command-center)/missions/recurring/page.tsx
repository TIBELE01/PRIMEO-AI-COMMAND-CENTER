import { Card, PageHeader } from "@primeo/ui";
import type { Metadata } from "next";
import { SchedulesBoard } from "@/components/missions/schedules-board";
import { SettingsLoadError } from "@/components/settings/load-error";
import { fetchAccess } from "@/services/access/api";
import {
  deleteScheduleAction,
  saveScheduleAction,
  setScheduleEnabledAction,
} from "@/services/missions/operations-actions";
import {
  fetchSchedules,
  fetchTemplates,
  runDueSchedules,
} from "@/services/missions/operations-api";
import { fetchProfile } from "@/services/profile/api";

export const metadata: Metadata = { title: "Missions récurrentes" };

export default async function RecurringPage() {
  const access = await fetchAccess().catch(() => null);
  const canManage = access?.permissions.includes("missions.manage") ?? false;

  // Rattrapage : crée les occurrences dont l'échéance est passée (la base le fait aussi avec pg_cron).
  const createdNow = canManage
    ? await runDueSchedules()
        .then((result) => result.created)
        .catch(() => 0)
    : 0;

  const [schedules, templates, profile] = await Promise.all([
    fetchSchedules().catch((error: unknown) => {
      console.error("[missions] récurrences indisponibles", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
    fetchTemplates().catch(() => null),
    fetchProfile().catch(() => null),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Mission Control"
        title="Missions récurrentes"
        description="Missions quotidiennes, hebdomadaires ou mensuelles : chaque occurrence est créée automatiquement selon le calendrier, avec les paramètres de son modèle."
      />
      {schedules ? (
        <SchedulesBoard
          schedules={schedules.items}
          templates={templates?.items ?? []}
          canManage={canManage}
          timeZone={profile?.preferences.timeZone}
          createdNow={createdNow}
          actions={{
            save: saveScheduleAction,
            setEnabled: setScheduleEnabledAction,
            remove: deleteScheduleAction,
          }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/missions/recurring" what="Les récurrences" />
        </Card>
      )}
    </div>
  );
}
