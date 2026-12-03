import { Alert, Card, CardHeader } from "@primeo/ui";
import type { Metadata } from "next";
import { SettingsLoadError } from "@/components/settings/load-error";
import { NotificationPreferencesForm } from "@/components/settings/notification-preferences-form";
import { savePreferencesAction } from "@/services/profile/actions";
import { fetchProfile } from "@/services/profile/api";

export const metadata: Metadata = { title: "Paramètres · Notifications" };

export default async function NotificationSettingsPage() {
  const profile = await fetchProfile().catch((error: unknown) => {
    console.error("[profile] chargement impossible", {
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  });

  return (
    <>
      <Card>
        <CardHeader
          title="Bulles à l'écran"
          description="Choisissez les types de notification qui s'affichent en bulle."
        />
        {profile ? (
          <NotificationPreferencesForm
            toasts={profile.preferences.notifications.toasts}
            save={savePreferencesAction}
          />
        ) : (
          <SettingsLoadError href="/settings/notifications" what="Vos préférences" />
        )}
      </Card>
      <Alert tone="info">
        Toutes les notifications restent enregistrées dans le centre de notifications, et les
        alertes critiques s’affichent toujours à l’écran.
      </Alert>
    </>
  );
}
