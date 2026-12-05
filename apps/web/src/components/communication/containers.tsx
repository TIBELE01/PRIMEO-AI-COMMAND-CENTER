"use client";

import { useRouter } from "next/navigation";
import { ConversationView } from "./conversation-view";
import { NewConversation } from "./new-conversation";

/** Branche la navigation de Next.js : une conversation neuve prend l'URL de son identifiant. */
export function ConversationViewContainer(
  props: Omit<Parameters<typeof ConversationView>[0], "onCreated">,
) {
  const router = useRouter();
  return (
    <ConversationView {...props} onCreated={(id) => router.replace(`/communications/${id}`)} />
  );
}

export function NewConversationContainer(
  props: Omit<Parameters<typeof NewConversation>[0], "onOpen" | "onDirect">,
) {
  const router = useRouter();
  return (
    <NewConversation
      {...props}
      onOpen={(id) => router.push(`/communications/${id}`)}
      onDirect={(agentId) => router.push(`/communications/new?agent=${agentId}`)}
    />
  );
}
