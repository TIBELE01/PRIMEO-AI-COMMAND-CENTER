import type { ReactNode } from "react";
import { cx } from "../utilities";
import { Icon } from "./icons";

/**
 * En-tête de page épuré, aligné sur les maquettes de référence : pas de pastille majuscule
 * ni de point orange ; titre gras en casse normale et explication secondaire repliée dans
 * une icône d'information discrète (clic ou clavier).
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
      <div className="flex min-w-0 flex-col gap-1">
        {eyebrow ? <p className="text-xs font-medium text-subtle">{eyebrow}</p> : null}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h1 className="text-[24px] leading-tight font-bold tracking-[-0.025em] text-ink sm:text-[28px]">
            {title}
          </h1>
          {description ? (
            <details className="group">
              <summary
                aria-label="À propos de cette page"
                title="À propos"
                className="no-marker inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-subtle transition hover:bg-surface-muted hover:text-ink"
              >
                <Icon name="info" className="h-4 w-4" />
              </summary>
              <div className="absolute top-full left-0 z-30 mt-2 w-80 max-w-full rounded-2xl bg-surface p-4 text-sm leading-relaxed text-muted shadow-lg ring-1 ring-line">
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
