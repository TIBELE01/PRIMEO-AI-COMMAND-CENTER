import { PageHeader } from "@primeo/ui";
import { MessageSearch } from "@/components/communication/message-search";
import { activeDirectors } from "@/components/communication/participants";
import { getModule, moduleMetadata } from "@/config/modules";
import { fetchAgents } from "@/services/agents/api";
import { searchMessagesAction } from "@/services/communication/actions";

export const metadata = moduleMetadata("communications");

export default async function SearchPage() {
  const definition = getModule("communications");
  const agents = await fetchAgents().catch(() => null);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={definition.eyebrow}
        title="Recherche dans les conversations"
        description="Retrouvez un échange par mot-clé, directeur, période ou type de message ; triez, puis exportez les résultats."
      />
      <MessageSearch
        directors={agents ? activeDirectors(agents.items) : []}
        actions={{ search: searchMessagesAction }}
      />
    </div>
  );
}
