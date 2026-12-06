import type { ReactNode } from "react";
import { OperationsSubnav } from "@/components/operations/operations-subnav";

/** Navigation commune du module Opérations. */
export default function OperationsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-6">
      <OperationsSubnav />
      {children}
    </div>
  );
}
