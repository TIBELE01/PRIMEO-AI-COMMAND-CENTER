import { buttonClasses, Card, Icon, PageHeader } from "@primeo/ui";
import Link from "next/link";
import { DirectorsListContainer } from "@/components/agents/directors-list-container";
import { SettingsLoadError } from "@/components/settings/load-error";
import { getModule, moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import { bootstrapDirectorsAction, setAgentStatusAction } from "@/services/agents/actions";
import { fetchAgents, fetchDepartments } from "@/services/agents/api";

export const metadata = moduleMetadata("directors");

export default async function DirectorsPage() {
  const definition = getModule("directors");
  const [agents, departments, access] = await Promise.all([
    fetchAgents().catch((error: unknown) => {
      console.error("[agents] chargement impossible", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
    fetchDepartments().catch(() => ({ items: [] })),
    fetchAccess().catch(() => null),
  ]);
  const canManage = access?.permissions.includes("agents.manage") ?? false;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow={definition.eyebrow}
        title={definition.label}
        description="Directeurs IA et départements"
        actions={
          canManage ? (
            <Link
              href="/directors/new"
              className={buttonClasses({
                variant: "primary",
                className: "w-full shadow-brand sm:w-auto",
              })}
            >
              <Icon name="plus" className="h-4 w-4" />
              Nouveau directeur
            </Link>
          ) : undefined
        }
      />
      {agents ? (
        <DirectorsListContainer
          initialAgents={agents.items}
          departments={departments.items}
          canManage={canManage}
          actions={{ setStatus: setAgentStatusAction, bootstrap: bootstrapDirectorsAction }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/directors" what="Les agents" />
        </Card>
      )}
    </div>
  );
}
