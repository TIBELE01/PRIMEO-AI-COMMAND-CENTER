import { ToastProvider } from "@primeo/ui";
import type { Preferences } from "@primeo/shared";
import type { ReactNode } from "react";
import { PreferencesProvider } from "@/components/preferences-provider";
import { BrandMark } from "@/components/brand-mark";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { NotificationsProvider } from "@/components/notifications/notifications-provider";
import { MobileNav } from "@/components/shell/mobile-nav";
import { MobileTabBar } from "@/components/shell/mobile-tab-bar";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { SidebarNav } from "@/components/shell/sidebar-nav";
import { TopbarBreadcrumb } from "@/components/shell/topbar-breadcrumb";
import { UserMenu, type ShellUser } from "@/components/shell/user-menu";
import { pollNotificationsAction } from "@/services/notifications/actions";

/**
 * Coquille de l'espace authentifié — « Premium Executive Dashboard ».
 *  - Grand écran : navigation latérale claire fixe + barre supérieure fine (fil d'Ariane, compte).
 *  - Mobile : barre supérieure compacte, onglets bas (Accueil, Missions, Validations, Équipe, Plus)
 *    et tiroir donnant accès à toutes les destinations.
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
            className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-brand focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-on-brand"
          >
            Aller au contenu principal
          </a>
          <div className="lg:grid lg:grid-cols-[15.5rem_minmax(0,1fr)]">
            <aside className="sticky top-0 hidden h-dvh flex-col gap-3 overflow-y-auto border-r border-line/80 bg-surface py-5 lg:flex">
              <div className="px-5">
                <BrandMark />
              </div>
              <SidebarNav />
            </aside>

            <div className="flex min-h-dvh min-w-0 flex-col">
              <header className="sticky top-0 z-20 border-b border-line/70 bg-surface/85 backdrop-blur-md">
                <div className="flex h-14 items-center justify-between gap-3 px-3 sm:px-6 lg:px-8">
                  <div className="flex min-w-0 items-center gap-2">
                    <MobileNav />
                    <div className="lg:hidden">
                      <BrandMark showProduct={false} />
                    </div>
                    <div className="hidden lg:block">
                      <TopbarBreadcrumb />
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 sm:gap-1.5">
                    <ThemeToggle />
                    <NotificationBell />
                    <UserMenu user={user} />
                  </div>
                </div>
              </header>
              <main
                id="main-content"
                tabIndex={-1}
                className="flex-1 px-3 pt-5 pb-24 outline-none sm:px-6 sm:pt-7 lg:px-8 lg:pt-7 lg:pb-12"
              >
                <div className="mx-auto w-full max-w-6xl">{children}</div>
              </main>
            </div>
          </div>
          <MobileTabBar />
        </NotificationsProvider>
      </PreferencesProvider>
    </ToastProvider>
  );
}
