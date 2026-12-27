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
    <nav aria-label="Navigation principale" className="flex flex-1 flex-col gap-4 px-3 py-1">
      {groups.map(({ group, label, modules }, index) => (
        <div
          key={group}
          className={cx("flex flex-col gap-0.5", index === groups.length - 1 && "mt-auto")}
        >
          <p
            id={`${baseId}-${group}`}
            className="px-3 pt-1 pb-1.5 text-[10px] font-semibold tracking-[0.14em] text-subtle uppercase"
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
                      "group relative flex min-h-11 items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] font-medium transition duration-150 lg:min-h-9",
                      active
                        ? "bg-brand-soft font-semibold text-brand-ink"
                        : "text-muted hover:bg-surface-muted hover:text-ink",
                    )}
                  >
                    {active ? (
                      <span
                        aria-hidden
                        className="absolute top-2 bottom-2 left-0 w-[3px] rounded-full bg-accent"
                      />
                    ) : null}
                    <Icon
                      name={module.icon}
                      className={cx(
                        "h-[18px] w-[18px] shrink-0 transition-colors",
                        active ? "text-brand" : "text-subtle group-hover:text-ink",
                      )}
                    />
                    <span className="truncate">{module.label}</span>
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
