import { ModulePage } from "@/components/module-page";
import { moduleMetadata } from "@/config/modules";

export const metadata = moduleMetadata("communications");

export default function Page() {
  return <ModulePage id="communications" />;
}
