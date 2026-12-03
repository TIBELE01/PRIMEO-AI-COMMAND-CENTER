import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { CommandCenterLayout } from "@/layouts/command-center-layout";
import { getCurrentUser } from "@/services/auth/current-user";
import { fetchUnreadCount } from "@/services/notifications/api";

// L'espace authentifié n'est jamais mis en cache ni pré-rendu.
export const dynamic = "force-dynamic";

/**
 * Deuxième barrière (après src/proxy.ts) : l'utilisateur est revérifié côté serveur
 * avant tout rendu de l'espace privé.
 */
export default async function ProtectedLayout({ children }: { children: ReactNode }) {
  const current = await getCurrentUser();
  if (!current) {
    redirect("/login");
  }
  if (current.status === "unauthorized") {
    redirect("/auth/denied");
  }

  // Compteur initial de notifications ; en cas d'échec, la navigation s'affiche sans pastille
  // (le sondage réessaiera), et l'incident est journalisé.
  const unreadCount = await fetchUnreadCount().catch((error: unknown) => {
    console.warn("[notifications] compteur initial indisponible", {
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  });

  return (
    <CommandCenterLayout
      unreadCount={unreadCount}
      preferences={current.preferences}
      user={{
        fullName: current.profile.full_name,
        email: current.profile.email,
        role: current.profile.role,
      }}
    >
      {children}
    </CommandCenterLayout>
  );
}
