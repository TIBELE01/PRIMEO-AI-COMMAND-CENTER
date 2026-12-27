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

const ROLE_LABELS: Record<string, string> = {
  executive: "Président-directeur général",
  administrator: "Administrateur",
  observer: "Observateur",
};

export interface ShellUser {
  fullName: string;
  email: string;
  role: string;
}

/** Menu de l'utilisateur connecté : identité, paramètres et déconnexion. */
export function UserMenu({ user }: { user: ShellUser }) {
  return (
    <DropdownMenu
      label="Menu utilisateur"
      trigger={(props) => (
        <button
          {...props}
          className="flex items-center gap-2.5 rounded-full border border-line/60 bg-surface/80 py-1 pr-2 pl-1 shadow-xs backdrop-blur transition hover:border-brand/30 hover:shadow-card sm:pr-3"
        >
          <Avatar name={user.fullName} />
          {/* Le nom reste lu par les lecteurs d'écran sur mobile : il donne son nom accessible au bouton. */}
          <span className="sr-only max-w-40 truncate text-sm font-medium text-ink sm:not-sr-only">
            {user.fullName}
          </span>
          <Icon name="chevron-down" className="hidden h-4 w-4 text-subtle sm:block" />
        </button>
      )}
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
