import { Card } from "@primeo/ui";
import { VoiceSettingsPanel } from "@/components/settings/voice-settings-panel";
import { SettingsLoadError } from "@/components/settings/load-error";
import { fetchAccess } from "@/services/access/api";
import { fetchSecrets } from "@/services/safeguards/api";

export default async function VoiceSettingsPage() {
  const access = await fetchAccess().catch(() => null);
  if (!access?.permissions.includes("secrets.manage")) {
    return (
      <Card>
        <p className="p-5 text-sm text-muted">
          La configuration sécurisée de la voix est réservée aux personnes disposant de la
          permission <code className="font-mono">secrets.manage</code>.
        </p>
      </Card>
    );
  }
  const secrets = await fetchSecrets().catch(() => null);
  return secrets ? (
    <VoiceSettingsPanel initial={secrets} />
  ) : (
    <Card>
      <SettingsLoadError href="/settings/voice" what="Le coffre de secrets" />
    </Card>
  );
}
