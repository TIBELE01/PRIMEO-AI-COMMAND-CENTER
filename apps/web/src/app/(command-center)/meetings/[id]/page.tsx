import { idParamsSchema } from "@primeo/shared";
import { Card, PageHeader } from "@primeo/ui";
import { notFound } from "next/navigation";
import { MeetingRoom } from "@/components/executive/meetings-center";
import { SettingsLoadError } from "@/components/settings/load-error";
import { moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import { fetchAgents } from "@/services/agents/api";
import { ApiError } from "@/services/api/client";
import {
  addMeetingActionAction,
  cancelMeetingAction,
  closeMeetingAction,
  createMeetingAction,
  getMeetingAction,
  meetingActionToMissionAction,
  meetingRoundAction,
  meetingTranscriptAction,
  setAgendaItemStatusAction,
  setMeetingActionStatusAction,
  startMeetingAction,
} from "@/services/executive/actions";
import { fetchMeeting, fetchMeetingTranscript } from "@/services/executive/api";

export const metadata = moduleMetadata("meetings");

export default async function MeetingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!idParamsSchema.safeParse({ id }).success) notFound();

  let meeting;
  try {
    meeting = await fetchMeeting(id);
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 403)) notFound();
    console.error("[meetings] détail indisponible", {
      message: error instanceof Error ? error.message : String(error),
    });
    return (
      <Card>
        <SettingsLoadError href={`/meetings/${id}`} what="La réunion" />
      </Card>
    );
  }
  const [access, transcript, agents] = await Promise.all([
    fetchAccess().catch(() => null),
    fetchMeetingTranscript(id).catch(() => null),
    fetchAgents().catch(() => null),
  ]);
  const canManage = access?.permissions.includes("meetings.manage") ?? false;
  const directors = (agents?.items ?? [])
    .filter((a) => a.status === "active")
    .map((a) => ({ id: a.id, name: a.displayName, department: a.departmentName ?? "—" }));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow="Executive Meetings" title={meeting.title} />
      <MeetingRoom
        initial={meeting}
        initialTranscript={transcript}
        directors={directors}
        canManage={canManage}
        actions={{
          create: createMeetingAction,
          get: getMeetingAction,
          transcript: meetingTranscriptAction,
          start: startMeetingAction,
          round: meetingRoundAction,
          close: closeMeetingAction,
          cancel: cancelMeetingAction,
          setItemStatus: setAgendaItemStatusAction,
          addAction: addMeetingActionAction,
          setActionStatus: setMeetingActionStatusAction,
          actionToMission: meetingActionToMissionAction,
        }}
      />
    </div>
  );
}
