import type { ReactNode } from "react";
import { cx } from "../utilities";
import { Icon } from "./icons";

/**
 * En-tête de page premium : surtitre en pastille, titre (h1) affirmé et actions principales.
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
    <header
      className={cx("relative flex flex-wrap items-end justify-between gap-3 sm:gap-4", className)}
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        {eyebrow ? (
          <p className="inline-flex w-fit items-center gap-1.5 rounded-full border border-white/70 bg-surface/70 px-3 py-1 text-[10px] font-bold tracking-[0.17em] text-brand-ink uppercase shadow-xs backdrop-blur">
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-accent" />
            {eyebrow}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h1 className="text-[27px] leading-[1.08] font-bold tracking-[-0.04em] text-ink sm:text-[34px]">
            {title}
          </h1>
          {description ? (
            <details className="group">
              <summary
                aria-label="À propos de cette page"
                title="À propos"
                className="no-marker inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-line/70 bg-surface/80 text-subtle shadow-xs transition hover:border-brand/30 hover:text-brand-ink"
              >
                <Icon name="info" className="h-4 w-4" />
              </summary>
              <div className="absolute top-full left-0 z-30 mt-2 w-80 max-w-full rounded-2xl border border-line/70 bg-surface p-4 text-sm leading-relaxed text-muted shadow-lg">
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
