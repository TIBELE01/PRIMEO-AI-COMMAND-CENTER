"use client";

import { Drawer, Icon, type IconName } from "@primeo/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { BrandMark } from "@/components/brand-mark";
import { isActivePath } from "@/config/modules";
import { SidebarIdentity, SidebarLogout, SidebarNav } from "./sidebar-nav";
import type { ShellUser } from "./user-menu";

const TABS: { href: string; label: string; icon: IconName }[] = [
  { href: "/", label: "Accueil", icon: "dashboard" },
  { href: "/missions", label: "Missions", icon: "missions" },
  { href: "/approvals", label: "Validations", icon: "approvals" },
  { href: "/team", label: "Équipe", icon: "team" },
];

/**
 * Barre d'onglets mobile compacte : les 4 destinations les plus utilisées + « Plus » qui ouvre
 * la navigation complète (toutes les destinations restent accessibles). Onglet actif en pilule
 * cyan pâle (#A9DDF0, texte bleu nuit) comme les onglets « Inflow » de la maquette 2.
 */
export function MobileTabBar({ user }: { user: ShellUser }) {
  const pathname = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const tabClass = (active: boolean) =>
    `flex min-h-13 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl px-0.5 py-1.5 text-center text-[10px] leading-tight font-semibold tracking-tight transition duration-200 ${
      active ? "bg-[#a9ddf0] text-[#142a3e]" : "text-muted hover:bg-surface-muted hover:text-ink"
    }`;

  return (
    <>
      <nav
        aria-label="Navigation mobile"
        className="fixed inset-x-0 bottom-[calc(0.65rem+env(safe-area-inset-bottom,0px))] z-30 px-3 lg:hidden"
      >
        <ul className="mx-auto flex max-w-md items-stretch gap-1 rounded-[1.6rem] bg-surface p-1.5 shadow-float ring-1 ring-line/60">
          {TABS.map((tab) => {
            const active = isActivePath(pathname, tab.href);
            return (
              <li key={tab.href} className="flex flex-1">
                <Link
                  href={tab.href}
                  aria-current={active ? "page" : undefined}
                  className={tabClass(active)}
                >
                  <Icon name={tab.icon} className="h-[19px] w-[19px]" />
                  {tab.label}
                </Link>
              </li>
            );
          })}
          <li className="flex flex-1">
            <button
              type="button"
              onClick={() => setOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={open}
              className={tabClass(false)}
            >
              <Icon name="menu" className="h-[19px] w-[19px]" />
              Plus
            </button>
          </li>
        </ul>
      </nav>
      <Drawer open={open} onClose={close} title="Navigation" tone="night">
        {open ? (
          <div className="flex min-h-full flex-col">
            <SidebarIdentity user={user} />
            <div className="flex-1">
              <SidebarNav onNavigate={close} />
            </div>
            <div className="border-t border-white/[0.08] px-3 pt-2">
              <Link
                href="/settings"
                onClick={close}
                className="flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-[13px] font-medium text-[#c7d5dd] hover:bg-white/[0.07] hover:text-white"
              >
                <Icon name="settings" className="h-[18px] w-[18px] text-[#9fb3bf]" />
                Paramètres
              </Link>
            </div>
            <SidebarLogout />
            <div className="flex justify-center pb-4 opacity-80">
              <BrandMark tone="inverse" showProduct={false} />
            </div>
          </div>
        ) : null}
      </Drawer>
    </>
  );
}
