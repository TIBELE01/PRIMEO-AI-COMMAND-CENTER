import { Card, PageHeader } from "@primeo/ui";
import type { Metadata } from "next";
import { ToolLogBoard } from "@/components/operations/tool-log-board";
import { SettingsLoadError } from "@/components/settings/load-error";
import { fetchAccess } from "@/services/access/api";
import { fetchAgents } from "@/services/agents/api";
import {
  refreshToolLogAction,
  saveToolLimitAction,
  simulateToolAction,
} from "@/services/governance/actions";
import { fetchToolLog } from "@/services/governance/api";
import { fetchToolMatrix } from "@/services/operations/api";

export const metadata: Metadata = { title: "Journal des outils" };

const quiet = (what: string) => (error: unknown) => {
  console.error(`[operations] ${what} indisponible`, {
    message: error instanceof Error ? error.message : String(error),
  });
  return null;
};

export default async function ToolLogPage() {
  const [access, log, matrix, agents] = await Promise.all([
    fetchAccess().catch(() => null),
    fetchToolLog({ limit: 60 }).catch(quiet("journal des outils")),
    fetchToolMatrix().catch(quiet("registre d'outils")),
    fetchAgents().catch(() => null),
  ]);
  const permissions = access?.permissions ?? [];
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Gouvernance"
        title="Exécution sécurisée des outils"
        description="Tout appel d'outil d'un agent est validé, limité en fréquence et journalisé. Les actions sensibles sont simulées avant d'être exécutées."
      />
      {log ? (
        <ToolLogBoard
          initial={log}
          agents={(agents?.items ?? [])
            .filter((agent) => agent.status === "active")
            .map((agent) => ({ id: agent.id, name: agent.displayName }))}
          tools={(matrix?.tools ?? []).map((tool) => ({
            name: tool.name,
            title: tool.title,
            effect: tool.effect,
          }))}
          canManage={permissions.includes("jobs.manage")}
          canSimulate={permissions.includes("agents.invoke")}
          actions={{
            refresh: refreshToolLogAction,
            saveLimit: saveToolLimitAction,
            simulate: simulateToolAction,
          }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/operations/tool-log" what="Le journal des outils" />
        </Card>
      )}
    </div>
  );
}
