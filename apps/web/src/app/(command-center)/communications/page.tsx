import { buttonClasses, Card, Icon, PageHeader } from "@primeo/ui";
import Link from "next/link";
import { ConversationList } from "@/components/communication/conversation-list";
import { SettingsLoadError } from "@/components/settings/load-error";
import { getModule, moduleMetadata } from "@/config/modules";
import {
  listConversationsAction,
  searchConversationsAction,
} from "@/services/communication/actions";
import { fetchConversations } from "@/services/communication/api";

export const metadata = moduleMetadata("communications");

export default async function CommunicationsPage() {
  const definition = getModule("communications");
  const page = await fetchConversations({ status: "open" }).catch((error: unknown) => {
    console.error("[communication] chargement impossible", {
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={definition.eyebrow}
        title={definition.label}
        description={definition.description}
        actions={
          <Link href="/communications/new" className={buttonClasses({ variant: "primary" })}>
            <Icon name="plus" className="h-4 w-4" />
            Nouvelle conversation
          </Link>
        }
      />
      {page ? (
        <ConversationList
          initial={page}
          actions={{ list: listConversationsAction, search: searchConversationsAction }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/communications" what="Les conversations" />
        </Card>
      )}
    </div>
  );
}
