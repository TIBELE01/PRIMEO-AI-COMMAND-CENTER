import { Card, PageHeader } from "@primeo/ui";
import { SettingsLoadError } from "@/components/settings/load-error";
import { TeamBoard } from "@/components/team/team-board";
import { moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import {
  createTeamConnectorAction,
  refreshTeamBoardAction,
  syncTeamNowAction,
} from "@/services/opencode/actions";
import { fetchTeamAgents, fetchTeamOverview, fetchTeamThreads } from "@/services/opencode/api";

export const metadata = moduleMetadata("team");

const optional = <T,>(label: string, promise: Promise<T>): Promise<T | null> =>
  promise.catch((error: unknown) => {
    console.error(`[team] ${label} indisponible`, {
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  });

/** Équipe IA : les 24 agents OpenCode, l'appairage de Primeo Link et les conversations directes. */
export default async function TeamPage() {
  const access = await fetchAccess().catch(() => null);
  const canRead = access?.permissions.includes("opencode.read") ?? false;
  const canManage = access?.permissions.includes("opencode.manage") ?? false;

  if (!canRead) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          eyebrow="AI Team"
          title="Équipe IA"
          description="Les 24 agents OpenCode de Primeo et les conversations directes du fondateur."
        />
        <Card>
          <p className="p-5 text-sm text-muted">
            Votre rôle ne donne pas accès à l&apos;équipe IA (permission{" "}
            <code className="font-mono">opencode.read</code> requise).
          </p>
        </Card>
      </div>
    );
  }

  const [overview, agents, threads] = await Promise.all([
    optional("vue d'ensemble", fetchTeamOverview()),
    optional("agents", fetchTeamAgents()),
    optional("conversations", fetchTeamThreads()),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="AI Team"
        title="Équipe IA"
        description="Le DG IA en interlocuteur principal, les 7 directions et les 16 agents opérationnels. Dialoguez directement avec chacun ; les réponses arrivent via Primeo Link, le connecteur sortant installé sur Termux."
      />
      {overview && agents && threads ? (
        <TeamBoard
          initial={{ overview, agents: agents.items, threads: threads.items }}
          canManage={canManage}
          actions={{
            refresh: refreshTeamBoardAction,
            syncNow: syncTeamNowAction,
            createConnector: createTeamConnectorAction,
          }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/team" what="L'équipe IA" />
        </Card>
      )}
    </div>
  );
}
