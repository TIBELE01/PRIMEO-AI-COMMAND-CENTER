import { Card, PageHeader } from "@primeo/ui";
import type { Metadata } from "next";
import { SettingsLoadError } from "@/components/settings/load-error";
import {
  TemplatesCatalogue,
  type DepartmentOption,
} from "@/components/missions/templates-catalogue";
import { fetchAccess } from "@/services/access/api";
import { fetchAgents } from "@/services/agents/api";
import {
  createTemplateAction,
  deleteTemplateAction,
  launchTemplateAction,
  updateTemplateAction,
} from "@/services/missions/operations-actions";
import { fetchTemplates } from "@/services/missions/operations-api";

export const metadata: Metadata = { title: "Modèles de missions" };

export default async function TemplatesPage() {
  const [templates, agents, access] = await Promise.all([
    fetchTemplates().catch((error: unknown) => {
      console.error("[missions] modèles indisponibles", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
    fetchAgents().catch(() => null),
    fetchAccess().catch(() => null),
  ]);

  const active = (agents?.items ?? []).filter((agent) => agent.status === "active");
  const departments = new Map<string, DepartmentOption>();
  for (const agent of agents?.items ?? [])
    if (agent.departmentName)
      departments.set(agent.departmentId, { id: agent.departmentId, name: agent.departmentName });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Mission Control"
        title="Modèles de missions"
        description="Vos missions types, classées par direction : relancez-les en un clic avec le même cadrage, les mêmes directeurs et le même délai."
      />
      {templates ? (
        <TemplatesCatalogue
          templates={templates.items}
          agents={active.map((agent) => ({
            id: agent.id,
            displayName: agent.displayName,
            title: agent.title,
            departmentName: agent.departmentName,
          }))}
          departments={[...departments.values()].sort((a, b) => a.name.localeCompare(b.name, "fr"))}
          canManage={access?.permissions.includes("missions.manage") ?? false}
          actions={{
            create: createTemplateAction,
            update: updateTemplateAction,
            remove: deleteTemplateAction,
            launch: launchTemplateAction,
          }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/missions/templates" what="Les modèles" />
        </Card>
      )}
    </div>
  );
}
