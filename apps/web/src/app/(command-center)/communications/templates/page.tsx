import { PageHeader } from "@primeo/ui";
import { TemplatesManager } from "@/components/communication/templates-manager";
import { SettingsLoadError } from "@/components/settings/load-error";
import { getModule, moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import {
  createTemplateAction,
  deleteTemplateAction,
  updateTemplateAction,
} from "@/services/communication/actions";
import { fetchTemplates } from "@/services/communication/api";

export const metadata = moduleMetadata("communications");

export default async function TemplatesPage() {
  const definition = getModule("communications");
  const [templates, access] = await Promise.all([
    fetchTemplates().catch(() => null),
    fetchAccess().catch(() => null),
  ]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={definition.eyebrow}
        title="Modèles de messages"
        description="Formulez en un clin d'œil vos demandes récurrentes : rapport hebdomadaire, point sur une mission, demande d'analyse…"
      />
      {templates ? (
        <TemplatesManager
          initial={templates.items}
          canWrite={access?.permissions.includes("agents.invoke") ?? false}
          actions={{
            create: createTemplateAction,
            update: updateTemplateAction,
            remove: deleteTemplateAction,
          }}
        />
      ) : (
        <SettingsLoadError href="/communications/templates" what="Les modèles" />
      )}
    </div>
  );
}
