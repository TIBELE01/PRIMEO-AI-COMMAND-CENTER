import { idParamsSchema } from "@primeo/shared";
import { Card } from "@primeo/ui";
import { notFound } from "next/navigation";
import { AgentDetailContainer } from "@/components/agents/agent-detail-container";
import { SettingsLoadError } from "@/components/settings/load-error";
import { moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import {
  addMemoryAction,
  createAgentAction,
  addObjectiveAction,
  compactMemoryAction,
  deleteAgentAction,
  deleteTemplateAction,
  grantToolAction,
  invokeAgentAction,
  loadActivityAction,
  previewPromptAction,
  saveTemplateAction,
  removeMemoryAction,
  removeObjectiveAction,
  revokeToolAction,
  updateAgentAction,
  updateObjectiveAction,
} from "@/services/agents/actions";
import * as api from "@/services/agents/api";
import { ApiError } from "@/services/api/client";
import { fetchProfile } from "@/services/profile/api";
import { fetchOrgChart } from "@/services/missions/operations-api";
import { loadAgentTasksAction } from "@/services/missions/operations-actions";

export const metadata = moduleMetadata("directors");

/** Donnée facultative : un échec (ou un droit absent) donne `null`, jamais une page cassée. */
const optional = <T,>(label: string, promise: Promise<T>): Promise<T | null> =>
  promise.catch((error: unknown) => {
    console.error(`[agents] ${label} indisponible`, {
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  });

export default async function DirectorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!idParamsSchema.safeParse({ id }).success) notFound();

  let agent;
  try {
    agent = await api.fetchAgent(id);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    console.error("[agents] fiche indisponible", {
      message: error instanceof Error ? error.message : String(error),
    });
    return (
      <Card>
        <SettingsLoadError href={`/directors/${id}`} what="La fiche de l'agent" />
      </Card>
    );
  }

  const [
    objectives,
    tools,
    capabilities,
    missions,
    conversations,
    activity,
    memory,
    context,
    access,
    profile,
    templates,
    orgChart,
  ] = await Promise.all([
    optional("objectifs", api.fetchObjectives(id)),
    optional("outils", api.fetchTools(id)),
    optional("capacités", api.fetchCapabilities()),
    optional("missions", api.fetchMissions(id)),
    optional("conversations", api.fetchConversations(id)),
    optional("activité", api.fetchActivity(id)),
    optional("mémoire", api.fetchMemory(id)),
    optional("contexte", api.fetchMemoryContext(id)),
    optional("accès", fetchAccess()),
    optional("profil", fetchProfile()),
    optional("modèles", api.fetchTemplates()),
    optional("organigramme", fetchOrgChart()),
  ]);

  return (
    <AgentDetailContainer
      agent={agent}
      objectives={objectives?.items ?? []}
      tools={tools?.items ?? []}
      capabilities={capabilities?.items ?? []}
      missions={missions?.items ?? null}
      conversations={conversations?.items ?? null}
      activity={activity?.items ?? null}
      activityNext={activity?.nextBefore ?? null}
      templates={templates?.items ?? []}
      canInvoke={access?.permissions.includes("agents.invoke") ?? false}
      memory={memory ? { entries: memory.items, stats: memory.stats, context } : null}
      canManage={access?.permissions.includes("agents.manage") ?? false}
      team={{
        members: orgChart ? orgChart.items.filter((node) => node.supervisorId === id) : null,
        actions: { loadTasks: loadAgentTasksAction, create: createAgentAction },
      }}
      timeZone={profile?.preferences.timeZone}
      actions={{
        update: updateAgentAction.bind(null, id),
        invoke: invokeAgentAction.bind(null, id),
        loadActivity: loadActivityAction.bind(null, id),
        promptTools: {
          preview: previewPromptAction,
          saveTemplate: saveTemplateAction,
          deleteTemplate: deleteTemplateAction,
        },
        remove: deleteAgentAction.bind(null, id),
        objectives: {
          add: addObjectiveAction.bind(null, id),
          update: updateObjectiveAction.bind(null, id),
          remove: removeObjectiveAction.bind(null, id),
        },
        tools: { grant: grantToolAction.bind(null, id), revoke: revokeToolAction.bind(null, id) },
        memory: {
          add: addMemoryAction.bind(null, id),
          remove: removeMemoryAction.bind(null, id),
          compact: compactMemoryAction.bind(null, id),
        },
      }}
    />
  );
}
