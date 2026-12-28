import { Icon, ToastProvider } from "@primeo/ui";
import type { Preferences } from "@primeo/shared";
import type { ReactNode } from "react";
import { PreferencesProvider } from "@/components/preferences-provider";
import { BrandMark } from "@/components/brand-mark";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { NotificationsProvider } from "@/components/notifications/notifications-provider";
import { MobileNav } from "@/components/shell/mobile-nav";
import { MobileTabBar } from "@/components/shell/mobile-tab-bar";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { SidebarLogout, SidebarNav } from "@/components/shell/sidebar-nav";
import { UserMenu, type ShellUser } from "@/components/shell/user-menu";
import { pollNotificationsAction } from "@/services/notifications/actions";

/**
 * Coquille de l'espace authentifié, alignée sur la maquette « Inventory Management » :
 *  - Grand écran : sidebar bleu pétrole uni (#1B3B4F) pleine hauteur collée au bord gauche
 *    (profil en tête, 18 modules au centre, « Déconnexion » seule en pied) ; barre supérieure
 *    sobre « Bonjour {Prénom} ! » + recherche pilule blanche + switch lune navy + cloche outline.
 *  - Mobile : barre supérieure compacte et barre d'onglets en bas (Accueil, Missions,
 *    Validations, Équipe, Plus) ouvrant le tiroir de navigation complet.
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
  const firstName = user.fullName.trim().split(/\s+/)[0] || user.fullName;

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
          <div className="lg:grid lg:grid-cols-[15.5rem_minmax(0,1fr)]">
            <aside className="sticky top-0 z-30 hidden h-dvh flex-col bg-[#1b3b4f] text-white lg:flex">
              <div className="relative z-30 shrink-0 px-3 pt-5 pb-2">
                <UserMenu user={user} appearance="sidebar" />
              </div>

              <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto [scrollbar-width:thin]">
                <SidebarNav />
              </div>

              <div className="shrink-0 border-t border-white/[0.08]">
                <div className="flex items-center justify-center px-4 pt-2.5 pb-1 opacity-85">
                  <BrandMark tone="inverse" showProduct={false} />
                </div>
                <SidebarLogout />
              </div>
            </aside>

            <div className="flex min-h-dvh min-w-0 flex-col">
              <header className="sticky top-0 z-20 bg-canvas">
                <div className="flex h-16 items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6 lg:px-8">
                  <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
                    <MobileNav user={user} />
                    <p className="min-w-0 truncate text-[19px] font-bold tracking-[-0.02em] text-ink sm:text-[21px]">
                      Bonjour {firstName} !
                    </p>
                    <form
                      action="/missions"
                      method="get"
                      role="search"
                      aria-label="Rechercher une mission"
                      className="ml-auto hidden h-10 w-48 shrink-0 items-center rounded-full bg-surface pr-1.5 pl-4 shadow-card md:flex lg:ml-6 lg:w-56 xl:w-64"
                    >
                      <label htmlFor="topbar-mission-search" className="sr-only">
                        Rechercher une mission
                      </label>
                      <input
                        id="topbar-mission-search"
                        type="search"
                        name="q"
                        placeholder="Rechercher"
                        className="min-w-0 flex-1 bg-transparent text-[13px] text-ink placeholder:text-subtle focus:outline-none"
                      />
                      <button
                        type="submit"
                        aria-label="Lancer la recherche"
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-surface-muted hover:text-ink"
                      >
                        <Icon name="search" className="h-4 w-4" />
                      </button>
                    </form>
                  </div>
                  <div className="flex shrink-0 items-center gap-1 sm:gap-2">
                    <ThemeToggle />
                    <NotificationBell />
                    <div className="lg:hidden">
                      <UserMenu user={user} />
                    </div>
                  </div>
                </div>
              </header>
              <main
                id="main-content"
                tabIndex={-1}
                className="flex-1 px-3 pt-2 pb-32 outline-none sm:px-6 sm:pt-4 lg:px-8 lg:pt-4 lg:pb-12"
              >
                <div className="mx-auto w-full max-w-[92rem]">{children}</div>
              </main>
            </div>
          </div>
          <MobileTabBar user={user} />
        </NotificationsProvider>
      </PreferencesProvider>
    </ToastProvider>
  );
}
