import { ModulePage } from "@/components/module-page";
import { moduleMetadata } from "@/config/modules";

export const metadata = moduleMetadata("missions");

export default function Page() {
  return <ModulePage id="missions" />;
}
