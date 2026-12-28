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
 *  - Grand écran : panneau latéral bleu nuit flottant (marque, 18 modules, profil en pied) +
 *    barre supérieure translucide (fil d'Ariane, thème, notifications, compte).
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
          <div className="lg:grid lg:grid-cols-[17.5rem_minmax(0,1fr)]">
            <aside className="sticky top-0 hidden h-dvh p-3 lg:block">
              <div className="relative flex h-full flex-col overflow-hidden rounded-[2.25rem] bg-[linear-gradient(168deg,#0a224e_0%,#081c40_42%,#05122c_100%)] text-white shadow-sidebar ring-1 ring-white/10">
                <span
                  aria-hidden
                  className="pointer-events-none absolute -top-20 -left-16 h-56 w-56 rounded-full bg-[#2f7bff]/45 blur-3xl"
                />
                <span
                  aria-hidden
                  className="pointer-events-none absolute top-1/3 -right-20 h-48 w-48 rounded-full bg-[#22d3ee]/18 blur-3xl"
                />
                <span
                  aria-hidden
                  className="pointer-events-none absolute -bottom-20 -left-10 h-48 w-48 rounded-full bg-accent/15 blur-3xl"
                />
                <span
                  aria-hidden
                  className="pointer-events-none absolute top-0 right-8 left-8 h-px bg-gradient-to-r from-transparent via-white/35 to-transparent"
                />

                <div className="relative px-5 pt-6 pb-4">
                  <BrandMark tone="inverse" />
                </div>

                <div className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto [scrollbar-width:thin]">
                  <SidebarNav />
                </div>

                <div className="relative p-3 pt-2">
                  <div className="flex items-center gap-3 rounded-[1.4rem] border border-white/10 bg-white/[0.07] p-3 backdrop-blur">
                    <span className="relative shrink-0">
                      <Avatar
                        name={user.fullName}
                        className="ring-2 ring-white/25 ring-offset-2 ring-offset-[#081c40]"
                      />
                      <span
                        aria-hidden
                        className="absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full bg-emerald-400 ring-2 ring-[#081c40]"
                      />
                    </span>
                    <div className="flex min-w-0 flex-1 flex-col">
                      <p className="truncate text-[13px] font-semibold text-white">
                        {user.fullName}
                      </p>
                      <p className="truncate text-[11px] text-blue-200/65">
                        {ROLE_LABELS[user.role] ?? user.role}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </aside>

            <div className="flex min-h-dvh min-w-0 flex-col">
              <header className="sticky top-0 z-20 bg-canvas/70 backdrop-blur-xl">
                <div className="flex h-16 items-center justify-between gap-3 px-3 sm:px-6 lg:px-9">
                  <div className="flex min-w-0 items-center gap-2">
                    <MobileNav />
                    <div className="lg:hidden">
                      <BrandMark showProduct={false} />
                    </div>
                    <div className="hidden rounded-full border border-white/70 bg-surface/75 px-4 py-1.5 shadow-xs backdrop-blur lg:block">
                      <TopbarBreadcrumb />
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    <ThemeToggle />
                    <NotificationBell />
                    <UserMenu user={user} />
                  </div>
                </div>
              </header>
              <main
                id="main-content"
                tabIndex={-1}
                className="flex-1 px-3 pt-3 pb-32 outline-none sm:px-6 sm:pt-5 lg:px-9 lg:pt-6 lg:pb-14"
              >
                <div className="mx-auto w-full max-w-[90rem]">{children}</div>
              </main>
            </div>
          </div>
          <MobileTabBar />
        </NotificationsProvider>
      </PreferencesProvider>
    </ToastProvider>
  );
}
