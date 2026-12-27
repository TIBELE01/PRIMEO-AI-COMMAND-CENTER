import { Avatar, ToastProvider } from "@primeo/ui";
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

const ROLE_LABELS: Record<string, string> = {
  executive: "Président-directeur général",
  administrator: "Administrateur",
  observer: "Observateur",
};

/**
 * Coquille de l'espace authentifié — « Premium Executive Dashboard ».
 *  - Grand écran : panneau latéral bleu nuit flottant (marque, profil, 18 modules) + barre
 *    supérieure translucide (fil d'Ariane, thème, notifications, compte).
 *  - Mobile : barre supérieure compacte et barre d'onglets flottante en bas
 *    (Accueil, Missions, Validations, Équipe, Plus) qui ouvre le tiroir de navigation complet.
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
            className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-xl focus:bg-brand focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
          >
            Aller au contenu principal
          </a>
          <div className="lg:grid lg:grid-cols-[17rem_minmax(0,1fr)]">
            <aside className="sticky top-0 hidden h-dvh p-3 lg:block">
              <div className="relative flex h-full flex-col gap-4 overflow-y-auto overflow-x-hidden rounded-[2rem] bg-[linear-gradient(180deg,#0b2450_0%,#081b3b_46%,#06132b_100%)] py-5 text-white shadow-sidebar ring-1 ring-white/10 [scrollbar-width:thin]">
                <span
                  aria-hidden
                  className="pointer-events-none absolute -top-16 -left-10 h-48 w-48 rounded-full bg-[#2f7bff]/40 blur-3xl"
                />
                <span
                  aria-hidden
                  className="pointer-events-none absolute right-[-4rem] bottom-10 h-52 w-52 rounded-full bg-[#22d3ee]/20 blur-3xl"
                />
                <div className="relative px-5">
                  <BrandMark tone="inverse" />
                </div>
                <div className="relative mx-4 flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.07] p-3 backdrop-blur">
                  <Avatar
                    name={user.fullName}
                    className="ring-2 ring-white/25 ring-offset-2 ring-offset-night-900"
                  />
                  <div className="flex min-w-0 flex-col">
                    <p className="truncate text-[13px] font-semibold text-white">{user.fullName}</p>
                    <p className="truncate text-[11px] text-blue-200/70">
                      {ROLE_LABELS[user.role] ?? user.role}
                    </p>
                  </div>
                </div>
                <div className="relative flex min-h-0 flex-1 flex-col">
                  <SidebarNav />
                </div>
              </div>
            </aside>

            <div className="flex min-h-dvh min-w-0 flex-col">
              <header className="sticky top-0 z-20 border-b border-white/60 bg-canvas/75 backdrop-blur-xl dark:border-line/50">
                <div className="flex h-16 items-center justify-between gap-3 px-3 sm:px-6 lg:px-8">
                  <div className="flex min-w-0 items-center gap-2">
                    <MobileNav />
                    <div className="lg:hidden">
                      <BrandMark showProduct={false} />
                    </div>
                    <div className="hidden rounded-full border border-line/60 bg-surface/70 px-4 py-1.5 shadow-xs backdrop-blur lg:block">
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
                className="flex-1 px-3 pt-5 pb-28 outline-none sm:px-6 sm:pt-7 lg:px-8 lg:pt-8 lg:pb-12"
              >
                <div className="mx-auto w-full max-w-7xl">{children}</div>
              </main>
            </div>
          </div>
          <MobileTabBar />
        </NotificationsProvider>
      </PreferencesProvider>
    </ToastProvider>
  );
}
