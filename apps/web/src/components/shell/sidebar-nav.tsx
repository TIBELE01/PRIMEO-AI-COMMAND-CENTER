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
    <nav aria-label="Navigation principale" className="flex flex-1 flex-col gap-3.5 px-3 pb-3">
      {groups.map(({ group, label, modules }, index) => (
        <div key={group} className={cx("flex flex-col", index === groups.length - 1 && "mt-auto")}>
          <p
            id={`${baseId}-${group}`}
            className="flex items-center gap-2 px-3 pt-1 pb-1.5 text-[9.5px] font-bold tracking-[0.2em] text-blue-200/40 uppercase"
          >
            <span>{label}</span>
            <span aria-hidden className="h-px flex-1 bg-white/[0.07]" />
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
                      "group relative flex min-h-10 items-center gap-2.5 rounded-2xl px-2.5 py-1.5 text-[13px] font-medium transition duration-200",
                      active
                        ? "bg-gradient-to-r from-[#2563ff] via-[#1d6bff] to-[#4b90ff] font-semibold text-white shadow-[0_14px_28px_-14px_rgb(37_99_255/0.95)] ring-1 ring-white/15 ring-inset"
                        : "text-blue-100/70 hover:bg-white/[0.08] hover:text-white",
                    )}
                  >
                    <span
                      aria-hidden
                      className={cx(
                        "flex h-8 w-8 shrink-0 items-center justify-center rounded-[0.85rem] transition duration-200",
                        active
                          ? "bg-white/20 text-white shadow-xs"
                          : "bg-white/[0.05] text-blue-200/65 group-hover:scale-105 group-hover:bg-white/10 group-hover:text-white",
                      )}
                    >
                      <Icon name={module.icon} className="h-[17px] w-[17px]" />
                    </span>
                    <span className="truncate">{module.label}</span>
                    {module.id === "notifications" ? <UnreadBadge className="ml-auto" /> : null}
                    {active ? (
                      <span
                        aria-hidden
                        className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-white/90 shadow-[0_0_10px_rgb(255_255_255/0.9)]"
                      />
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
