import { Card, CardHeader } from "@primeo/ui";
import { moduleMetadata } from "@/config/modules";
import { ProfileForm } from "@/components/settings/profile-form";
import { SettingsLoadError } from "@/components/settings/load-error";
import { saveProfileAction } from "@/services/profile/actions";
import { fetchProfile } from "@/services/profile/api";

export const metadata = moduleMetadata("settings");

export default async function ProfileSettingsPage() {
  const profile = await fetchProfile().catch((error: unknown) => {
    console.error("[profile] chargement impossible", {
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  });

  return (
    <Card>
      <CardHeader title="Informations personnelles" description="Visibles de vous seul·e." />
      {profile ? (
        <ProfileForm profile={profile} save={saveProfileAction} />
      ) : (
        <SettingsLoadError href="/settings" what="Vos informations" />
      )}
    </Card>
  );
}
