"use client";

import { Drawer, Icon } from "@primeo/ui";
import { useState } from "react";
import { BrandMark } from "@/components/brand-mark";
import { SidebarNav } from "./sidebar-nav";

/** Bouton « menu » et tiroir de navigation (fermé au clic sur un lien), affichés sous le breakpoint desktop. */
export function MobileNav() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Ouvrir le menu de navigation"
        aria-haspopup="dialog"
        className="-ml-2 rounded-md p-2 text-ink transition hover:bg-surface-muted lg:hidden"
      >
        <Icon name="menu" className="h-6 w-6" />
      </button>
      <Drawer open={open} onClose={() => setOpen(false)} title="Navigation" tone="night">
        {/* Rendu seulement à l'ouverture : pas de navigation en double dans le DOM. */}
        {open ? (
          <div className="flex min-h-full flex-col gap-4 pb-4">
            <div className="px-6 pt-1">
              <BrandMark tone="inverse" />
            </div>
            <SidebarNav onNavigate={() => setOpen(false)} />
          </div>
        ) : null}
      </Drawer>
    </>
  );
}
