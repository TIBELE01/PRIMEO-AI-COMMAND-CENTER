"use client";

import { Drawer, Icon } from "@primeo/ui";
import Link from "next/link";
import { useState } from "react";
import { BrandMark } from "@/components/brand-mark";
import { SidebarIdentity, SidebarLogout, SidebarNav } from "./sidebar-nav";
import type { ShellUser } from "./user-menu";

/** Bouton « menu » et tiroir bleu pétrole (#1B3B4F) de navigation complète sur mobile. */
export function MobileNav({ user }: { user: ShellUser }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Ouvrir le menu de navigation"
        aria-haspopup="dialog"
        aria-expanded={open}
        className="-ml-1 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink transition-colors hover:bg-surface-muted lg:hidden"
      >
        <Icon name="menu" className="h-5 w-5" />
      </button>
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
              <Link
                href="/design-system"
                onClick={close}
                className="flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-[13px] font-medium text-[#c7d5dd] hover:bg-white/[0.07] hover:text-white"
              >
                <Icon name="palette" className="h-[18px] w-[18px] text-[#9fb3bf]" />
                Design system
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
