import { Card, CardHeader, PageHeader } from "@primeo/ui";
import { SettingsLoadError } from "@/components/settings/load-error";
import { FilesPanel } from "@/components/files/files-panel";
import { moduleMetadata, getModule } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import { deleteFileAction, uploadFileAction } from "@/services/files/actions";
import { fetchFiles } from "@/services/files/api";
import { fetchProfile } from "@/services/profile/api";
import { fetchSettings } from "@/services/settings/api";

export const metadata = moduleMetadata("files");

const quiet = <T,>(promise: Promise<T>) => promise.catch(() => null);

export default async function FilesPage() {
  const definition = getModule("files");
  const [files, access, profile, settings] = await Promise.all([
    fetchFiles().catch((error: unknown) => {
      console.error("[files] chargement impossible", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
    quiet(fetchAccess()),
    quiet(fetchProfile()),
    quiet(fetchSettings()),
  ]);
  const permissions = access?.permissions ?? [];
  // Réglage illisible (droit absent) : on laisse la base décider au moment du dépôt.
  const uploadsEnabled =
    settings?.items.find((item) => item.key === "feature.file_uploads")?.value !== false;
  const timeZone = profile?.preferences.timeZone;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={definition.eyebrow}
        title={definition.label}
        description={definition.description}
      />
      <Card>
        <CardHeader
          title="Fichiers"
          description="Stockage privé : chaque téléchargement est journalisé."
        />
        {files ? (
          <FilesPanel
            initialFiles={files.items}
            canUpload={permissions.includes("files.upload")}
            canDelete={permissions.includes("files.delete")}
            uploadsEnabled={uploadsEnabled}
            {...(timeZone ? { timeZone } : {})}
            actions={{ upload: uploadFileAction, remove: deleteFileAction }}
          />
        ) : (
          <SettingsLoadError href="/files" what="Les fichiers" />
        )}
      </Card>
    </div>
  );
}
