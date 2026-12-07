import { Card, PageHeader } from "@primeo/ui";
import { AlertsCenter } from "@/components/executive/alerts-center";
import { SettingsLoadError } from "@/components/settings/load-error";
import { moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import {
  commentAlertAction,
  escalateAlertAction,
  getAlertAction,
  listAlertsAction,
  qualifyAlertAction,
  setAlertStatusAction,
} from "@/services/executive/actions";
import { fetchAlerts } from "@/services/executive/api";

export const metadata = moduleMetadata("alerts");

export default async function AlertsPage() {
  const access = await fetchAccess().catch(() => null);
  const can = (code: string) => access?.permissions.includes(code as never) ?? false;
  const list = can("alerts.read")
    ? await fetchAlerts({ scope: "active", limit: 50 }).catch((error: unknown) => {
        console.error("[alerts] liste indisponible", {
          message: error instanceof Error ? error.message : String(error),
        });
        return null;
      })
    : null;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Alerts Center"
        title="Alertes"
        description="Anomalies, événements, dérives et risques remontés par vos directeurs et par le système. Qualifiez, traitez ou escaladez ; tout est historisé."
      />
      {!can("alerts.read") ? (
        <Card>
          <p className="p-5 text-sm text-muted">Votre rôle ne donne pas accès aux alertes.</p>
        </Card>
      ) : list ? (
        <AlertsCenter
          initial={list}
          canManage={can("alerts.manage")}
          actions={{
            list: listAlertsAction,
            get: getAlertAction,
            qualify: qualifyAlertAction,
            setStatus: setAlertStatusAction,
            comment: commentAlertAction,
            escalate: escalateAlertAction,
          }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/alerts" what="Les alertes" />
        </Card>
      )}
    </div>
  );
}
