import { Card, PageHeader } from "@primeo/ui";
import { idParamsSchema } from "@primeo/shared";
import {
  ConversationViewContainer,
  NewConversationContainer,
} from "@/components/communication/containers";
import { activeDirectors } from "@/components/communication/participants";
import { allTemplates } from "@/components/communication/templates";
import { SettingsLoadError } from "@/components/settings/load-error";
import { getModule, moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import { fetchAgents } from "@/services/agents/api";
import {
  createRoomAction,
  loadConversationAction,
  setParticipantsAction,
  updateConversationAction,
  uploadAttachmentAction,
} from "@/services/communication/actions";
import { fetchTemplates, fetchVoiceStatus } from "@/services/communication/api";

export const metadata = moduleMetadata("communications");

export default async function NewConversationPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const definition = getModule("communications");
  const params = await searchParams;
  const [agents, access, personal, voice] = await Promise.all([
    fetchAgents().catch(() => null),
    fetchAccess().catch(() => null),
    fetchTemplates().catch(() => ({ items: [] })),
    fetchVoiceStatus().catch(() => null),
  ]);
  const canInvoke = access?.permissions.includes("agents.invoke") ?? false;
  const directors = agents ? activeDirectors(agents.items) : [];
  const requested = idParamsSchema.safeParse({ id: params["agent"] });
  const preset = requested.success
    ? directors.find((d) => d.agentId === requested.data.id)
    : undefined;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={definition.eyebrow}
        title={preset ? `Conversation avec ${preset.displayName}` : "Nouvelle conversation"}
        description={definition.description}
      />
      {!agents ? (
        <Card>
          <SettingsLoadError href="/communications/new" what="Les directeurs" />
        </Card>
      ) : preset ? (
        <ConversationViewContainer
          detail={null}
          newAgent={preset}
          canInvoke={canInvoke}
          directors={directors}
          templates={allTemplates(personal.items)}
          voice={voice?.enabled ?? false}
          actions={{
            load: loadConversationAction,
            update: updateConversationAction,
            setParticipants: setParticipantsAction,
            upload: uploadAttachmentAction,
          }}
        />
      ) : (
        <NewConversationContainer
          directors={directors}
          canInvoke={canInvoke}
          createRoom={createRoomAction}
        />
      )}
    </div>
  );
}
