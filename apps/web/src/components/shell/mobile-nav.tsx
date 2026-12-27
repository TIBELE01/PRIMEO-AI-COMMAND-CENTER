"use client";

import { Drawer, Icon } from "@primeo/ui";
import { useState } from "react";
import { BrandMark } from "@/components/brand-mark";
import { SidebarNav } from "./sidebar-nav";

/** Bouton « menu » et tiroir sombre de navigation (fermé au clic sur un lien), sous le breakpoint desktop. */
export function MobileNav() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Ouvrir le menu de navigation"
        aria-haspopup="dialog"
        className="-ml-1 inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-line/60 bg-surface/80 text-ink shadow-xs backdrop-blur transition hover:border-brand/30 hover:text-brand-ink lg:hidden"
      >
        <Icon name="menu" className="h-5 w-5" />
      </button>
      <Drawer open={open} onClose={() => setOpen(false)} title="Navigation" tone="night">
        {/* Rendu seulement à l'ouverture : pas de navigation en double dans le DOM. */}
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
