import { idParamsSchema, OPENCODE_ROLE_LABELS, type OpenCodeThreadDetail } from "@primeo/shared";
import { Badge, buttonClasses, Card, EmptyState, PageHeader } from "@primeo/ui";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SettingsLoadError } from "@/components/settings/load-error";
import { ChatPanel } from "@/components/team/chat-panel";
import { StartChat } from "@/components/team/start-chat";
import { moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import {
  decideTeamPermissionAction,
  interruptTeamThreadAction,
  refreshTeamThreadAction,
  sendTeamMessageAction,
  startTeamThreadAction,
} from "@/services/opencode/actions";
import {
  fetchTeamAgents,
  fetchTeamOverview,
  fetchTeamThread,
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

/** Conversation directe fondateur ↔ agent OpenCode (DG IA en tête de liste). */
export default async function TeamAgentPage({ params }: { params: Promise<{ agentId: string }> }) {
  const { agentId } = await params;
  if (!idParamsSchema.safeParse({ id: agentId }).success) notFound();

  const access = await fetchAccess().catch(() => null);
  const canRead = access?.permissions.includes("opencode.read") ?? false;
  const canManage = access?.permissions.includes("opencode.manage") ?? false;
  if (!canRead) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          eyebrow="AI Team"
          title="Conversation avec un agent"
          description="Accès réservé aux rôles autorisés à lire l'équipe IA."
        />
        <Card>
          <p className="p-5 text-sm text-muted">
            Votre rôle ne donne pas accès aux conversations de l&apos;équipe IA (permission{" "}
            <code className="font-mono">opencode.read</code> requise).
          </p>
        </Card>
      </div>
    );
  }

  const [agents, threads, overview] = await Promise.all([
    optional("agents", fetchTeamAgents()),
    optional("conversations", fetchTeamThreads()),
    optional("vue d'ensemble", fetchTeamOverview()),
  ]);
  if (!agents) {
    return (
      <Card>
        <SettingsLoadError href={`/team/${agentId}`} what="L'agent demandé" />
      </Card>
    );
  }
  const agent = agents.items.find((item) => item.id === agentId);
  if (!agent) notFound();

  const thread = threads?.items.find((item) => item.agentId === agent.id) ?? null;
  const detail: OpenCodeThreadDetail | null =
    thread && canRead ? await optional("conversation", fetchTeamThread(thread.id)) : null;
  const connectorOnline = overview ? (overview.connector?.online ?? null) : null;

  const chatActions = {
    refresh: refreshTeamThreadAction,
    send: sendTeamMessageAction,
    interrupt: interruptTeamThreadAction,
    decidePermission: decideTeamPermissionAction,
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/team" className={buttonClasses({ size: "sm", variant: "ghost" })}>
          ← Toute l&apos;équipe
        </Link>
        {agent.isPrimary ? <Badge tone="brand">Interlocuteur principal</Badge> : null}
      </div>
      <PageHeader
        eyebrow="AI Team"
        title={agent.displayName}
        description={
          agent.description ?? `Agent OpenCode ${OPENCODE_ROLE_LABELS[agent.role]} de Primeo.`
        }
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge
              tone={
                agent.role === "dg" ? "brand" : agent.role === "direction" ? "accent" : "neutral"
              }
            >
              {OPENCODE_ROLE_LABELS[agent.role]}
              {agent.direction ? ` · ${agent.direction}` : ""}
            </Badge>
            {agent.modelName ? <Badge tone="neutral">{agent.modelName}</Badge> : null}
          </div>
        }
      />
      <p className="-mt-3 text-xs text-subtle">
        Agent OpenCode <code className="font-mono">{agent.opencodeId}</code>
        {agent.mode ? ` · mode ${agent.mode}` : ""} — aucune exécution N1/N2 sans votre approbation.
      </p>

      {detail ? (
        <ChatPanel
          key={detail.thread.id}
          initial={detail}
          agent={agent}
          canManage={canManage}
          connectorOnline={connectorOnline}
          actions={chatActions}
        />
      ) : (
        <StartChat
          agent={agent}
          canManage={canManage}
          connectorOnline={connectorOnline}
          actions={{ ...chatActions, start: startTeamThreadAction }}
        />
      )}

      {!threads ? (
        <Card>
          <EmptyState
            icon="alert"
            tone="danger"
            title="Conversations momentanément indisponibles"
            description="La liste des conversations n'a pas pu être chargée. Réessayez dans un instant."
            actions={
              <Link href={`/team/${agent.id}`} className={buttonClasses({ variant: "secondary" })}>
                Réessayer
              </Link>
            }
          />
        </Card>
      ) : null}
    </div>
  );
}
