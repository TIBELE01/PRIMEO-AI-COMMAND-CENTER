import { Badge, cx, Icon } from "@primeo/ui";
import type { ApiHealth } from "@/services/api-client";

/** Affiche l'état réel de la connexion entre l'interface et l'API. */
export function ApiStatus({ health }: { health: ApiHealth }) {
  const online = health.reachable;
  return (
    <div
      data-testid="api-status"
      data-state={online ? "online" : "offline"}
      className="flex items-center gap-3 rounded-2xl bg-surface-muted/70 p-3.5"
    >
      <span
        aria-hidden
        className={cx(
          "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl",
          online ? "bg-brand-soft text-brand-ink" : "bg-danger-soft text-danger-ink",
        )}
      >
        <Icon name="activity" className="h-5 w-5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[13px] font-bold text-ink">API du Command Center</span>
        <span className="truncate text-[11px] text-subtle">
          {online ? `Environnement : ${health.data.environment}` : "Aucune réponse de l'API"}
        </span>
      </div>
      <Badge tone={online ? "success" : "danger"} dot>
        {online ? "Opérationnelle" : "Injoignable"}
      </Badge>
    </div>
  );
}
