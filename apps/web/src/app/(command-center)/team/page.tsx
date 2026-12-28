import { Card, PageHeader } from "@primeo/ui";
import { SettingsLoadError } from "@/components/settings/load-error";
import { TeamBoard } from "@/components/team/team-board";
import { moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import {
  createTeamConnectorAction,
  decideTeamPermissionAction,
  decideTeamRequestAction,
  interruptTeamThreadAction,
  refreshTeamPermissionsAction,
  refreshTeamRequestsAction,
  refreshTeamThreadAction,
  refreshTeamWorkspaceAction,
  sendTeamMessageAction,
  startTeamThreadAction,
  syncTeamNowAction,
} from "@/services/opencode/actions";
import {
  fetchTeamAgents,
  fetchTeamOverview,
  fetchTeamPermissions,
  fetchTeamRequests,
  fetchTeamThreads,
} from "@/services/opencode/api";

export const metadata = moduleMetadata("team");

const optional = <T,>(label: string, promise: Promise<T>): Promise<T | null> =>
  promise.catch((error: unknown) => {
    console.error(`[team] ${label} indisponible`, {
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  });

/** Messagerie Fondateur ↔ Agents IA : uniquement les données réelles remontées par Primeo Link. */
export default async function TeamPage() {
  const access = await fetchAccess().catch(() => null);
  const canRead = access?.permissions.includes("opencode.read") ?? false;
  const canManage = access?.permissions.includes("opencode.manage") ?? false;

  if (!canRead) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader
          eyebrow="AI Team"
          title="Équipe IA"
          description="Les agents OpenCode de Primeo et les conversations directes du fondateur."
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

  const [overview, agents, threads, permissions, requests] = await Promise.all([
    optional("vue d'ensemble", fetchTeamOverview()),
    optional("agents", fetchTeamAgents()),
    optional("conversations", fetchTeamThreads()),
    optional("permissions", fetchTeamPermissions()),
    optional("validations", fetchTeamRequests()),
  ]);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="AI Team"
        title="Messagerie Fondateur ↔ Agents IA"
        description="Dialoguez avec le DG IA, les 7 directions et les agents opérationnels. Disponibilités, réponses, permissions et validations proviennent exclusivement de Primeo Link — aucune donnée fictive."
      />
      {overview && agents && threads && permissions && requests ? (
        <TeamBoard
          initial={{
            overview,
            agents: agents.items,
            threads: threads.items,
            permissions: permissions.items,
            requests: requests.items,
          }}
          canManage={canManage}
          actions={{
            refresh: refreshTeamWorkspaceAction,
            threadDetail: refreshTeamThreadAction,
            startThread: startTeamThreadAction,
            sendMessage: sendTeamMessageAction,
            interruptThread: interruptTeamThreadAction,
            decidePermission: decideTeamPermissionAction,
            decideRequest: decideTeamRequestAction,
            refreshPermissions: refreshTeamPermissionsAction,
            refreshRequests: refreshTeamRequestsAction,
            syncNow: syncTeamNowAction,
            createConnector: createTeamConnectorAction,
          }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/team" what="La messagerie de l'équipe IA" />
        </Card>
      )}
    </div>
  );
}
