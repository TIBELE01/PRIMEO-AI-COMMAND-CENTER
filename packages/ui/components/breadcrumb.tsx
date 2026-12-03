import type { ElementType } from "react";
import { Icon } from "./icons";

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

/** Fil d'Ariane : le dernier élément est la page courante. */
export function Breadcrumb({
  items,
  linkComponent,
  label = "Fil d'Ariane",
}: {
  items: BreadcrumbItem[];
  linkComponent?: ElementType;
  /** Nom du repère de navigation : à rendre unique si la page en contient plusieurs. */
  label?: string;
}) {
  const Link = linkComponent ?? "a";
  return (
    <nav aria-label={label}>
      <ol className="flex flex-wrap items-center gap-1.5 text-sm text-subtle">
        {items.map((item, index) => {
          const last = index === items.length - 1;
          return (
            <li key={`${item.label}-${index}`} className="flex items-center gap-1.5">
              {item.href && !last ? (
                <Link href={item.href} className="rounded-sm transition hover:text-ink">
                  {item.label}
                </Link>
              ) : (
                <span
                  aria-current={last ? "page" : undefined}
                  className={last ? "font-medium text-ink" : undefined}
                >
                  {item.label}
                </span>
              )}
              {!last ? <Icon name="chevron-right" className="h-3.5 w-3.5" /> : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
