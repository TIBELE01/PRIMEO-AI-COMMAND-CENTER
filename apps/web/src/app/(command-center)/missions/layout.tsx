import type { ReactNode } from "react";
import { MissionSubnav } from "@/components/missions/mission-subnav";
import { fetchDeliveries } from "@/services/missions/operations-api";

/** Navigation commune du module Missions ; le badge compte les livrables à examiner. */
export default async function MissionsLayout({ children }: { children: ReactNode }) {
  const pending = await fetchDeliveries({ filter: "pending", limit: 1 })
    .then((list) => list.pendingCount)
    .catch(() => 0);
  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      <MissionSubnav pendingDeliveries={pending} />
      {children}
    </div>
  );
}
