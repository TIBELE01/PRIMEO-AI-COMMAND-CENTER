import { Card, PageHeader } from "@primeo/ui";
import type { Metadata } from "next";
import { KnowledgeBoard } from "@/components/operations/knowledge-board";
import { SettingsLoadError } from "@/components/settings/load-error";
import { fetchAccess } from "@/services/access/api";
import { fetchAgents } from "@/services/agents/api";
import { reindexKnowledgeAction, searchKnowledgeAction } from "@/services/governance/actions";
import { fetchKnowledgeStats } from "@/services/governance/api";

export const metadata: Metadata = { title: "Mémoire longue durée" };

export default async function KnowledgePage() {
  const [access, stats, agents] = await Promise.all([
    fetchAccess().catch(() => null),
    fetchKnowledgeStats().catch((error: unknown) => {
      console.error("[operations] index de mémoire indisponible", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
    fetchAgents().catch(() => null),
  ]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Mémoire"
        title="Mémoire longue durée"
        description="Conversations, missions, décisions et documents sont indexés pour que chaque directeur retrouve le contexte utile, même des semaines plus tard."
      />
      {stats ? (
        <KnowledgeBoard
          stats={stats}
          agents={(agents?.items ?? []).map((agent) => ({ id: agent.id, name: agent.displayName }))}
          canManage={access?.permissions.includes("jobs.manage") ?? false}
          actions={{ search: searchKnowledgeAction, reindex: reindexKnowledgeAction }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/operations/knowledge" what="L'index de mémoire" />
        </Card>
      )}
    </div>
  );
}
