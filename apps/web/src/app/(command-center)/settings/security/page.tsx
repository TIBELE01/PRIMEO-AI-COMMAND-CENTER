import { Card, CardHeader } from "@primeo/ui";
import type { Metadata } from "next";
import { PasswordForm } from "@/components/settings/password-form";
import { SessionsPanel } from "@/components/settings/sessions-panel";
import { SettingsLoadError } from "@/components/settings/load-error";
import {
  changePasswordAction,
  revokeOtherSessionsAction,
  revokeSessionAction,
} from "@/services/profile/actions";
import { fetchSessions } from "@/services/profile/api";

export const metadata: Metadata = { title: "Paramètres · Sécurité" };

export default async function SecuritySettingsPage() {
  const sessions = await fetchSessions().catch((error: unknown) => {
    console.error("[sessions] chargement impossible", {
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  });

  return (
    <>
      <Card>
        <CardHeader
          title="Mot de passe"
          description="Après le changement, vos autres sessions sont fermées."
        />
        <PasswordForm change={changePasswordAction} />
      </Card>
      <Card>
        <CardHeader title="Sessions actives" description="Appareils connectés à votre compte." />
        {sessions ? (
          <SessionsPanel
            initialSessions={sessions.items}
            revoke={revokeSessionAction}
            revokeOthers={revokeOtherSessionsAction}
          />
        ) : (
          <SettingsLoadError href="/settings/security" what="Vos sessions" />
        )}
      </Card>
    </>
  );
}
