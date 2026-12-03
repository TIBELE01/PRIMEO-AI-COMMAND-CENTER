import { Card, CardHeader } from "@primeo/ui";
import type { Metadata } from "next";
import { DisplayForm } from "@/components/settings/display-form";
import { SettingsLoadError } from "@/components/settings/load-error";
import { savePreferencesAction } from "@/services/profile/actions";
import { fetchProfile } from "@/services/profile/api";

export const metadata: Metadata = { title: "Paramètres · Affichage" };

export default async function DisplaySettingsPage() {
  const profile = await fetchProfile().catch((error: unknown) => {
    console.error("[profile] chargement impossible", {
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  });

  return (
    <Card>
      <CardHeader title="Affichage" description="Apparence de l'interface et fuseau horaire." />
      {profile ? (
        <DisplayForm preferences={profile.preferences} save={savePreferencesAction} />
      ) : (
        <SettingsLoadError href="/settings/display" what="Vos préférences" />
      )}
    </Card>
  );
}
