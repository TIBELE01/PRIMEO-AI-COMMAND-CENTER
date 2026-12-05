"use client";

import { useRouter } from "next/navigation";
import { AgentDetail, type AgentDetailProps } from "./agent-detail";

/** Branche la navigation de Next.js : après une suppression, retour à la liste. */
export function AgentDetailContainer(props: Omit<AgentDetailProps, "onDeleted">) {
  const router = useRouter();
  return <AgentDetail {...props} onDeleted={() => router.push("/directors")} />;
}
