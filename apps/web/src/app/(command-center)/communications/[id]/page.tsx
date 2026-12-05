import { PageHeader } from "@primeo/ui";
import { idParamsSchema } from "@primeo/shared";
import { notFound } from "next/navigation";
import { ConversationViewContainer } from "@/components/communication/containers";
import { activeDirectors } from "@/components/communication/participants";
import { getModule, moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import { fetchAgents } from "@/services/agents/api";
import { ApiError } from "@/services/api/client";
import {
  loadConversationAction,
  setParticipantsAction,
  updateConversationAction,
  uploadAttachmentAction,
} from "@/services/communication/actions";
import { fetchConversation } from "@/services/communication/api";

export const metadata = moduleMetadata("communications");

export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const parsed = idParamsSchema.safeParse(await params);
  if (!parsed.success) notFound();
  const definition = getModule("communications");
  const [detail, agents, access] = await Promise.all([
    fetchConversation(parsed.data.id).catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }),
    fetchAgents().catch(() => null),
    fetchAccess().catch(() => null),
  ]);
  if (!detail) notFound();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={definition.eyebrow}
        title={definition.label}
        description="Conversation enregistrée : reprenez-la, renommez-la ou archivez-la."
      />
      <ConversationViewContainer
        key={detail.conversation.id}
        detail={detail}
        canInvoke={access?.permissions.includes("agents.invoke") ?? false}
        directors={agents ? activeDirectors(agents.items) : []}
        actions={{
          load: loadConversationAction,
          update: updateConversationAction,
          setParticipants: setParticipantsAction,
          upload: uploadAttachmentAction,
        }}
      />
    </div>
  );
}
