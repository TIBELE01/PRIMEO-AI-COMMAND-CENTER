import { ModulePage } from "@/components/module-page";
import { moduleMetadata } from "@/config/modules";

export const metadata = moduleMetadata("directors");

export default function Page() {
  return <ModulePage id="directors" />;
}
