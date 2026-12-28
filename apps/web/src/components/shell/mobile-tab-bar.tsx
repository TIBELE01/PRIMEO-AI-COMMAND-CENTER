"use client";

import { Drawer, Icon, type IconName } from "@primeo/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { BrandMark } from "@/components/brand-mark";
import { isActivePath } from "@/config/modules";
import { SidebarNav } from "./sidebar-nav";

const TABS: { href: string; label: string; icon: IconName }[] = [
  { href: "/", label: "Accueil", icon: "dashboard" },
  { href: "/missions", label: "Missions", icon: "missions" },
  { href: "/approvals", label: "Validations", icon: "approvals" },
  { href: "/team", label: "Équipe", icon: "team" },
];

/**
 * Barre d'onglets mobile flottante : les 4 destinations les plus utilisées + « Plus » qui ouvre
 * la navigation complète (toutes les destinations restent accessibles). L'onglet actif est en
 * pilule dégradée bleue, comme les onglets du tableau de bord de référence.
 */
export function MobileTabBar() {
  const pathname = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const tabClass = (active: boolean) =>
    `flex min-h-13 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-[1.35rem] px-0.5 py-1.5 text-center text-[10px] leading-tight font-semibold tracking-tight transition duration-200 ${
      active
        ? "bg-gradient-to-b from-[#0055ff] to-[#2b73ff] text-white shadow-brand ring-1 ring-white/20 ring-inset"
        : "text-subtle hover:bg-surface-muted hover:text-ink"
    }`;

  return (
    <>
      <nav
        aria-label="Navigation mobile"
        className="fixed inset-x-0 bottom-[calc(0.75rem+env(safe-area-inset-bottom,0px))] z-30 px-3 lg:hidden"
      >
        <ul className="mx-auto flex max-w-md items-stretch gap-1 rounded-[1.9rem] border border-white/70 bg-surface/88 p-1.5 shadow-float backdrop-blur-2xl">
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
      <Drawer open={open} onClose={() => setOpen(false)} title="Navigation" tone="night">
        {open ? (
          <div className="flex min-h-full flex-col gap-4 pb-5">
            <div className="px-5 pt-1 pb-1">
              <BrandMark tone="inverse" />
            </div>
            <SidebarNav onNavigate={() => setOpen(false)} />
          </div>
        ) : null}
      </Drawer>
    </>
  );
}
