import type { Metadata } from "next";
import { Card, CardHeader } from "@primeo/ui";
import { ConfigurationPanel } from "@/components/settings/configuration-panel";
import { SettingsLoadError } from "@/components/settings/load-error";
import { fetchAccess } from "@/services/access/api";
import { resetSettingAction, saveSettingAction } from "@/services/settings/actions";
import { fetchSettings } from "@/services/settings/api";

export const metadata: Metadata = { title: "Paramètres · Configuration" };

export default async function ConfigurationSettingsPage() {
  const [settings, access] = await Promise.all([
    fetchSettings().catch((error: unknown) => {
      console.error("[settings] chargement impossible", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
    fetchAccess().catch(() => null),
  ]);
  if (!settings) {
    return (
      <Card>
        <CardHeader title="Configuration" />
        <SettingsLoadError href="/settings/configuration" what="Les réglages" />
      </Card>
    );
  }
  return (
    <ConfigurationPanel
      initialSettings={settings.items}
      canManage={access?.permissions.includes("settings.manage") ?? false}
      actions={{ save: saveSettingAction, reset: resetSettingAction }}
    />
  );
}
