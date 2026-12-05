import { buttonClasses, Card, Icon, PageHeader } from "@primeo/ui";
import Link from "next/link";
import { ConversationList } from "@/components/communication/conversation-list";
import { SettingsLoadError } from "@/components/settings/load-error";
import { getModule, moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import {
  createFolderAction,
  deleteFolderAction,
  listConversationsAction,
  listFoldersAction,
  organizeConversationAction,
  searchConversationsAction,
  updateFolderAction,
} from "@/services/communication/actions";
import { fetchConversations, fetchFolders } from "@/services/communication/api";

export const metadata = moduleMetadata("communications");

export default async function CommunicationsPage() {
  const definition = getModule("communications");
  const [page, pinned, folders, access] = await Promise.all([
    fetchConversations({ status: "open", pinned: false }).catch((error: unknown) => {
      console.error("[communication] chargement impossible", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
    fetchConversations({ status: "open", pinned: true, limit: 50 }).catch(() => null),
    fetchFolders().catch(() => null),
    fetchAccess().catch(() => null),
  ]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={definition.eyebrow}
        title={definition.label}
        description={definition.description}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href="/communications/search" className={buttonClasses({ variant: "secondary" })}>
              <Icon name="search" className="h-4 w-4" />
              Recherche avancée
            </Link>
            <Link
              href="/communications/templates"
              className={buttonClasses({ variant: "secondary" })}
            >
              Modèles
            </Link>
            <Link href="/communications/new" className={buttonClasses({ variant: "primary" })}>
              <Icon name="plus" className="h-4 w-4" />
              Nouvelle conversation
            </Link>
          </div>
        }
      />
      {page ? (
        <ConversationList
          initial={page}
          pinned={pinned?.items ?? []}
          folders={folders?.items ?? []}
          canWrite={access?.permissions.includes("agents.invoke") ?? false}
          actions={{
            list: listConversationsAction,
            search: searchConversationsAction,
            organize: organizeConversationAction,
            listFolders: listFoldersAction,
            folders: {
              create: createFolderAction,
              update: updateFolderAction,
              remove: deleteFolderAction,
            },
          }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/communications" what="Les conversations" />
        </Card>
      )}
    </div>
  );
}
