import { ModulePage } from "@/components/module-page";
import { moduleMetadata } from "@/config/modules";

export const metadata = moduleMetadata("approvals");

export default function Page() {
  return <ModulePage id="approvals" />;
}
