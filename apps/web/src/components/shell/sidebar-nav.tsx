"use client";

import { Avatar, cx, Icon } from "@primeo/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOutAction } from "@/services/auth/actions";
import { UnreadBadge } from "@/components/notifications/unread-badge";
import { isActivePath, modulesByGroup } from "@/config/modules";
import { ROLE_LABELS, type ShellUser } from "./user-menu";

/**
 * Navigation principale calquée sur la sidebar de « Inventory Management » :
 * fond bleu pétrole uni (#1B3B4F), icônes à gauche, texte clair (#C7D5DD), élément actif
 * sur fond uni #2E5468 aux angles de 8 px (ni dégradé ni halo lumineux). Les 18 modules
 * restent répartis dans leurs 4 groupes métier.
 */
export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname() ?? "/";
  const groups = modulesByGroup();

  return (
    <nav aria-label="Navigation principale" className="flex flex-col gap-2.5 px-3 pb-3">
      {groups.map(({ group, label, modules }) => (
        <div key={group} className="flex flex-col">
          <p className="px-3 pt-2 pb-1 text-[11px] font-medium text-[#9fb3bf]">{label}</p>
          <ul aria-label={label} className="flex flex-col gap-0.5">
            {modules.map((module) => {
              const active = isActivePath(pathname, module.href);
              return (
                <li key={module.id}>
                  <Link
                    href={module.href}
                    {...(onNavigate ? { onClick: onNavigate } : {})}
                    aria-current={active ? "page" : undefined}
                    className={cx(
                      "group flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-[13px] transition-colors duration-150",
                      active
                        ? "bg-[#2e5468] font-semibold text-white"
                        : "font-medium text-[#c7d5dd] hover:bg-white/[0.07] hover:text-white",
                    )}
                  >
                    <Icon
                      name={module.icon}
                      className={cx(
                        "h-[18px] w-[18px] shrink-0",
                        active ? "text-white" : "text-[#9fb3bf] group-hover:text-white",
                      )}
                    />
                    <span className="truncate">{module.label}</span>
                    {module.id === "notifications" ? (
                      <span className="ml-auto flex shrink-0 items-center">
                        <UnreadBadge />
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** Bloc identité statique (en-tête des tiroirs mobiles, où un menu déroulant serait rogné). */
export function SidebarIdentity({ user }: { user: ShellUser }) {
  return (
    <div className="flex flex-col items-center px-5 pt-1 pb-4 text-center">
      <Avatar
        name={user.fullName}
        size="lg"
        className="bg-[#2e5468] text-white ring-2 ring-white/15"
      />
      <p className="mt-2.5 max-w-full truncate text-sm font-bold text-white">{user.fullName}</p>
      <p className="max-w-full truncate text-xs text-[#9fb3bf]">{user.email}</p>
      <p className="mt-0.5 text-[11px] font-medium text-[#c7d5dd]">
        {ROLE_LABELS[user.role] ?? user.role}
      </p>
    </div>
  );
}

/** Bouton « Déconnexion » seul tout en bas de la sidebar, comme sur la maquette. */
export function SidebarLogout() {
  return (
    <form action={signOutAction} className="px-3 pt-2 pb-4">
      <button
        type="submit"
        className="group flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-[13px] font-medium text-[#c7d5dd] transition-colors hover:bg-white/[0.07] hover:text-white"
      >
        <Icon
          name="logout"
          className="h-[18px] w-[18px] shrink-0 text-[#9fb3bf] group-hover:text-white"
        />
        <span>Déconnexion</span>
      </button>
    </form>
  );
}
