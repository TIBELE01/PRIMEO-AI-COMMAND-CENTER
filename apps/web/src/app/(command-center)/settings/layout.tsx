import { PageHeader } from "@primeo/ui";
import type { ReactNode } from "react";
import { SettingsNav } from "@/components/settings/settings-nav";

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Espace personnel"
        title="Paramètres"
        description="Votre profil, vos préférences et la sécurité de votre compte."
      />
      <SettingsNav />
      <div className="flex max-w-3xl flex-col gap-6">{children}</div>
    </div>
  );
}
