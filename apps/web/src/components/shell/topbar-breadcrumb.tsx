"use client";

import { Breadcrumb } from "@primeo/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { sectionLabel } from "@/config/modules";

/** Fil d'Ariane de la barre supérieure, déduit de l'adresse courante. */
export function TopbarBreadcrumb() {
  const pathname = usePathname() ?? "/";
  const section = sectionLabel(pathname) ?? "Page introuvable";
  return (
    <Breadcrumb
      linkComponent={Link}
      items={
        pathname === "/"
          ? [{ label: "Tableau de bord" }]
          : [{ label: "Tableau de bord", href: "/" }, { label: section }]
      }
    />
  );
}
