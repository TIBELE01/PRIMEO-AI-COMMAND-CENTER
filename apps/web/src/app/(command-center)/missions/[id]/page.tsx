import { idParamsSchema } from "@primeo/shared";
import { Card, PageHeader } from "@primeo/ui";
import { notFound } from "next/navigation";
import { CoordinationPanel } from "@/components/missions/coordination-panel";
import { MissionDetail } from "@/components/missions/mission-detail";
import { SettingsLoadError } from "@/components/settings/load-error";
import { moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import { fetchAgents } from "@/services/agents/api";
import { fetchCoordination } from "@/services/governance/api";
import { ApiError } from "@/services/api/client";
import {
  changeMissionStatusAction,
  deleteMissionAction,
  setMissionAssignmentsAction,
  updateMissionAction,
} from "@/services/missions/actions";
import { fetchMission } from "@/services/missions/api";
import {
  deleteMissionThreadCommentAction,
  executeMissionAction,
  postThreadCommentAction,
  reviewMissionDeliverableAction,
  submitDeliverableAction,
  templateFromMissionAction,
} from "@/services/missions/operations-actions";
import { fetchProfile } from "@/services/profile/api";

export const metadata = moduleMetadata("missions");

export default async function MissionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!idParamsSchema.safeParse({ id }).success) notFound();

  let mission;
  try {
    mission = await fetchMission(id);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    console.error("[missions] détail indisponible", {
      message: error instanceof Error ? error.message : String(error),
    });
    return (
      <Card>
        <SettingsLoadError href={`/missions/${id}`} what="La mission" />
      </Card>
    );
  }

  const [access, agents, profile, coordination] = await Promise.all([
    fetchAccess().catch(() => null),
    fetchAgents().catch(() => null),
    fetchProfile().catch(() => null),
    fetchCoordination(id).catch(() => null),
  ]);
  const canManage = access?.permissions.includes("missions.manage") ?? false;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow="Mission Control" title={mission.title} />
      <MissionDetail
        mission={mission}
        canManage={canManage}
        timeZone={profile?.preferences.timeZone}
        agents={(agents?.items ?? [])
          .filter((agent) => agent.status === "active")
          .map((agent) => ({
            id: agent.id,
            displayName: agent.displayName,
            title: agent.title,
            departmentName: agent.departmentName,
          }))}
        actions={{
          update: updateMissionAction.bind(null, id),
          assign: setMissionAssignmentsAction.bind(null, id),
          changeStatus: changeMissionStatusAction.bind(null, id),
          remove: deleteMissionAction.bind(null, id),
          execute: executeMissionAction.bind(null, id),
          submitDeliverable: submitDeliverableAction.bind(null, id),
          reviewDeliverable: reviewMissionDeliverableAction.bind(null, id),
          saveAsTemplate: templateFromMissionAction.bind(null, id),
          discussion: {
            post: postThreadCommentAction.bind(null, id),
            remove: deleteMissionThreadCommentAction.bind(null, id),
          },
        }}
      />
      {coordination ? <CoordinationPanel coordination={coordination} /> : null}
    </div>
  );
}
