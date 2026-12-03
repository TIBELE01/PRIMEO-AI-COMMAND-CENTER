"use client";

import { cx, Icon } from "@primeo/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId } from "react";
import { UnreadBadge } from "@/components/notifications/unread-badge";
import { isActivePath, modulesByGroup } from "@/config/modules";

/**
 * Navigation principale : modules regroupés, page courante signalée (`aria-current`).
 * Le groupe « Administration » est poussé en bas de la colonne.
 */
export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname() ?? "/";
  const groups = modulesByGroup();
  const baseId = useId();

  return (
    <nav aria-label="Navigation principale" className="flex flex-1 flex-col gap-6 px-3 py-2">
      {groups.map(({ group, label, modules }, index) => (
        <div
          key={group}
          className={cx("flex flex-col gap-1", index === groups.length - 1 && "mt-auto")}
        >
          <p
            id={`${baseId}-${group}`}
            className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-primary-300"
          >
            {label}
          </p>
          <ul aria-labelledby={`${baseId}-${group}`} className="flex flex-col gap-0.5">
            {modules.map((module) => {
              const active = isActivePath(pathname, module.href);
              return (
                <li key={module.id}>
                  <Link
                    href={module.href}
                    {...(onNavigate ? { onClick: onNavigate } : {})}
                    aria-current={active ? "page" : undefined}
                    className={cx(
                      "group relative flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition",
                      active
                        ? "bg-white/10 text-white"
                        : "text-primary-100 hover:bg-white/5 hover:text-white",
                    )}
                  >
                    {active ? (
                      <span
                        aria-hidden
                        className="absolute top-2 bottom-2 left-0 w-0.5 rounded-full bg-orange-500"
                      />
                    ) : null}
                    <Icon
                      name={module.icon}
                      className={cx(
                        "h-[18px] w-[18px] shrink-0",
                        active ? "text-white" : "text-primary-300",
                      )}
                    />
                    {module.label}
                    {module.id === "notifications" ? <UnreadBadge className="ml-auto" /> : null}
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
