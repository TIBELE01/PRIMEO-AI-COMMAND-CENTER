import type { ReactNode } from "react";
import { cx } from "../utilities";
import { Icon } from "./icons";

/**
 * En-tête de page compact : surtitre, titre (h1) et actions principales sur une même ligne.
 * L'explication secondaire reste accessible dans une infobulle « À propos » (clic ou clavier)
 * plutôt que d'occuper plusieurs lignes à chaque affichage.
 */
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  className,
}: {
  eyebrow?: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cx("relative flex flex-wrap items-center justify-between gap-3", className)}>
      <div className="flex min-w-0 flex-col gap-0.5">
        {eyebrow ? (
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-brand-ink">
            {eyebrow}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h1 className="text-[22px] leading-tight font-semibold tracking-tight text-ink sm:text-[26px]">
            {title}
          </h1>
          {description ? (
            <details className="group">
              <summary
                aria-label="À propos de cette page"
                title="À propos"
                className="no-marker inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-subtle transition hover:bg-surface-muted hover:text-brand-ink"
              >
                <Icon name="info" className="h-4 w-4" />
              </summary>
              <div className="absolute top-full left-0 z-30 mt-2 w-80 max-w-full rounded-xl border border-line bg-surface p-3 text-sm leading-relaxed text-muted shadow-lg">
                {description}
              </div>
            </details>
          ) : null}
        </div>
      </div>
      {actions ? (
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:shrink-0">
          {actions}
        </div>
      ) : null}
    </header>
  );
}
