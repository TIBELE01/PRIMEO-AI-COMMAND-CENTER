import { ToastProvider } from "@primeo/ui";
import type { Preferences } from "@primeo/shared";
import type { ReactNode } from "react";
import { PreferencesProvider } from "@/components/preferences-provider";
import { BrandMark } from "@/components/brand-mark";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { NotificationsProvider } from "@/components/notifications/notifications-provider";
import { MobileNav } from "@/components/shell/mobile-nav";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { SidebarNav } from "@/components/shell/sidebar-nav";
import { TopbarBreadcrumb } from "@/components/shell/topbar-breadcrumb";
import { UserMenu, type ShellUser } from "@/components/shell/user-menu";
import { pollNotificationsAction } from "@/services/notifications/actions";

/**
 * Coquille de l'espace authentifié.
 *  - Grand écran : navigation latérale bleu nuit fixe + barre supérieure (fil d'Ariane, menu utilisateur).
 *  - Mobile : barre supérieure avec bouton de menu ouvrant la navigation en tiroir.
 * Le choix d'une navigation latérale s'impose : 9 destinations réparties en groupes, un nombre
 * qui ne tient pas dans une barre horizontale et qui grandira avec les modules.
 */
export function CommandCenterLayout({
  user,
  unreadCount,
  preferences,
  children,
}: {
  user: ShellUser;
  preferences: Preferences;
  /** Notifications non lues au chargement ; null si l'API n'a pas répondu. */
  unreadCount: number | null;
  children: ReactNode;
}) {
  return (
    <ToastProvider>
      <PreferencesProvider preferences={preferences}>
        <NotificationsProvider
          initialUnreadCount={unreadCount}
          poll={pollNotificationsAction}
          toastPreferences={preferences.notifications.toasts}
        >
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-brand focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-on-brand"
          >
            Aller au contenu principal
          </a>
          <div className="lg:grid lg:grid-cols-[16rem_minmax(0,1fr)]">
            <aside className="sticky top-0 hidden h-dvh flex-col gap-4 overflow-y-auto border-r border-night-800 bg-night-900 py-6 lg:flex">
              <div className="px-6">
                <BrandMark tone="inverse" />
              </div>
              <SidebarNav />
            </aside>

            <div className="flex min-h-dvh min-w-0 flex-col">
              <header className="sticky top-0 z-20 border-b border-line bg-surface/90 backdrop-blur">
                <div className="flex h-16 items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
                  <div className="flex min-w-0 items-center gap-3">
                    <MobileNav />
                    <div className="lg:hidden">
                      <BrandMark showProduct={false} />
                    </div>
                    <div className="hidden lg:block">
                      <TopbarBreadcrumb />
                    </div>
                  </div>
                  <div className="flex items-center gap-1 sm:gap-2">
                    <ThemeToggle />
                    <NotificationBell />
                    <UserMenu user={user} />
                  </div>
                </div>
              </header>
              <main
                id="main-content"
                tabIndex={-1}
                className="flex-1 px-4 py-8 outline-none sm:px-8 sm:py-12 lg:px-12"
              >
                <div className="mx-auto w-full max-w-6xl">{children}</div>
              </main>
            </div>
          </div>
        </NotificationsProvider>
      </PreferencesProvider>
    </ToastProvider>
  );
}
