import { Card, PageHeader } from "@primeo/ui";
import type { Metadata } from "next";
import { AgentRuntimeBoard } from "@/components/operations/agent-runtime-board";
import { SettingsLoadError } from "@/components/settings/load-error";
import { refreshAgentRuntimeAction } from "@/services/operations/actions";
import { fetchAgentRuntime, fetchConsistency } from "@/services/operations/api";

export const metadata: Metadata = { title: "Surveillance des agents" };

export default async function AgentRuntimePage() {
  const [runtime, consistency] = await Promise.all([
    fetchAgentRuntime().catch((error: unknown) => {
      console.error("[operations] surveillance indisponible", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
    fetchConsistency().catch(() => null),
  ]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Orchestration"
        title="Surveillance des agents"
        description="Chaque agent qui travaille en arrière-plan émet un battement, un statut, un journal et un résultat consultable. Les échecs sont détectés, signalés et relancés selon la politique configurée."
      />
      {runtime ? (
        <AgentRuntimeBoard
          initial={runtime}
          consistency={consistency}
          refresh={refreshAgentRuntimeAction}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/operations/agents" what="La surveillance" />
        </Card>
      )}
    </div>
  );
}
