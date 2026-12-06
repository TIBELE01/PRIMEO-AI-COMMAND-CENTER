import { PageHeader } from "@primeo/ui";
import type { ReactNode } from "react";
import { visibleSections } from "@/components/settings/sections";
import { SettingsNav } from "@/components/settings/settings-nav";
import { fetchAccess } from "@/services/access/api";

export default async function SettingsLayout({ children }: { children: ReactNode }) {
  // Droits indisponibles : seules les sections personnelles sont proposées (les pages
  // d'administration restent refusées par l'API de toute façon).
  const access = await fetchAccess().catch(() => null);
  const sections = visibleSections(access?.permissions ?? []);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Espace personnel"
        title="Paramètres"
        description="Votre profil, vos préférences et la sécurité de votre compte."
      />
      <SettingsNav sections={sections} />
      <div className="flex max-w-3xl flex-col gap-6">{children}</div>
    </div>
  );
}
