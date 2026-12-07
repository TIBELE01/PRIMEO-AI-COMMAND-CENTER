import { Card, PageHeader } from "@primeo/ui";
import { MeetingsList } from "@/components/executive/meetings-center";
import { SettingsLoadError } from "@/components/settings/load-error";
import { moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import { fetchAgents } from "@/services/agents/api";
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
import { fetchMeetings } from "@/services/executive/api";

export const metadata = moduleMetadata("meetings");

export default async function MeetingsPage() {
  const access = await fetchAccess().catch(() => null);
  const can = (code: string) => access?.permissions.includes(code as never) ?? false;
  const [list, agents] = await Promise.all([
    can("meetings.read") ? fetchMeetings().catch(() => null) : null,
    can("meetings.manage") ? fetchAgents().catch(() => null) : null,
  ]);
  const directors = (agents?.items ?? [])
    .filter((a) => a.status === "active")
    .map((a) => ({ id: a.id, name: a.displayName, department: a.departmentName ?? "—" }));
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Executive Meetings"
        title="Réunions de direction"
        description="Convoquez vos directeurs autour d'un ordre du jour. Ils s'expriment à tour de rôle ; un compte-rendu avec décisions et actions est rédigé, et chaque action peut devenir une mission."
      />
      {!can("meetings.read") ? (
        <Card>
          <p className="p-5 text-sm text-muted">Votre rôle ne donne pas accès aux réunions.</p>
        </Card>
      ) : list ? (
        <MeetingsList
          list={list}
          directors={directors}
          canManage={can("meetings.manage")}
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
      ) : (
        <Card>
          <SettingsLoadError href="/meetings" what="Les réunions" />
        </Card>
      )}
    </div>
  );
}
