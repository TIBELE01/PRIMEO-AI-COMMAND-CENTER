"use client";

import {
  Avatar,
  DropdownMenu,
  Icon,
  MenuItem,
  MenuLabel,
  MenuLink,
  MenuSeparator,
} from "@primeo/ui";
import Link from "next/link";
import { signOutAction } from "@/services/auth/actions";

export const ROLE_LABELS: Record<string, string> = {
  executive: "Président-directeur général",
  administrator: "Administrateur",
  observer: "Observateur",
};

export interface ShellUser {
  fullName: string;
  email: string;
  role: string;
}

/**
 * Menu de l'utilisateur connecté : identité, paramètres, design system et déconnexion.
 * - `appearance="sidebar"` : bloc centré avatar + nom + email en tête de sidebar (#1B3B4F),
 *   fidèle à la maquette « Inventory Management ».
 * - `appearance="topbar"` : avatar seul discret (utilisé sur mobile).
 */
export function UserMenu({
  user,
  appearance = "topbar",
}: {
  user: ShellUser;
  appearance?: "topbar" | "sidebar";
}) {
  return (
    <DropdownMenu
      label="Menu utilisateur"
      align="start"
      menuClassName={appearance === "sidebar" ? "w-56" : "w-64"}
      trigger={(props) =>
        appearance === "sidebar" ? (
          <button
            {...props}
            className="flex w-full flex-col items-center rounded-xl px-3 py-2.5 text-center transition-colors hover:bg-white/[0.05] focus-visible:outline-2 focus-visible:outline-white/60"
          >
            <Avatar
              name={user.fullName}
              size="lg"
              className="bg-[#2e5468] text-white ring-2 ring-white/15"
            />
            <span className="mt-2.5 max-w-full truncate text-sm font-bold text-white">
              {user.fullName}
            </span>
            <span className="max-w-full truncate text-xs text-[#9fb3bf]">{user.email}</span>
          </button>
        ) : (
          <button
            {...props}
            aria-label={`Compte de ${user.fullName}`}
            className="inline-flex h-11 w-11 items-center justify-center rounded-full transition hover:bg-surface-muted"
          >
            <Avatar name={user.fullName} size="sm" />
            <span className="sr-only">{user.fullName}</span>
          </button>
        )
      }
    >
      <MenuLabel>
        <p className="truncate text-sm font-semibold text-ink">{user.fullName}</p>
        <p className="truncate text-xs text-subtle">{user.email}</p>
        <p className="mt-1 text-xs font-medium text-brand-ink">
          {ROLE_LABELS[user.role] ?? user.role}
        </p>
      </MenuLabel>
      <MenuSeparator />
      <MenuLink href="/settings" linkComponent={Link}>
        <Icon name="settings" className="h-4 w-4 text-subtle" />
        Paramètres
      </MenuLink>
      <MenuLink href="/design-system" linkComponent={Link}>
        <Icon name="palette" className="h-4 w-4 text-subtle" />
        Design system
      </MenuLink>
      <MenuSeparator />
      <form action={signOutAction}>
        <MenuItem type="submit">
          <Icon name="logout" className="h-4 w-4 text-subtle" />
          Se déconnecter
        </MenuItem>
      </form>
    </DropdownMenu>
  );
}
