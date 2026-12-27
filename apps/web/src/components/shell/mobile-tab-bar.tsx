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
 * Barre d'onglets mobile : les 4 destinations les plus utilisées + « Plus » qui ouvre
 * la navigation complète (toutes les destinations restent accessibles).
 */
export function MobileTabBar() {
  const pathname = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const tabClass = (active: boolean) =>
    `flex min-h-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[10px] font-medium transition ${
      active ? "text-brand-ink" : "text-subtle"
    }`;

  return (
    <>
      <nav
        aria-label="Navigation mobile"
        className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-line/80 bg-surface/95 backdrop-blur-md lg:hidden"
      >
        <ul className="mx-auto flex max-w-lg items-stretch gap-0.5 px-2 pt-1 pb-1">
          {TABS.map((tab) => {
            const active = isActivePath(pathname, tab.href);
            return (
              <li key={tab.href} className="flex flex-1">
                <Link
                  href={tab.href}
                  aria-current={active ? "page" : undefined}
                  className={tabClass(active)}
                >
                  <span
                    className={`flex h-7 w-10 items-center justify-center rounded-full transition ${
                      active ? "bg-brand-soft" : ""
                    }`}
                  >
                    <Icon name={tab.icon} className="h-[19px] w-[19px]" />
                  </span>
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
              <span className="flex h-7 w-10 items-center justify-center rounded-full">
                <Icon name="menu" className="h-[19px] w-[19px]" />
              </span>
              Plus
            </button>
          </li>
        </ul>
      </nav>
      <Drawer open={open} onClose={() => setOpen(false)} title="Navigation" tone="surface">
        {open ? (
          <div className="flex min-h-full flex-col gap-3 pb-4">
            <div className="px-5 pt-1 pb-1">
              <BrandMark />
            </div>
            <SidebarNav onNavigate={() => setOpen(false)} />
          </div>
        ) : null}
      </Drawer>
    </>
  );
}
