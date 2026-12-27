"use client";

import { cx, Icon } from "@primeo/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId } from "react";
import { UnreadBadge } from "@/components/notifications/unread-badge";
import { isActivePath, modulesByGroup } from "@/config/modules";

/**
 * Navigation principale (panneau bleu nuit) : modules regroupés, page courante en pilule
 * dégradée bleue avec `aria-current`. Le groupe « Administration » est poussé en bas.
 */
export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname() ?? "/";
  const groups = modulesByGroup();
  const baseId = useId();

  return (
    <nav aria-label="Navigation principale" className="flex flex-1 flex-col gap-4 px-3 pb-2">
      {groups.map(({ group, label, modules }, index) => (
        <div
          key={group}
          className={cx("flex flex-col gap-0.5", index === groups.length - 1 && "mt-auto")}
        >
          <p
            id={`${baseId}-${group}`}
            className="px-3 pt-1 pb-1.5 text-[10px] font-bold tracking-[0.18em] text-blue-200/40 uppercase"
          >
            {label}
          </p>
          <ul aria-labelledby={`${baseId}-${group}`} className="flex flex-col gap-1">
            {modules.map((module) => {
              const active = isActivePath(pathname, module.href);
              return (
                <li key={module.id}>
                  <Link
                    href={module.href}
                    {...(onNavigate ? { onClick: onNavigate } : {})}
                    aria-current={active ? "page" : undefined}
                    className={cx(
                      "group relative flex min-h-11 items-center gap-3 rounded-2xl px-3 py-2 text-[13.5px] font-medium transition duration-200 lg:min-h-10",
                      active
                        ? "bg-gradient-to-r from-[#2563ff] via-[#1d6bff] to-[#3d8bff] font-semibold text-white shadow-[0_12px_26px_-12px_rgb(37_99_255/0.95)]"
                        : "text-blue-100/70 hover:bg-white/10 hover:text-white",
                    )}
                  >
                    <span
                      aria-hidden
                      className={cx(
                        "flex h-7 w-7 shrink-0 items-center justify-center rounded-xl transition",
                        active
                          ? "bg-white/20 text-white"
                          : "text-blue-200/65 group-hover:text-white",
                      )}
                    >
                      <Icon name={module.icon} className="h-[17px] w-[17px]" />
                    </span>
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
